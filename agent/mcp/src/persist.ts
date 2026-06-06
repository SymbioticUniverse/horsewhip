import * as fs from 'node:fs/promises';
import * as path from 'node:path';

const GIT_META_DIR = path.join('.git', 'horsewhip');
const ALLOWLIST_NAME = 'allowlist.json';
const MCP_SIGNAL_NAME = 'mcp-signal.json';
const BOUNDARY_SYNC_NAME = 'sync.json';
const AUDIT_CHAIN_NAME = 'audit-chain.jsonl';

export type GuardTiers = {
  strict: string[];
  warn: string[];
};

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
  locked?: boolean;
  targets?: PersistedLockTarget[];
  currentBranch?: string;
  guardActive?: boolean;
  lockSource?: 'mcp' | 'webview';
  agentSessionActive?: boolean;
  /** Intent lock (v3) */
  task?: string;
  touch?: string[];
  tiers?: GuardTiers;
  autoMode?: boolean;
  /** `full` = 解耦架构：全部已跟踪文件只读，仅新建 + expand 解锁 */
  /** `denyback` = 反向锁（lkback）：`denied` 内只读，其余可改 */
  lockMode?: 'pasture' | 'full' | 'denyback';
  /** lkback 禁止修改的路径（lockMode=denyback） */
  denied?: string[];
  /** `append-only` = 追加模式：已有文件只读，新建自由，解锁的老文件可改 */
  mode?: 'pasture' | 'append-only';
  gitTrackedCount?: number;
  frozenAt?: string;
};

export type AuditEventType =
  | 'intent_preview'
  | 'intent_lock'
  | 'auto_allow'
  | 'strict_block'
  | 'expand_granted'
  | 'write';

export type AuditChainEvent = {
  version: 1;
  at: string;
  type: AuditEventType;
  file: string;
  decisionBy: 'ai' | 'user' | 'system';
  reason: string;
  task?: string;
  tier?: 'strict' | 'warn' | 'unrelated';
  paths?: string[];
};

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
  addedPaths?: string[];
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

export function allowlistFilePath(workspaceRoot: string): string {
  return path.join(workspaceRoot, GIT_META_DIR, ALLOWLIST_NAME);
}

export function mcpSignalFilePath(workspaceRoot: string): string {
  return path.join(workspaceRoot, GIT_META_DIR, MCP_SIGNAL_NAME);
}

export function boundarySyncFilePath(workspaceRoot: string): string {
  return path.join(workspaceRoot, GIT_META_DIR, BOUNDARY_SYNC_NAME);
}

export function editBlockedFilePath(workspaceRoot: string): string {
  return path.join(workspaceRoot, GIT_META_DIR, 'edit-blocked.json');
}

export async function readAllowlistRecord(workspaceRoot: string): Promise<PersistedAllowlist | null> {
  try {
    const raw = await fs.readFile(allowlistFilePath(workspaceRoot), 'utf8');
    const data = JSON.parse(raw) as PersistedAllowlist;
    if (!Array.isArray(data.allowed)) return null;
    return data;
  } catch {
    return null;
  }
}

