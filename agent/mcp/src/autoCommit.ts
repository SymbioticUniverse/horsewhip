import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { PersistedAllowlist } from './persist.js';
import { readAllowlistRecord } from './persist.js';
import { gitIsTrackedPath } from './workspace.js';

const execFileAsync = promisify(execFile);

function normalizeRelPath(raw: string): string {
  return String(raw || '').replace(/\\/g, '/').replace(/^\.\/+/, '').trim();
}

function isGuardIgnoredPath(file: string): boolean {
  const f = normalizeRelPath(file);
  return f.startsWith('.horsewhip/') || f.startsWith('.git/');
}

function pathIsUnderAllowlist(file: string, allowlist: string[]): boolean {
  const f = normalizeRelPath(file);
  if (!f) return false;
  for (const raw of allowlist) {
    const a = normalizeRelPath(raw);
    if (!a) continue;
    if (a.endsWith('/')) {
      const prefix = a;
      if (f === prefix.slice(0, -1) || f.startsWith(prefix)) return true;
      continue;
    }
    if (f === a) return true;
  }
  return false;
}

export async function fetchWorkingTreeChangedFiles(workspaceRoot: string): Promise<string[]> {
  const files = new Set<string>();
  const run = async (args: string[]) => {
    try {
      const { stdout } = await execFileAsync('git', args, {
        cwd: workspaceRoot,
        maxBuffer: 8 * 1024 * 1024,
      });
      return stdout.trim();
    } catch {
      return '';
    }
  };
  const diff = await run(['diff', 'HEAD', '--name-only', '--diff-filter=ACDMRTUXB']);
  diff.split('\n').map((l) => l.trim()).filter(Boolean).forEach((f) => files.add(f));
  const untracked = await run(['ls-files', '--others', '--exclude-standard']);
  untracked.split('\n').map((l) => l.trim()).filter(Boolean).forEach((f) => files.add(f));
  return [...files]
    .map(normalizeRelPath)
    .filter((f) => f && !isGuardIgnoredPath(f))
    .sort((a, b) => a.localeCompare(b));
}

function isFullOrAppendOnly(rec: PersistedAllowlist): boolean {
  return rec.lockMode === 'full' || rec.mode === 'append-only';
}

function isDenyback(rec: PersistedAllowlist): boolean {
  return rec.lockMode === 'denyback';
}

function pathIsDenied(rel: string, denied: string[]): boolean {
  return pathIsUnderAllowlist(rel, denied);
}

export async function partitionCommittablePaths(
  workspaceRoot: string,
  rec: PersistedAllowlist,
  changed: string[],
): Promise<{ committable: string[]; blocked: string[] }> {
  const allowed = rec.allowed ?? [];
  const denied = rec.denied ?? [];
  const committable: string[] = [];
  const blocked: string[] = [];

  for (const rel of changed) {
    if (isDenyback(rec)) {
      if (pathIsDenied(rel, denied)) blocked.push(rel);
      else committable.push(rel);
      continue;
    }
    if (isFullOrAppendOnly(rec)) {
      if (pathIsUnderAllowlist(rel, allowed)) {
        committable.push(rel);
        continue;
      }
      if (!(await gitIsTrackedPath(workspaceRoot, rel))) {
        committable.push(rel);
        continue;
      }
      blocked.push(rel);
      continue;
    }
    if (pathIsUnderAllowlist(rel, allowed)) committable.push(rel);
    else blocked.push(rel);
  }
  return { committable, blocked };
}

export type AutoCommitResult = {
  ok: true;
  commit: string;
  message: string;
  staged: string[];
  workspaceRoot: string;
};

export async function horsewhipAutoCommit(
  workspaceRoot: string,
  message: string,
): Promise<AutoCommitResult> {
  const rec = await readAllowlistRecord(workspaceRoot);
  if (!rec?.locked) {
    throw new Error('Boundary is not locked. Complete lock workflow before auto_commit.');
  }
  if (rec.guardActive === false) {
    throw new Error('Guard is not active. Enable guard before auto_commit.');
  }

  const changed = await fetchWorkingTreeChangedFiles(workspaceRoot);
  const { committable, blocked } = await partitionCommittablePaths(workspaceRoot, rec, changed);

  if (blocked.length) {
    throw new Error(
      JSON.stringify({
        code: 'commit_blocked_overreach',
        blocked,
        committable,
        hint: 'Fix or revert overreach paths before auto_commit. Never use --no-verify.',
      }),
    );
  }
  if (!committable.length) {
    throw new Error(JSON.stringify({ code: 'nothing_to_commit', changed }));
  }

  const msg = message.trim();
  if (!msg) throw new Error('Commit message is required');

  await execFileAsync('git', ['add', '--', ...committable], {
    cwd: workspaceRoot,
    maxBuffer: 8 * 1024 * 1024,
  });

  try {
    const { stdout } = await execFileAsync('git', ['commit', '-m', msg], {
      cwd: workspaceRoot,
      maxBuffer: 2 * 1024 * 1024,
    });
    const hashMatch = stdout.match(/\[[\w-]+ ([0-9a-f]+)\]/i);
    const commit = hashMatch?.[1] ?? '';
    if (!commit) {
      const { stdout: rev } = await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: workspaceRoot });
      return {
        ok: true,
        commit: rev.trim(),
        message: msg,
        staged: committable,
        workspaceRoot,
      };
    }
    return { ok: true, commit, message: msg, staged: committable, workspaceRoot };
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    throw new Error(
      JSON.stringify({
        code: 'git_commit_failed',
        message: text,
        staged: committable,
        hint: 'Pre-commit hook may have blocked. Fix overreach; do not use --no-verify.',
      }),
    );
  }
}
