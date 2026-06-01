import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

const SESSION_AUDIT_NAME = 'session-audit.json';
const MAX_EVENTS = 200;

export type SessionAuditEventType =
  | 'user_request'
  | 'intent_lock'
  | 'auto_allow'
  | 'strict_block'
  | 'user_expand'
  | 'write';

export type SessionAuditEvent = {
  id: string;
  type: SessionAuditEventType;
  at: string;
  causedBy?: string;
  file?: string;
  text?: string;
  reason?: string;
  user?: string;
  paths?: string[];
};

export type SessionAuditFile = {
  version: 1;
  task: string;
  user: string;
  mode: 'auto' | 'manual';
  session: string;
  updatedAt: string;
  events: SessionAuditEvent[];
};

export type SessionAuditView = SessionAuditFile & {
  workspaceRoot: string;
};

type SessionIndex = {
  userRequest?: string;
  intentLock?: string;
  lastBlockByFile: Map<string, string>;
  autoAllowByFile: Map<string, string>;
};

const sessionCache = new Map<string, SessionAuditFile>();
const indexCache = new Map<string, SessionIndex>();
const changeEmitter = new vscode.EventEmitter<string>();

export const onSessionAuditChanged = changeEmitter.event;

function sessionAuditPath(workspaceRoot: string): string {
  return path.join(workspaceRoot, '.git', 'horsewhip', SESSION_AUDIT_NAME);
}

function emptyIndex(): SessionIndex {
  return { lastBlockByFile: new Map(), autoAllowByFile: new Map() };
}

function rebuildIndex(session: SessionAuditFile): SessionIndex {
  const idx = emptyIndex();
  for (const e of session.events) {
    if (e.type === 'user_request') idx.userRequest = e.id;
    if (e.type === 'intent_lock') idx.intentLock = e.id;
    if (e.type === 'strict_block' && e.file) idx.lastBlockByFile.set(e.file, e.id);
    if (e.type === 'auto_allow' && e.file) idx.autoAllowByFile.set(e.file, e.id);
  }
  return idx;
}

function nextEventId(session: SessionAuditFile): string {
  return `e-${session.events.length + 1}`;
}

export async function loadSessionAudit(
  workspaceRoot: string,
  options?: { fresh?: boolean },
): Promise<SessionAuditFile | null> {
  if (!options?.fresh) {
    const cached = sessionCache.get(workspaceRoot);
    if (cached) return cached;
  }

  const file = sessionAuditPath(workspaceRoot);
  try {
    const raw = await fs.promises.readFile(file, 'utf8');
    const data = JSON.parse(raw) as SessionAuditFile;
    if (data.version !== 1 || !Array.isArray(data.events)) return null;
    sessionCache.set(workspaceRoot, data);
    indexCache.set(workspaceRoot, rebuildIndex(data));
    return data;
  } catch {
    sessionCache.delete(workspaceRoot);
    indexCache.delete(workspaceRoot);
    return null;
  }
}

export function invalidateSessionAuditCache(workspaceRoot: string): void {
  sessionCache.delete(workspaceRoot);
  indexCache.delete(workspaceRoot);
}

/** MCP rewrote session-audit.json — drop cache and refresh 守护记录. */
export function notifySessionAuditExternalChange(workspaceRoot: string): void {
  invalidateSessionAuditCache(workspaceRoot);
  changeEmitter.fire(workspaceRoot);
}

async function persistSession(workspaceRoot: string, session: SessionAuditFile): Promise<void> {
  session.updatedAt = new Date().toISOString();
  sessionCache.set(workspaceRoot, session);
  indexCache.set(workspaceRoot, rebuildIndex(session));
  const file = sessionAuditPath(workspaceRoot);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await fs.promises.writeFile(file, `${JSON.stringify(session, null, 2)}\n`, 'utf8');
  changeEmitter.fire(workspaceRoot);
}

export async function startSessionAudit(
  workspaceRoot: string,
  input: {
    task: string;
    userText: string;
    user?: string;
    mode?: 'auto' | 'manual';
  },
): Promise<SessionAuditFile> {
  const at = new Date().toISOString();
  const session: SessionAuditFile = {
    version: 1,
    task: input.task,
    user: input.user ?? os.userInfo().username ?? 'unknown',
    mode: input.mode ?? 'manual',
    session: at,
    updatedAt: at,
    events: [],
  };
  const reqId = nextEventId(session);
  session.events.push({
    id: reqId,
    type: 'user_request',
    at,
    text: input.userText,
  });
  indexCache.set(workspaceRoot, { ...emptyIndex(), userRequest: reqId });
  await persistSession(workspaceRoot, session);
  return session;
}

