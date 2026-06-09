import * as fs from 'fs';
import * as path from 'path';

const GIT_META_DIR = path.join('.git', 'horsewhip');
const ALLOWLIST_NAME = 'allowlist.json';
const MCP_SIGNAL_NAME = 'mcp-signal.json';
const BOUNDARY_SYNC_NAME = 'sync.json';
const COMMIT_BLOCKED_NAME = 'commit-blocked.json';

export type PersistedLockTarget = {
  nodeId: string;
  commit: string;
  branch: string;
  lanePath?: string;
  files: string[];
};

export type PersistedAllowlist = {
  version: 1 | 2 | 3 | 4;
  updatedAt: string;
  allowed: string[];
  /** true after whip-lock; false/absent = preview-only selection */
  locked?: boolean;
  /** commit + branch aim (v2) */
  targets?: PersistedLockTarget[];
  /** git branch --show-current when lock was armed */
  currentBranch?: string;
  /** 用户点击「激活」后守门才生效（默认不激活） */
  guardActive?: boolean;
  /** `mcp` = Agent MCP wrote this lock; absent = graph whip / webview */
  lockSource?: 'mcp' | 'webview';
  /** MCP 圈定会话进行中；`task_complete` 后置 false，边界仍可 locked */
  agentSessionActive?: boolean;
  task?: string;
  touch?: string[];
  tiers?: { strict: string[]; warn: string[] };
  autoMode?: boolean;
  /** `full` = 解耦架构：全部已跟踪文件只读，仅新建 + expand 解锁 */
  /** `denyback` = 反向锁（lkback）：`denied` 内只读，其余可改 */
  lockMode?: 'pasture' | 'full' | 'denyback';
  /** lkback 禁止修改的路径 */
  denied?: string[];
  /** ISO timestamp when full lock was armed */
  frozenAt?: string;
  mode?: 'pasture' | 'append-only';
  gitTrackedCount?: number;
};

