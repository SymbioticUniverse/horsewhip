import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import {
  hooksDirPath,
  preCommitGuardScriptPath,
  preCommitNodeHintPath,
  preCommitRunnerScriptPath,
} from './boundaryPersist';
import { resolveNodeExecutable, type ResolvedNode } from './nodeResolver';

const HOOK_BEGIN = '# horsewhip-guard-begin';
const HOOK_END = '# horsewhip-guard-end';
/** Bump when runner.sh logic changes — triggers silent hook refresh on workspace open. */
export const CURRENT_HOOK_RUNNER_VERSION = 3;

const USER_HOOK_RUNNER = [
  '# --- preserved user pre-commit ---',
  'if [ -f "$(git rev-parse --show-toplevel)/.git/hooks/pre-commit.user" ]; then',
  '  sh "$(git rev-parse --show-toplevel)/.git/hooks/pre-commit.user" "$@" || exit 1',
  'fi',
].join('\n');

function preCommitHookPath(workspaceRoot: string): string {
  return path.join(workspaceRoot, '.git', 'hooks', 'pre-commit');
}

function hookRunnerBlock(): string {
  return [
    '#!/bin/sh',
    HOOK_BEGIN,
    'ROOT="$(git rev-parse --show-toplevel)"',
    'RUNNER="$ROOT/.horsewhip/hooks/pre-commit-runner.sh"',
    'if [ -f "$RUNNER" ]; then',
    '  sh "$RUNNER" "$ROOT" || exit 1',
    'fi',
    HOOK_END,
  ].join('\n');
}

function stripHorsewhipBlock(content: string): string {
  const begin = content.indexOf(HOOK_BEGIN);
  if (begin < 0) return content.trim();
  const end = content.indexOf(HOOK_END, begin);
  if (end < 0) return content.trim();
  let after = end + HOOK_END.length;
  while (after < content.length && (content[after] === '\n' || content[after] === '\r')) after += 1;
  const before = content.slice(0, begin).trim();
  const tail = content.slice(after).trim();
  return [before, tail].filter(Boolean).join('\n\n');
}

async function resolveBundledScriptUri(
  extensionUri: vscode.Uri,
  fileName: string,
): Promise<vscode.Uri> {
  const media = vscode.Uri.joinPath(extensionUri, 'media', fileName);
  const scripts = vscode.Uri.joinPath(extensionUri, 'scripts', fileName);
  for (const uri of [media, scripts]) {
    try {
      await vscode.workspace.fs.stat(uri);
      return uri;
    } catch {
      /* try next */
    }
  }
  throw new Error(
    `找不到 ${fileName}（请在本仓库执行 node extension/scripts/sync-web-assets.js 后重新编译插件）`,
  );
}

async function readRunnerVersion(workspaceRoot: string): Promise<number> {
  try {
    const runner = await fs.promises.readFile(preCommitRunnerScriptPath(workspaceRoot), 'utf8');
    const match = runner.match(/HOOK_RUNNER_VERSION=(\d+)/);
    return match ? Number.parseInt(match[1], 10) : 0;
  } catch {
    return 0;
  }
}

async function writeNodePathHint(workspaceRoot: string, node: ResolvedNode): Promise<void> {
  const lines = [node.executable];
  if (node.electronAsNode) lines.push('electron-as-node=1');
  await fs.promises.writeFile(preCommitNodeHintPath(workspaceRoot), `${lines.join('\n')}\n`, 'utf8');
}

export async function installHorsewhipPreCommitHook(
  extensionUri: vscode.Uri,
  workspaceRoot: string,
): Promise<void> {
  const srcGuard = await resolveBundledScriptUri(extensionUri, 'pre-commit-guard.mjs');
  const srcRunner = await resolveBundledScriptUri(extensionUri, 'pre-commit-runner.sh');
  const hooksDir = hooksDirPath(workspaceRoot);
  await fs.promises.mkdir(hooksDir, { recursive: true });

  await fs.promises.copyFile(srcGuard.fsPath, preCommitGuardScriptPath(workspaceRoot));
  await fs.promises.chmod(preCommitGuardScriptPath(workspaceRoot), 0o755);
  await fs.promises.copyFile(srcRunner.fsPath, preCommitRunnerScriptPath(workspaceRoot));
  await fs.promises.chmod(preCommitRunnerScriptPath(workspaceRoot), 0o755);

  const node = await resolveNodeExecutable();
  if (node) {
    await writeNodePathHint(workspaceRoot, node);
  }

  const hookPath = preCommitHookPath(workspaceRoot);
  const hooksGitDir = path.dirname(hookPath);
  await fs.promises.mkdir(hooksGitDir, { recursive: true });

  let existing = '';
  try {
    existing = await fs.promises.readFile(hookPath, 'utf8');
  } catch {
    /* new */
  }

  let tail = '';
  let runUserHook = false;

  if (existing) {
    if (existing.includes(HOOK_BEGIN)) {
      tail = stripHorsewhipBlock(existing);
    } else {
      const backup = path.join(hooksGitDir, 'pre-commit.user');
      await fs.promises.writeFile(backup, existing, { mode: 0o755 });
      runUserHook = true;
    }
  }

  const parts = [hookRunnerBlock()];
  if (runUserHook) parts.push(USER_HOOK_RUNNER);
  if (tail) parts.push(tail);
  const body = `${parts.join('\n\n')}\n`;
  await fs.promises.writeFile(hookPath, body, { mode: 0o755 });

  if (!(await isHorsewhipPreCommitHookInstalled(workspaceRoot))) {
    throw new Error('pre-commit 钩子写入后校验失败');
  }
}

export async function isHorsewhipPreCommitHookInstalled(workspaceRoot: string): Promise<boolean> {
  try {
    const hook = await fs.promises.readFile(preCommitHookPath(workspaceRoot), 'utf8');
    const runnerVersion = await readRunnerVersion(workspaceRoot);
    return (
      hook.includes(HOOK_BEGIN) &&
      hook.includes('pre-commit-runner.sh') &&
      !hook.includes('node "$GUARD"') &&
      fs.existsSync(preCommitGuardScriptPath(workspaceRoot)) &&
      fs.existsSync(preCommitRunnerScriptPath(workspaceRoot)) &&
      runnerVersion >= CURRENT_HOOK_RUNNER_VERSION
    );
  } catch {
    return false;
  }
}

export async function ensureHorsewhipPreCommitHook(
  extensionUri: vscode.Uri,
  workspaceRoot: string,
): Promise<void> {
  if (await isHorsewhipPreCommitHookInstalled(workspaceRoot)) {
    const node = await resolveNodeExecutable();
    if (node) await writeNodePathHint(workspaceRoot, node);
    return;
  }
  await installHorsewhipPreCommitHook(extensionUri, workspaceRoot);
}