export async function appendSessionAuditEvent(
  workspaceRoot: string,
  event: Omit<SessionAuditEvent, 'id' | 'at'> & { at?: string; causedBy?: string },
): Promise<string | null> {
  let session = await loadSessionAudit(workspaceRoot, { fresh: true });
  if (!session) return null;

  const idx = indexCache.get(workspaceRoot) ?? rebuildIndex(session);
  const at = event.at ?? new Date().toISOString();
  const id = nextEventId(session);

  let causedBy = event.causedBy;
  if (!causedBy) {
    if (event.type === 'intent_lock') causedBy = idx.userRequest;
    else if (event.type === 'auto_allow') causedBy = idx.intentLock ?? idx.userRequest;
    else if (event.type === 'strict_block') causedBy = idx.intentLock ?? idx.userRequest;
    else if (event.type === 'user_expand' && event.file) {
      causedBy = idx.lastBlockByFile.get(event.file) ?? idx.intentLock ?? idx.userRequest;
    } else if (event.type === 'write' && event.file) {
      causedBy =
        idx.autoAllowByFile.get(event.file) ??
        idx.lastBlockByFile.get(event.file) ??
        idx.intentLock ??
        idx.userRequest;
    }
  }

  const row: SessionAuditEvent = {
    id,
    type: event.type,
    at,
    causedBy,
    file: event.file,
    text: event.text,
    reason: event.reason,
    user: event.user,
    paths: event.paths?.length ? [...event.paths] : undefined,
  };
  session.events.push(row);
  if (session.events.length > MAX_EVENTS) {
    session.events = session.events.slice(-MAX_EVENTS);
  }

  if (event.type === 'intent_lock') idx.intentLock = id;
  if (event.type === 'strict_block' && event.file) idx.lastBlockByFile.set(event.file, id);
  if (event.type === 'auto_allow' && event.file) idx.autoAllowByFile.set(event.file, id);
  indexCache.set(workspaceRoot, idx);

  await persistSession(workspaceRoot, session);
  return id;
}

export function traceSessionEvent(
  session: SessionAuditFile,
  eventId: string,
): SessionAuditEvent[] {
  const byId = new Map(session.events.map((e) => [e.id, e]));
  const chain: SessionAuditEvent[] = [];
  let cur = byId.get(eventId);
  while (cur) {
    chain.unshift(cur);
    cur = cur.causedBy ? byId.get(cur.causedBy) : undefined;
  }
  return chain;
}

export function sessionEventLabel(e: SessionAuditEvent): string {
  switch (e.type) {
    case 'user_request':
      return e.text ? `用户指令：${e.text}` : '用户指令';
    case 'intent_lock':
      return e.reason ?? `圈定 ${e.paths?.length ?? 0} 个文件`;
    case 'auto_allow':
      return e.file ? `${e.file} · ${e.reason ?? '边缘区自动纳入'}` : e.reason ?? '边缘自动纳入';
    case 'strict_block':
      return e.file ? `${e.file} · ${e.reason ?? '不在允许范围'}` : e.reason ?? '严格拦截';
    case 'user_expand':
      return e.file ? `${e.file} · ${e.user ?? '用户批准扩展'}` : e.user ?? '用户批准扩展';
    case 'write':
      return e.file ? `写入 ${e.file}` : '写入';
    default:
      return e.type;
  }
}

export function pathTier(
  rel: string,
  tiers: { strict: string[]; warn: string[] } | undefined,
): 'strict' | 'warn' | 'unrelated' {
  if (!tiers) return 'strict';
  if (tiers.warn.includes(rel)) return 'warn';
  if (tiers.strict.includes(rel)) return 'strict';
  return 'unrelated';
}

export async function buildSessionAuditView(workspaceRoot: string): Promise<SessionAuditView | null> {
  const session = await loadSessionAudit(workspaceRoot, { fresh: true });
  if (!session?.events.length) return null;
  return { ...session, workspaceRoot };
}

const writeDedupe = new Map<string, number>();

export async function recordSessionWrite(
  workspaceRoot: string,
  rel: string,
  tier: 'strict' | 'warn' | 'unrelated' = 'strict',
): Promise<void> {
  const key = `${workspaceRoot}::write::${rel}`;
  const last = writeDedupe.get(key) ?? 0;
  if (Date.now() - last < 3000) return;
  writeDedupe.set(key, Date.now());
  await appendSessionAuditEvent(workspaceRoot, {
    type: 'write',
    file: rel,
    reason: tier === 'warn' ? '边缘区写入' : '核心区内写入',
  });
}