export async function releaseAgentSession(workspaceRoot: string): Promise<void> {
  const rec = await readAllowlistRecord(workspaceRoot);
  if (!rec?.locked) return;
  if (
    rec.lockMode !== 'full' &&
    rec.lockMode !== 'denyback' &&
    rec.mode !== 'append-only' &&
    !(rec.allowed?.length ?? 0) &&
    !(rec.denied?.length ?? 0)
  ) {
    return;
  }
  const file = allowlistFilePath(workspaceRoot);
  const payload: PersistedAllowlist = {
    ...rec,
    updatedAt: new Date().toISOString(),
    agentSessionActive: false,
  };
  await fs.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

export function auditChainFilePath(workspaceRoot: string): string {
  return path.join(workspaceRoot, GIT_META_DIR, AUDIT_CHAIN_NAME);
}

export async function appendAuditEvent(
  workspaceRoot: string,
  event: Omit<AuditChainEvent, 'version' | 'at'>,
): Promise<void> {
  const file = auditChainFilePath(workspaceRoot);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const line: AuditChainEvent = {
    version: 1,
    at: new Date().toISOString(),
    ...event,
  };
  await fs.appendFile(file, `${JSON.stringify(line)}\n`, 'utf8');
}

/** Fully clear lock state (unlock / before a fresh intent lock). */
export async function clearAllowlistRecord(workspaceRoot: string): Promise<PersistedAllowlist> {
  const file = allowlistFilePath(workspaceRoot);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const payload: PersistedAllowlist = {
    version: 2,
    updatedAt: new Date().toISOString(),
    allowed: [],
    guardActive: true,
  };
  await fs.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return payload;
}

export async function persistIntentAllowlist(
  workspaceRoot: string,
  input: {
    task: string;
    touch: string[];
    strict: string[];
    warn: string[];
    autoMode?: boolean;
  },
  locked = true,
): Promise<PersistedAllowlist> {
  const file = allowlistFilePath(workspaceRoot);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const allowed = [...new Set([...input.strict, ...input.warn])].sort((a, b) => a.localeCompare(b));
  const isLocked = locked && allowed.length > 0;
  // Replace entire record — never merge with prior lock_decouple / task allowlist.
  const payload: PersistedAllowlist = {
    version: 3,
    updatedAt: new Date().toISOString(),
    allowed,
    locked: isLocked ? true : undefined,
    guardActive: true,
    lockSource: isLocked ? 'mcp' : undefined,
    agentSessionActive: isLocked ? true : undefined,
    task: input.task,
    touch: [...input.touch],
    tiers: { strict: [...input.strict], warn: [...input.warn] },
    autoMode: input.autoMode ? true : undefined,
    lockMode: undefined,
    mode: undefined,
    frozenAt: undefined,
    gitTrackedCount: undefined,
    targets: undefined,
    currentBranch: undefined,
  };
  await fs.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return payload;
}

export async function mergeIntentAllowlist(
  workspaceRoot: string,
  addedPaths: string[],
): Promise<PersistedAllowlist | null> {
  const rec = await readAllowlistRecord(workspaceRoot);
  if (!rec?.locked) return null;
  const merged = [...new Set([...(rec.allowed ?? []), ...addedPaths])].sort((a, b) =>
    a.localeCompare(b),
  );
  const file = allowlistFilePath(workspaceRoot);
  const payload: PersistedAllowlist = {
    ...rec,
    version: rec.tiers ? 3 : rec.version,
    updatedAt: new Date().toISOString(),
    allowed: merged,
    locked: true,
    lockMode: rec.tiers ? undefined : rec.lockMode,
    mode: rec.tiers ? undefined : rec.mode,
    frozenAt: rec.tiers ? undefined : rec.frozenAt,
    tiers: rec.tiers
      ? {
          strict: [...new Set([...(rec.tiers.strict ?? []), ...addedPaths])].sort((a, b) =>
            a.localeCompare(b),
          ),
          warn: [...(rec.tiers.warn ?? [])],
        }
      : undefined,
  };
  await fs.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return payload;
}

/** 解耦架构：默认全锁 — 全部已跟踪文件只读，allowed 仅存 expand 解锁的老文件。 */
export async function persistDecoupleLock(
  workspaceRoot: string,
  input: { task?: string } = {},
): Promise<PersistedAllowlist> {
  const file = allowlistFilePath(workspaceRoot);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const at = new Date().toISOString();
  const payload: PersistedAllowlist = {
    version: 3,
    updatedAt: at,
    allowed: [],
    locked: true,
    guardActive: true,
    lockSource: 'mcp',
    agentSessionActive: true,
    lockMode: 'full',
    task: input.task ?? '解耦架构',
    frozenAt: at,
  };
  await fs.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return payload;
}

/** 反向锁（lkback）：`denied` 内只读，其余文件可自由修改。 */
export async function persistDenybackLock(
  workspaceRoot: string,
  input: { task?: string; denied: string[] },
): Promise<PersistedAllowlist> {
  const file = allowlistFilePath(workspaceRoot);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const sortedDenied = [...new Set(input.denied.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const at = new Date().toISOString();
  const payload: PersistedAllowlist = {
    version: 4,
    updatedAt: at,
    allowed: [],
    denied: sortedDenied,
    locked: true,
    guardActive: true,
    lockSource: 'mcp',
    agentSessionActive: true,
    lockMode: 'denyback',
    task: input.task ?? 'lkback 反向锁',
    frozenAt: at,
  };
  await fs.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return payload;
}

export async function mergeDenybackPaths(
  workspaceRoot: string,
  addedPaths: string[],
): Promise<PersistedAllowlist | null> {
  const rec = await readAllowlistRecord(workspaceRoot);
  if (!rec?.locked || rec.lockMode !== 'denyback') return null;
  const merged = [...new Set([...(rec.denied ?? []), ...addedPaths])].sort((a, b) =>
    a.localeCompare(b),
  );
  const file = allowlistFilePath(workspaceRoot);
  const payload: PersistedAllowlist = {
    ...rec,
    version: 4,
    updatedAt: new Date().toISOString(),
    denied: merged,
    locked: true,
  };
  await fs.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return payload;
}

export async function removeDenybackPath(
  workspaceRoot: string,
  pathToRemove: string,
): Promise<PersistedAllowlist | null> {
  const rec = await readAllowlistRecord(workspaceRoot);
  if (!rec?.locked || rec.lockMode !== 'denyback') return null;
  const norm = pathToRemove.replace(/\\/g, '/').replace(/^\.\/+/, '');
  const next = (rec.denied ?? []).filter((p) => {
    const n = p.replace(/\\/g, '/').replace(/^\.\/+/, '');
    return n !== norm;
  });
  const file = allowlistFilePath(workspaceRoot);
  const payload: PersistedAllowlist = {
    ...rec,
    version: 4,
    updatedAt: new Date().toISOString(),
    denied: next,
    locked: next.length > 0 ? true : undefined,
    lockMode: next.length > 0 ? 'denyback' : undefined,
  };
  if (!next.length) {
    await clearAllowlistRecord(workspaceRoot);
    return null;
  }
  await fs.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return payload;
}

/** 追加模式：默认全锁已有文件，允许新建，解锁的老文件才可改。 */
export async function persistAppendOnlyAllowlist(
  workspaceRoot: string,
  input: { task: string; gitFiles: string[]; autoMode?: boolean },
): Promise<PersistedAllowlist> {
  const file = allowlistFilePath(workspaceRoot);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const at = new Date().toISOString();
  const payload: PersistedAllowlist = {
    version: 4,
    updatedAt: at,
    allowed: [],
    locked: true,
    guardActive: true,
    lockSource: 'mcp',
    agentSessionActive: true,
    mode: 'append-only',
    gitTrackedCount: input.gitFiles.length,
    task: input.task,
    autoMode: input.autoMode ? true : undefined,
    frozenAt: at,
  };
  await fs.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return payload;
}

export async function persistAllowlist(
  workspaceRoot: string,
  allowed: string[],
  locked: boolean,
  guardActive = true,
): Promise<PersistedAllowlist> {
  if (!locked) {
    return clearAllowlistRecord(workspaceRoot);
  }
  const file = allowlistFilePath(workspaceRoot);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const sortedAllowed = [...new Set(allowed.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const isLocked = sortedAllowed.length > 0;
  const payload: PersistedAllowlist = {
    version: 2,
    updatedAt: new Date().toISOString(),
    allowed: sortedAllowed,
    locked: isLocked ? true : undefined,
    guardActive: guardActive ? true : undefined,
    lockSource: isLocked ? 'mcp' : undefined,
    agentSessionActive: isLocked ? true : undefined,
  };
  await fs.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return payload;
}

export async function writeMcpSignal(
  workspaceRoot: string,
  payload: Omit<McpSignalRecord, 'version' | 'at'>,
): Promise<void> {
  const file = mcpSignalFilePath(workspaceRoot);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const body: McpSignalRecord = {
    version: 1,
    at: new Date().toISOString(),
    ...payload,
  };
  await fs.writeFile(file, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
}

export async function writeBoundarySync(
  workspaceRoot: string,
  payload: Omit<BoundarySyncRecord, 'version' | 'at'>,
): Promise<void> {
  const file = boundarySyncFilePath(workspaceRoot);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const body: BoundarySyncRecord = {
    version: 1,
    at: new Date().toISOString(),
    ...payload,
  };
  await fs.writeFile(file, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
}

export async function writeBoundarySyncFromAllowlist(
  workspaceRoot: string,
  action: BoundarySyncAction,
  options: {
    clearEditBlocked?: boolean;
    retryWrite?: boolean;
    blockedPath?: string;
    blockedReason?: 'no-pasture' | 'outside-pasture' | 'full-lock-tracked';
  } = {},
): Promise<void> {
  const rec = await readAllowlistRecord(workspaceRoot);
  const lockMode =
    rec?.lockMode === 'full' ? 'full' : rec?.lockMode === 'denyback' ? 'denyback' : 'pasture';
  const mode = rec?.mode === 'append-only' ? 'append-only' : 'pasture';
  const allowed = [...new Set((rec?.allowed ?? []).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const denied = [...new Set((rec?.denied ?? []).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const locked =
    Boolean(rec?.locked) &&
    (lockMode === 'full' ||
      lockMode === 'denyback' ||
      mode === 'append-only' ||
      allowed.length > 0 ||
      denied.length > 0);
  await writeBoundarySync(workspaceRoot, {
    source: 'mcp',
    action,
    lockMode,
    mode,
    locked,
    allowed,
    denied: denied.length ? denied : undefined,
    clearEditBlocked: options.clearEditBlocked,
    retryWrite: options.retryWrite,
    blockedPath: options.blockedPath,
    blockedReason: options.blockedReason,
  });
}

export async function readEditBlocked(workspaceRoot: string): Promise<Record<string, unknown> | null> {
  try {
    const raw = await fs.readFile(editBlockedFilePath(workspaceRoot), 'utf8');
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}
