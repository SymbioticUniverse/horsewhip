import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
const SESSION_AUDIT_NAME = 'session-audit.json';
const MAX_EVENTS = 200;
const indexByRoot = new Map();
function sessionAuditPath(workspaceRoot) {
    return path.join(workspaceRoot, '.git', 'horsewhip', SESSION_AUDIT_NAME);
}
function emptyIndex() {
    return { lastBlockByFile: new Map(), autoAllowByFile: new Map() };
}
function rebuildIndex(session) {
    const idx = emptyIndex();
    for (const e of session.events) {
        if (e.type === 'user_request')
            idx.userRequest = e.id;
        if (e.type === 'intent_lock')
            idx.intentLock = e.id;
        if (e.type === 'strict_block' && e.file)
            idx.lastBlockByFile.set(e.file, e.id);
        if (e.type === 'auto_allow' && e.file)
            idx.autoAllowByFile.set(e.file, e.id);
    }
    return idx;
}
export async function loadSessionAudit(workspaceRoot) {
    try {
        const raw = await fs.readFile(sessionAuditPath(workspaceRoot), 'utf8');
        const data = JSON.parse(raw);
        if (data.version !== 1 || !Array.isArray(data.events))
            return null;
        indexByRoot.set(workspaceRoot, rebuildIndex(data));
        return data;
    }
    catch {
        return null;
    }
}
function nextEventId(session) {
    return `e-${session.events.length + 1}`;
}
async function persistSession(workspaceRoot, session) {
    session.updatedAt = new Date().toISOString();
    const file = sessionAuditPath(workspaceRoot);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, `${JSON.stringify(session, null, 2)}\n`, 'utf8');
}
export function sessionHasIntentLock(session) {
    return session.events.some((e) => e.type === 'intent_lock');
}
/** Reuse preview session (user_request only); otherwise start fresh. */
export async function prepareLockSessionAudit(workspaceRoot, input) {
    const existing = await loadSessionAudit(workspaceRoot);
    if (existing &&
        existing.task !== input.task &&
        (sessionHasIntentLock(existing) || existing.events.some((e) => e.type === 'user_request'))) {
        return startSessionAudit(workspaceRoot, input);
    }
    if (existing && !sessionHasIntentLock(existing) && existing.task === input.task) {
        const req = existing.events.find((e) => e.type === 'user_request');
        if (req && input.userText)
            req.text = input.userText;
        await persistSession(workspaceRoot, existing);
        indexByRoot.set(workspaceRoot, rebuildIndex(existing));
        return existing;
    }
    return startSessionAudit(workspaceRoot, input);
}
export async function startSessionAudit(workspaceRoot, input) {
    const at = new Date().toISOString();
    const session = {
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
    indexByRoot.set(workspaceRoot, { ...emptyIndex(), userRequest: reqId });
    await persistSession(workspaceRoot, session);
    return session;
}
export async function appendSessionAuditEvent(workspaceRoot, event) {
    let session = await loadSessionAudit(workspaceRoot);
    if (!session)
        return null;
    const idx = indexByRoot.get(workspaceRoot) ?? rebuildIndex(session);
    const at = event.at ?? new Date().toISOString();
    const id = nextEventId(session);
    let causedBy = event.causedBy;
    if (!causedBy) {
        if (event.type === 'intent_lock')
            causedBy = idx.userRequest;
        else if (event.type === 'auto_allow')
            causedBy = idx.intentLock ?? idx.userRequest;
        else if (event.type === 'strict_block')
            causedBy = idx.intentLock ?? idx.userRequest;
        else if (event.type === 'user_expand' && event.file) {
            causedBy = idx.lastBlockByFile.get(event.file) ?? idx.intentLock ?? idx.userRequest;
        }
        else if (event.type === 'write' && event.file) {
            causedBy =
                idx.autoAllowByFile.get(event.file) ??
                    idx.lastBlockByFile.get(event.file) ??
                    idx.intentLock ??
                    idx.userRequest;
        }
        else if (event.type === 'file_unlocked' && event.file) {
            causedBy = idx.lastBlockByFile.get(event.file) ?? idx.intentLock ?? idx.userRequest;
        }
        else if (event.type === 'file_locked') {
            causedBy = idx.intentLock ?? idx.userRequest;
        }
        else if (event.type === 'mode_switch') {
            causedBy = idx.userRequest;
        }
    }
    session.events.push({
        id,
        type: event.type,
        at,
        causedBy,
        file: event.file,
        text: event.text,
        reason: event.reason,
        user: event.user,
        paths: event.paths?.length ? [...event.paths] : undefined,
    });
    if (session.events.length > MAX_EVENTS) {
        session.events = session.events.slice(-MAX_EVENTS);
    }
    if (event.type === 'intent_lock')
        idx.intentLock = id;
    if (event.type === 'mode_switch')
        idx.intentLock = id;
    if (event.type === 'strict_block' && event.file)
        idx.lastBlockByFile.set(event.file, id);
    if (event.type === 'auto_allow' && event.file)
        idx.autoAllowByFile.set(event.file, id);
    if (event.type === 'file_unlocked' && event.file) {
        idx.lastBlockByFile.delete(event.file);
        idx.autoAllowByFile.set(event.file, id);
    }
    indexByRoot.set(workspaceRoot, idx);
    await persistSession(workspaceRoot, session);
    return id;
}
export async function recordSessionWriteMcp(workspaceRoot, rel, tier = 'strict') {
    return appendSessionAuditEvent(workspaceRoot, {
        type: 'write',
        file: rel,
        reason: tier === 'warn' ? '边缘区写入' : '核心区内写入',
    });
}
export function pathTier(rel, tiers) {
    if (!tiers)
        return 'strict';
    if (tiers.warn.includes(rel))
        return 'warn';
    if (tiers.strict.includes(rel))
        return 'strict';
    return 'unrelated';
}