export async function clearPersistedAllowlist(workspaceRoot: string): Promise<void> {
  const file = allowlistFilePath(workspaceRoot);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const payload: PersistedAllowlist = {
    version: 2,
    updatedAt: new Date().toISOString(),
    allowed: [],
    guardActive: true,
  };
  await fs.promises.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

export function allowlistFilePath(workspaceRoot: string): string {
  return path.join(workspaceRoot, GIT_META_DIR, ALLOWLIST_NAME);
}

export function mcpSignalFilePath(workspaceRoot: string): string {
  return path.join(workspaceRoot, GIT_META_DIR, MCP_SIGNAL_NAME);
}

export function boundarySyncFilePath(workspaceRoot: string): string {
  return path.join(workspaceRoot, GIT_META_DIR, BOUNDARY_SYNC_NAME);
}

export type McpSignalType =
  | 'lock'
  | 'unlock'
  | 'expand'
  | 'task_complete'
  | 'whip_ceremony'
  | 'inline_expand';

export type McpSignalRecord = {
  version: 1;
  at: string;
  type: McpSignalType;
  playWhip?: boolean;
  summary?: string;
  phase?: 'lock' | 'expand';
  /** expand_boundary: paths merged this call */
  addedPaths?: string[];
  /** expand_boundary: allowlist before merge */
  previousAllowed?: string[];
  inlinePath?: string;
  retryWrite?: boolean;
};

export type BoundarySyncAction =
  | 'lock'
  | 'unlock'
  | 'expand'
  | 'inline_expand'
  | 'task_complete'
  | 'lock_file'
  | 'unlock_file'
  | 'edit_blocked';

export type BoundarySyncRecord = {
  version: 1;
  at: string;
  source: 'mcp' | 'extension';
  action: BoundarySyncAction;
  lockMode: 'pasture' | 'full' | 'denyback';
  mode: 'pasture' | 'append-only';
  locked: boolean;
  allowed: string[];
  denied?: string[];
  clearEditBlocked?: boolean;
  retryWrite?: boolean;
  blockedPath?: string;
  blockedReason?: 'no-pasture' | 'outside-pasture' | 'full-lock-tracked' | 'denied-path';
};

export async function writeMcpSignal(
  workspaceRoot: string,
  payload: Omit<McpSignalRecord, 'version' | 'at'>,
): Promise<void> {
  const file = mcpSignalFilePath(workspaceRoot);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const body: McpSignalRecord = {
    version: 1,
    at: new Date().toISOString(),
    ...payload,
  };
  await fs.promises.writeFile(file, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
}

export async function readMcpSignal(workspaceRoot: string): Promise<McpSignalRecord | null> {
  try {
    const raw = await fs.promises.readFile(mcpSignalFilePath(workspaceRoot), 'utf8');
    const data = JSON.parse(raw) as McpSignalRecord;
    if (data.version !== 1 || !data.type) return null;
    return data;
  } catch {
    return null;
  }
}

export async function clearMcpSignal(workspaceRoot: string): Promise<void> {
  try {
    await fs.promises.unlink(mcpSignalFilePath(workspaceRoot));
  } catch {
    /* absent */
  }
}

export async function readBoundarySync(workspaceRoot: string): Promise<BoundarySyncRecord | null> {
  try {
    const raw = await fs.promises.readFile(boundarySyncFilePath(workspaceRoot), 'utf8');
    const data = JSON.parse(raw) as BoundarySyncRecord;
    if (data.version !== 1 || !data.action || !Array.isArray(data.allowed)) return null;
    return data;
  } catch {
    return null;
  }
}

export async function writeBoundarySync(
  workspaceRoot: string,
  payload: Omit<BoundarySyncRecord, 'version' | 'at'>,
): Promise<void> {
  const file = boundarySyncFilePath(workspaceRoot);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const body: BoundarySyncRecord = {
    version: 1,
    at: new Date().toISOString(),
    ...payload,
  };
  await fs.promises.writeFile(file, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
}

export function hooksDirPath(workspaceRoot: string): string {
  return path.join(workspaceRoot, '.horsewhip', 'hooks');
}

export function preCommitGuardScriptPath(workspaceRoot: string): string {
  return path.join(hooksDirPath(workspaceRoot), 'pre-commit-guard.mjs');
}

export function preCommitRunnerScriptPath(workspaceRoot: string): string {
  return path.join(hooksDirPath(workspaceRoot), 'pre-commit-runner.sh');
}

export function preCommitNodeHintPath(workspaceRoot: string): string {
  return path.join(hooksDirPath(workspaceRoot), 'node.path');
}

export async function persistAllowlistToDisk(
  workspaceRoot: string,
  allowed: string[],
  locked = false,
  targets: PersistedLockTarget[] = [],
  currentBranch = '',
  guardActive = false,
  lockSource?: 'mcp' | 'webview',
): Promise<void> {
  const file = allowlistFilePath(workspaceRoot);
  const dir = path.dirname(file);
  await fs.promises.mkdir(dir, { recursive: true });
  const sortedAllowed = [...new Set(allowed.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const existing = await readAllowlistRecord(workspaceRoot);

  if (!locked) {
    const payload: PersistedAllowlist = {
      version: 2,
      updatedAt: new Date().toISOString(),
      allowed: [],
      guardActive: guardActive ? true : undefined,
    };
    await fs.promises.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    return;
  }

  const lockMode = existing?.lockMode;
  const isLocked =
    locked && (lockMode === 'full' || sortedAllowed.length > 0);

  let resolvedLockSource = lockSource;
  if (resolvedLockSource === undefined && isLocked) {
    if (existing?.lockSource) {
      resolvedLockSource = existing.lockSource;
    } else if (targets.length) {
      resolvedLockSource = 'webview';
    } else if (existing?.locked && sortedAllowed.length) {
      // MCP lock has paths only — no graph targets; preserve agent lock after lockSource was wiped
      resolvedLockSource = 'mcp';
    }
  }

  let agentSessionActive: boolean | undefined;
  if (isLocked && resolvedLockSource === 'mcp') {
    agentSessionActive = existing?.agentSessionActive !== false;
  }

  const payload: PersistedAllowlist = {
    version: 2,
    updatedAt: new Date().toISOString(),
    allowed: sortedAllowed,
    locked: isLocked ? true : undefined,
    targets: isLocked && targets.length ? targets : undefined,
    currentBranch: isLocked && currentBranch ? currentBranch : undefined,
    guardActive: guardActive ? true : undefined,
    lockSource: isLocked && resolvedLockSource ? resolvedLockSource : undefined,
    agentSessionActive: isLocked && resolvedLockSource === 'mcp' ? agentSessionActive : undefined,
    lockMode: isLocked && lockMode ? lockMode : undefined,
    frozenAt: isLocked && existing?.frozenAt ? existing.frozenAt : undefined,
  };
  await fs.promises.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

/** Agent MCP lock on disk (lockSource may be missing if extension re-persisted guardActive). */
export function isMcpDiskLock(rec: PersistedAllowlist | null | undefined): boolean {
  if (!rec?.locked) return false;
  if (rec.lockMode === 'full' && rec.lockSource === 'mcp') return true;
  if (rec.lockMode === 'denyback' && rec.lockSource === 'mcp') return true;
  if (!(rec.allowed?.length ?? 0) && !(rec.denied?.length ?? 0)) return false;
  if (rec.lockSource === 'mcp') return true;
  // MCP writes paths-only; graph whip-lock always has targets[]
  return !(rec.targets?.length ?? 0);
}

/** Agent 仍在圈定中 → 泳道只读；`task_complete` 后 agentSessionActive=false。 */
export function isMcpAgentPanelReadOnly(rec: PersistedAllowlist | null | undefined): boolean {
  if (!isMcpDiskLock(rec)) return false;
  return rec?.agentSessionActive !== false;
}

export async function releaseMcpAgentSession(workspaceRoot: string): Promise<void> {
  const rec = await readAllowlistRecord(workspaceRoot);
  if (!rec?.locked) return;
  if (rec.lockMode !== 'full' && rec.lockMode !== 'denyback' && !(rec.allowed?.length ?? 0)) return;
  const file = allowlistFilePath(workspaceRoot);
  const payload: PersistedAllowlist = {
    ...rec,
    updatedAt: new Date().toISOString(),
    agentSessionActive: false,
  };
  await fs.promises.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

export async function readAllowlistFromDisk(workspaceRoot: string): Promise<string[]> {
  const rec = await readAllowlistRecord(workspaceRoot);
  return rec?.allowed ?? [];
}

export async function readAllowlistRecord(
  workspaceRoot: string,
): Promise<PersistedAllowlist | null> {
  try {
    const raw = await fs.promises.readFile(allowlistFilePath(workspaceRoot), 'utf8');
    const data = JSON.parse(raw) as PersistedAllowlist;
    if (!Array.isArray(data.allowed)) return null;
    return data;
  } catch {
    return null;
  }
}

const EDIT_BLOCKED_NAME = 'edit-blocked.json';

export type EditBlockedRecord = {
  version: 1 | 2 | 3;
  at: string;
  file: string;
  allowed: string[];
  message: string;
  /** 复查链：圈外改动且尚未 expand_boundary */
  auditChain?: {
    type: 'overreach_without_expand';
    attemptedPath: string;
    pasture: string[];
    recommend: string;
  };
  /** 内联回合：Agent 一次往返 expand */
  inlineExpand?: {
    path: string;
    suggestedPaths: string[];
    prompt: string;
  };
};

export function editBlockedFilePath(workspaceRoot: string): string {
  return path.join(workspaceRoot, GIT_META_DIR, EDIT_BLOCKED_NAME);
}

export async function writeEditBlockedMarker(
  workspaceRoot: string,
  payload: Omit<EditBlockedRecord, 'version' | 'at'> & { at?: string },
): Promise<void> {
  const file = editBlockedFilePath(workspaceRoot);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const body: EditBlockedRecord = {
    version: payload.inlineExpand ? 3 : payload.auditChain ? 2 : 1,
    at: payload.at ?? new Date().toISOString(),
    file: payload.file,
    allowed: payload.allowed,
    message: payload.message,
    auditChain: payload.auditChain,
    inlineExpand: payload.inlineExpand,
  };
  await fs.promises.writeFile(file, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
}

export async function clearEditBlockedMarker(workspaceRoot: string): Promise<void> {
  try {
    await fs.promises.unlink(editBlockedFilePath(workspaceRoot));
  } catch {
    /* absent */
  }
}

export async function readEditBlockedMarker(workspaceRoot: string): Promise<EditBlockedRecord | null> {
  try {
    const raw = await fs.promises.readFile(editBlockedFilePath(workspaceRoot), 'utf8');
    const data = JSON.parse(raw) as EditBlockedRecord;
    if (!data.file || !data.at) return null;
    return data;
  } catch {
    return null;
  }
}

export type CommitBlockedRecord = {
  version: 1;
  at: string;
  source: 'pre-commit' | 'panel';
  allowed: string[];
  overreach: string[];
};

export function commitBlockedFilePath(workspaceRoot: string): string {
  return path.join(workspaceRoot, GIT_META_DIR, COMMIT_BLOCKED_NAME);
}

export async function writeCommitBlockedMarker(
  workspaceRoot: string,
  payload: Omit<CommitBlockedRecord, 'version' | 'at'> & { at?: string },
): Promise<void> {
  const file = commitBlockedFilePath(workspaceRoot);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const body: CommitBlockedRecord = {
    version: 1,
    at: payload.at ?? new Date().toISOString(),
    source: payload.source,
    allowed: payload.allowed,
    overreach: payload.overreach,
  };
  await fs.promises.writeFile(file, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
}

export async function readCommitBlockedMarker(
  workspaceRoot: string,
): Promise<CommitBlockedRecord | null> {
  try {
    const raw = await fs.promises.readFile(commitBlockedFilePath(workspaceRoot), 'utf8');
    const data = JSON.parse(raw) as CommitBlockedRecord;
    if (data.version !== 1 || !Array.isArray(data.overreach)) return null;
    return data;
  } catch {
    return null;
  }
}

export async function clearCommitBlockedMarker(workspaceRoot: string): Promise<void> {
  try {
    await fs.promises.unlink(commitBlockedFilePath(workspaceRoot));
  } catch {
    /* absent */
  }
}
