import * as fs from 'node:fs/promises';
import * as path from 'node:path';
const GIT_META_DIR = path.join('.git', 'horsewhip');
const ALLOWLIST_NAME = 'allowlist.json';
const MCP_SIGNAL_NAME = 'mcp-signal.json';
const BOUNDARY_SYNC_NAME = 'sync.json';
const AUDIT_CHAIN_NAME = 'audit-chain.jsonl';
export function allowlistFilePath(workspaceRoot) {
    return path.join(workspaceRoot, GIT_META_DIR, ALLOWLIST_NAME);
}
export function mcpSignalFilePath(workspaceRoot) {
    return path.join(workspaceRoot, GIT_META_DIR, MCP_SIGNAL_NAME);
}
export function boundarySyncFilePath(workspaceRoot) {
    return path.join(workspaceRoot, GIT_META_DIR, BOUNDARY_SYNC_NAME);
}
export function editBlockedFilePath(workspaceRoot) {
    return path.join(workspaceRoot, GIT_META_DIR, 'edit-blocked.json');
}
export async function readAllowlistRecord(workspaceRoot) {
    try {
        const raw = await fs.readFile(allowlistFilePath(workspaceRoot), 'utf8');
        const data = JSON.parse(raw);
        if (!Array.isArray(data.allowed))
            return null;
        return data;
    }
    catch {
        return null;
    }
}
export async function releaseAgentSession(workspaceRoot) {
    const rec = await readAllowlistRecord(workspaceRoot);
    if (!rec?.locked)
        return;
    if (rec.lockMode !== 'full' &&
        rec.lockMode !== 'denyback' &&
        rec.mode !== 'append-only' &&
        !(rec.allowed?.length ?? 0) &&
        !(rec.denied?.length ?? 0)) {
        return;
    }
    const file = allowlistFilePath(workspaceRoot);
    const payload = {
        ...rec,
        updatedAt: new Date().toISOString(),
        agentSessionActive: false,
    };
    await fs.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}
export function auditChainFilePath(workspaceRoot) {
    return path.join(workspaceRoot, GIT_META_DIR, AUDIT_CHAIN_NAME);
}
export async function appendAuditEvent(workspaceRoot, event) {
    const file = auditChainFilePath(workspaceRoot);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const line = {
        version: 1,
        at: new Date().toISOString(),
        ...event,
    };
    await fs.appendFile(file, `${JSON.stringify(line)}\n`, 'utf8');
}
/** Fully clear lock state (unlock / before a fresh intent lock). */
export async function clearAllowlistRecord(workspaceRoot) {
    const file = allowlistFilePath(workspaceRoot);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const payload = {
        version: 2,
        updatedAt: new Date().toISOString(),
        allowed: [],
        guardActive: true,
    };
    await fs.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    return payload;
}
export async function persistIntentAllowlist(workspaceRoot, input, locked = true) {
    const file = allowlistFilePath(workspaceRoot);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const allowed = [...new Set([...input.strict, ...input.warn])].sort((a, b) => a.localeCompare(b));
    const isLocked = locked && allowed.length > 0;
    // Replace entire record — never merge with prior lock_decouple / task allowlist.
    const payload = {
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
export async function mergeIntentAllowlist(workspaceRoot, addedPaths) {
    const rec = await readAllowlistRecord(workspaceRoot);
    if (!rec?.locked)
        return null;
    const merged = [...new Set([...(rec.allowed ?? []), ...addedPaths])].sort((a, b) => a.localeCompare(b));
    const file = allowlistFilePath(workspaceRoot);
    const payload = {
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
                strict: [...new Set([...(rec.tiers.strict ?? []), ...addedPaths])].sort((a, b) => a.localeCompare(b)),
                warn: [...(rec.tiers.warn ?? [])],
            }
            : undefined,
    };
    await fs.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    return payload;
}
/** 解耦架构：默认全锁 — 全部已跟踪文件只读，allowed 仅存 expand 解锁的老文件。 */
export async function persistDecoupleLock(workspaceRoot, input = {}) {
    const file = allowlistFilePath(workspaceRoot);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const at = new Date().toISOString();
    const payload = {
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
export async function persistDenybackLock(workspaceRoot, input) {
    const file = allowlistFilePath(workspaceRoot);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const sortedDenied = [...new Set(input.denied.filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const at = new Date().toISOString();
    const payload = {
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
export async function mergeDenybackPaths(workspaceRoot, addedPaths) {
    const rec = await readAllowlistRecord(workspaceRoot);
    if (!rec?.locked || rec.lockMode !== 'denyback')
        return null;
    const merged = [...new Set([...(rec.denied ?? []), ...addedPaths])].sort((a, b) => a.localeCompare(b));
    const file = allowlistFilePath(workspaceRoot);
    const payload = {
        ...rec,
        version: 4,
        updatedAt: new Date().toISOString(),
        denied: merged,
        locked: true,
    };
    await fs.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    return payload;
}
export async function removeDenybackPath(workspaceRoot, pathToRemove) {
    const rec = await readAllowlistRecord(workspaceRoot);
    if (!rec?.locked || rec.lockMode !== 'denyback')
        return null;
    const norm = pathToRemove.replace(/\\/g, '/').replace(/^\.\/+/, '');
    const next = (rec.denied ?? []).filter((p) => {
        const n = p.replace(/\\/g, '/').replace(/^\.\/+/, '');
        return n !== norm;
    });
    const file = allowlistFilePath(workspaceRoot);
    const payload = {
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
export async function persistAppendOnlyAllowlist(workspaceRoot, input) {
    const file = allowlistFilePath(workspaceRoot);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const at = new Date().toISOString();
    const payload = {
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
export async function persistAllowlist(workspaceRoot, allowed, locked, guardActive = true) {
    if (!locked) {
        return clearAllowlistRecord(workspaceRoot);
    }
    const file = allowlistFilePath(workspaceRoot);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const sortedAllowed = [...new Set(allowed.filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const isLocked = sortedAllowed.length > 0;
    const payload = {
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
export async function writeMcpSignal(workspaceRoot, payload) {
    const file = mcpSignalFilePath(workspaceRoot);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const body = {
        version: 1,
        at: new Date().toISOString(),
        ...payload,
    };
    await fs.writeFile(file, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
}
export async function writeBoundarySync(workspaceRoot, payload) {
    const file = boundarySyncFilePath(workspaceRoot);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const body = {
        version: 1,
        at: new Date().toISOString(),
        ...payload,
    };
    await fs.writeFile(file, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
}
export async function writeBoundarySyncFromAllowlist(workspaceRoot, action, options = {}) {
    const rec = await readAllowlistRecord(workspaceRoot);
    const lockMode = rec?.lockMode === 'full' ? 'full' : rec?.lockMode === 'denyback' ? 'denyback' : 'pasture';
    const mode = rec?.mode === 'append-only' ? 'append-only' : 'pasture';
    const allowed = [...new Set((rec?.allowed ?? []).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const denied = [...new Set((rec?.denied ?? []).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const locked = Boolean(rec?.locked) &&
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
export async function readEditBlocked(workspaceRoot) {
    try {
        const raw = await fs.readFile(editBlockedFilePath(workspaceRoot), 'utf8');
        return JSON.parse(raw);
    }
    catch {
        return null;
    }
}
