#!/usr/bin/env node
import * as fs from 'node:fs/promises';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { allowlistFilePath, clearAllowlistRecord, mergeIntentAllowlist, persistAllowlist, persistAppendOnlyAllowlist, persistDecoupleLock, persistDenybackLock, persistIntentAllowlist, mergeDenybackPaths, removeDenybackPath, readAllowlistRecord, readEditBlocked, releaseAgentSession, writeBoundarySync, writeBoundarySyncFromAllowlist, writeMcpSignal, } from './persist.js';
import { assertMcpIntegrityOrExit } from './integrity.js';
import { horsewhipAutoCommit } from './autoCommit.js';
import { resolveExpandPaths, validateIntentLock } from './intentLock.js';
import { validateExpandPaths, validateInitialLockPaths } from './scopePolicy.js';
import { appendSessionAuditEvent, loadSessionAudit, pathTier, prepareLockSessionAudit, recordSessionWriteMcp, startSessionAudit, } from './sessionAudit.js';
import { assertGitWorkspace, gitIsTrackedPath, gitTrackedFileCount, normalizeRelPaths, resolveWorkspaceRoot } from './workspace.js';
assertMcpIntegrityOrExit(process.argv[1] ?? '');
const server = new McpServer({
    name: 'horsewhip',
    version: '3.1.0',
});
function workspaceOrThrow() {
    const root = resolveWorkspaceRoot();
    assertGitWorkspace(root);
    return root;
}
function textResult(data) {
    return {
        content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    };
}
server.registerTool('horsewhip_lock_intent', {
    description: 'Declare task intent + touch globs; system resolves files and optional strict/warn tiers. Prefer over lock_paths.',
    inputSchema: {
        task: z.string().min(1),
        touch: z.array(z.string()).min(1),
        core: z.array(z.string()).optional(),
        edge: z.array(z.string()).optional(),
        auto: z.boolean().optional(),
        preview: z.boolean().optional(),
        userText: z.string().optional(),
    },
}, async ({ task, touch, core, edge, auto, preview, userText }) => {
    const root = workspaceOrThrow();
    const verdict = validateIntentLock(root, { task, touch, core, edge, auto, preview });
    if (!verdict.ok) {
        throw new Error(JSON.stringify(verdict));
    }
    const { partition } = verdict;
    if (preview) {
        await startSessionAudit(root, {
            task,
            userText: userText ?? task,
            mode: auto ? 'auto' : 'manual',
        });
        return textResult({
            ok: true,
            preview: true,
            locked: false,
            workspaceRoot: root,
            task,
            touch,
            strict: partition.strict,
            warn: partition.warn,
            resolved: partition.resolved,
            summary: partition.summary,
            confirmHint: '向用户展示分区表；用户认可后再次调用 lock_intent（preview=false）',
        });
    }
    const existing = await readAllowlistRecord(root);
    if (existing?.locked && existing.task && existing.task !== task) {
        await clearAllowlistRecord(root);
    }
    const record = await persistIntentAllowlist(root, {
        task,
        touch,
        strict: partition.strict,
        warn: partition.warn,
        autoMode: auto,
    }, true);
    await prepareLockSessionAudit(root, {
        task,
        userText: userText ?? task,
        mode: auto ? 'auto' : 'manual',
    });
    await appendSessionAuditEvent(root, {
        type: 'intent_lock',
        paths: partition.resolved,
        reason: partition.summary,
    });
    for (const f of partition.warn) {
        await appendSessionAuditEvent(root, {
            type: 'auto_allow',
            file: f,
            reason: '边缘文件：AI 自动纳入 warn 区',
        });
    }
    await writeMcpSignal(root, { type: 'lock', playWhip: false });
    await writeBoundarySyncFromAllowlist(root, 'lock', { clearEditBlocked: true });
    return textResult({
        ok: true,
        preview: false,
        locked: true,
        workspaceRoot: root,
        allowed: record.allowed,
        strict: partition.strict,
        warn: partition.warn,
        resolved: partition.resolved,
        summary: partition.summary,
        autoMode: Boolean(auto),
    });
});
server.registerTool('horsewhip_lock_decouple', {
    description: '解耦架构：默认全锁。全部 git 已跟踪文件只读；仅允许新建未跟踪文件；改老文件需 horsewhip_expand_boundary 解锁。',
    inputSchema: {
        task: z.string().optional(),
        userText: z.string().optional(),
    },
}, async ({ task, userText }) => {
    const root = workspaceOrThrow();
    const trackedCount = await gitTrackedFileCount(root);
    const record = await persistDecoupleLock(root, { task });
    const label = task ?? '解耦架构：默认全锁';
    await startSessionAudit(root, {
        task: label,
        userText: userText ?? task ?? '解耦架构：全部老代码只读，仅允许新建文件',
        mode: 'manual',
    });
    await appendSessionAuditEvent(root, {
        type: 'intent_lock',
        paths: [],
        reason: `解耦架构：${trackedCount} 个已跟踪文件只读；allowed 仅记录 unlock 的老文件`,
    });
    await writeMcpSignal(root, { type: 'lock', playWhip: false });
    await writeBoundarySyncFromAllowlist(root, 'lock', { clearEditBlocked: true });
    return textResult({
        ok: true,
        lockMode: 'full',
        locked: true,
        workspaceRoot: root,
        trackedFiles: trackedCount,
        unlocked: record.allowed,
        summary: '全部已跟踪文件只读；新建文件自由；改老文件 → expand_boundary',
        next: ['horsewhip_whip_ceremony phase=lock', '新建文件实现功能', 'horsewhip_record_write 记录写入'],
    });
});
server.registerTool('horsewhip_lock_append_only', {
    description: '追加模式：默认全锁所有 git 已跟踪文件（只读），AI 可自由新建文件；改老文件需 unlock_file 逐个解锁。',
    inputSchema: {
        task: z.string().min(1).optional(),
        auto: z.boolean().optional(),
        userText: z.string().optional(),
    },
}, async ({ task, auto, userText }) => {
    const root = workspaceOrThrow();
    const { execSync } = await import('node:child_process');
    const gitFiles = execSync('git ls-files', { cwd: root, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 })
        .trim()
        .split('\n')
        .filter(Boolean);
    const label = task ?? '追加模式：默认全锁';
    const record = await persistAppendOnlyAllowlist(root, {
        task: label,
        gitFiles,
        autoMode: auto,
    });
    await startSessionAudit(root, {
        task: label,
        userText: userText ?? task ?? '追加模式：已有代码只读，新文件自由',
        mode: auto ? 'auto' : 'manual',
    });
    await appendSessionAuditEvent(root, {
        type: 'mode_switch',
        reason: `追加模式：${gitFiles.length} 个已跟踪文件只读；新建自由；改老文件需解锁`,
        paths: gitFiles,
    });
    await appendSessionAuditEvent(root, {
        type: 'intent_lock',
        reason: `追加模式启用，${gitFiles.length} 个已跟踪文件`,
    });
    await writeMcpSignal(root, { type: 'lock', playWhip: false });
    await writeBoundarySyncFromAllowlist(root, 'lock', { clearEditBlocked: true });
    return textResult({
        ok: true,
        locked: true,
        workspaceRoot: root,
        mode: 'append-only',
        gitTrackedCount: gitFiles.length,
        unlocked: record.allowed,
        summary: `${gitFiles.length} 个已跟踪文件只读；新建文件自由；改老文件 → unlock_file`,
        next: ['horsewhip_whip_ceremony phase=lock', '新建文件实现功能', 'horsewhip_unlock_file 解锁需改的老文件'],
    });
});
server.registerTool('horsewhip_unlock_file', {
    description: '在追加模式下解锁一个已有文件，使其可被编辑。调用后该文件加入 allowed 清单。',
    inputSchema: {
        path: z.string().min(1),
        reason: z.string().optional(),
    },
}, async ({ path: filePath, reason }) => {
    const root = workspaceOrThrow();
    const rec = await readAllowlistRecord(root);
    if (!rec?.locked) {
        throw new Error('Boundary is not locked. Call horsewhip_lock_append_only first.');
    }
    if (rec.mode !== 'append-only' && rec.lockMode !== 'full') {
        throw new Error('This tool requires append-only or full lock mode. Use horsewhip_lock_append_only or horsewhip_lock_decouple first.');
    }
    const rel = normalizeRelPaths(root, [filePath])[0];
    if (!rel)
        throw new Error('Invalid path');
    const isTracked = await gitIsTrackedPath(root, rel);
    if (!isTracked) {
        throw new Error(`File "${rel}" is not tracked by git. New files are already writable in append-only mode.`);
    }
    if ((rec.allowed ?? []).some((a) => {
        const p = a.replace(/\\/g, '/').replace(/^\.\/+/, '');
        return p === rel;
    })) {
        return textResult({ ok: true, workspaceRoot: root, file: rel, note: 'Already unlocked', allowed: rec.allowed });
    }
    const merged = [...(rec.allowed ?? []), rel].sort((a, b) => a.localeCompare(b));
    const payload = {
        ...rec,
        version: 4,
        updatedAt: new Date().toISOString(),
        allowed: merged,
        locked: true,
    };
    const file = allowlistFilePath(root);
    await fs.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    await appendSessionAuditEvent(root, {
        type: 'file_unlocked',
        file: rel,
        user: '用户确认解锁',
        reason: reason ?? 'unlock_file',
    });
    await writeMcpSignal(root, { type: 'expand', playWhip: false, addedPaths: [rel] });
    await writeBoundarySyncFromAllowlist(root, 'unlock_file', { clearEditBlocked: true });
    return textResult({ ok: true, workspaceRoot: root, file: rel, unlocked: true, allowed: merged });
});
server.registerTool('horsewhip_lock_file', {
    description: '在追加模式下重新锁定一个已解锁的文件，使其恢复只读。',
    inputSchema: {
        path: z.string().min(1),
        reason: z.string().optional(),
    },
}, async ({ path: filePath, reason }) => {
    const root = workspaceOrThrow();
    const rec = await readAllowlistRecord(root);
    if (!rec?.locked) {
        throw new Error('Boundary is not locked.');
    }
    if (rec.mode !== 'append-only' && rec.lockMode !== 'full') {
        throw new Error('This tool requires append-only or full lock mode.');
    }
    const rel = normalizeRelPaths(root, [filePath])[0];
    if (!rel)
        throw new Error('Invalid path');
    const idx = (rec.allowed ?? []).findIndex((a) => {
        const p = a.replace(/\\/g, '/').replace(/^\.\/+/, '');
        return p === rel;
    });
    if (idx === -1) {
        return textResult({ ok: true, workspaceRoot: root, file: rel, note: 'Already locked', allowed: rec.allowed });
    }
    const next = [...(rec.allowed ?? [])];
    next.splice(idx, 1);
    const payload = {
        ...rec,
        version: 4,
        updatedAt: new Date().toISOString(),
        allowed: next,
        locked: true,
    };
    const file = allowlistFilePath(root);
    await fs.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    await appendSessionAuditEvent(root, {
        type: 'file_locked',
        file: rel,
        user: '用户确认锁定',
        reason: reason ?? 'lock_file',
    });
    await writeBoundarySyncFromAllowlist(root, 'lock_file', { clearEditBlocked: true });
    return textResult({ ok: true, workspaceRoot: root, file: rel, locked: true, allowed: next });
});
server.registerTool('horsewhip_lock_lkback', {
    description: '反向锁（lkback）：指定路径只读，其余文件可自由修改。与 lock_paths 白名单相反。用于 /horsewhip-lkback。',
    inputSchema: {
        paths: z.array(z.string()).min(1),
        task: z.string().optional(),
        userText: z.string().optional(),
    },
}, async ({ paths, task, userText }) => {
    const root = workspaceOrThrow();
    const rel = normalizeRelPaths(root, paths);
    const scope = validateInitialLockPaths(rel);
    if (!scope.ok) {
        throw new Error(JSON.stringify({
            code: scope.code,
            message: scope.message,
            hints: scope.hints,
            rejected: scope.rejected,
        }));
    }
    const label = task ?? 'lkback 反向锁';
    const record = await persistDenybackLock(root, { task: label, denied: scope.paths });
    await startSessionAudit(root, {
        task: label,
        userText: userText ?? task ?? `反向锁禁止修改：${scope.paths.join(', ')}`,
        mode: 'manual',
    });
    await appendSessionAuditEvent(root, {
        type: 'intent_lock',
        paths: scope.paths,
        reason: `lkback 反向锁：${scope.paths.length} 个路径只读，其余可改`,
    });
    await writeMcpSignal(root, { type: 'lock', playWhip: false });
    await writeBoundarySyncFromAllowlist(root, 'lock', { clearEditBlocked: true });
    return textResult({
        ok: true,
        lockMode: 'denyback',
        locked: true,
        workspaceRoot: root,
        denied: record.denied,
        summary: `${scope.paths.length} 个文件只读；其余路径可自由修改`,
        next: ['horsewhip_whip_ceremony phase=lock', '改除 denied 外的文件', 'horsewhip_record_write 记录写入'],
    });
});
server.registerTool('horsewhip_add_denied', {
    description: 'lkback 模式：向 denied 列表追加禁止修改的路径（须已 lock_lkback）。',
    inputSchema: {
        paths: z.array(z.string()).min(1),
        grantedBy: z.enum(['user', 'ai']).optional(),
    },
}, async ({ paths, grantedBy }) => {
    const root = workspaceOrThrow();
    const rec = await readAllowlistRecord(root);
    if (!rec?.locked || rec.lockMode !== 'denyback') {
        throw new Error('Boundary is not in lkback mode. Call horsewhip_lock_lkback first.');
    }
    const rel = normalizeRelPaths(root, paths);
    const scope = validateExpandPaths(rel);
    if (!scope.ok) {
        throw new Error(JSON.stringify({ code: scope.code, message: scope.message, rejected: scope.rejected }));
    }
    const record = await mergeDenybackPaths(root, scope.paths);
    await appendSessionAuditEvent(root, {
        type: 'user_expand',
        paths: scope.paths,
        reason: grantedBy === 'user' ? '用户同意追加禁止路径' : '追加 lkback denied',
    });
    await writeMcpSignal(root, { type: 'expand', playWhip: false, addedPaths: scope.paths });
    await writeBoundarySyncFromAllowlist(root, 'expand', { clearEditBlocked: true });
    return textResult({
        ok: true,
        lockMode: 'denyback',
        denied: record?.denied ?? [],
        added: scope.paths,
    });
});
server.registerTool('horsewhip_remove_denied', {
    description: 'lkback 模式：从 denied 移除路径，恢复该文件可编辑（须用户同意）。',
    inputSchema: {
        path: z.string().min(1),
        grantedBy: z.enum(['user', 'ai']).optional(),
    },
}, async ({ path: filePath, grantedBy }) => {
    const root = workspaceOrThrow();
    const rec = await readAllowlistRecord(root);
    if (!rec?.locked || rec.lockMode !== 'denyback') {
        throw new Error('Boundary is not in lkback mode.');
    }
    const rel = normalizeRelPaths(root, [filePath])[0];
    if (!rel)
        throw new Error('Invalid path');
    const record = await removeDenybackPath(root, rel);
    await appendSessionAuditEvent(root, {
        type: 'user_expand',
        paths: [rel],
        reason: grantedBy === 'user' ? '用户同意解除反向锁' : 'remove_denied',
    });
    await writeBoundarySyncFromAllowlist(root, 'expand', { clearEditBlocked: true, retryWrite: true });
    return textResult({
        ok: true,
        lockMode: 'denyback',
        removed: rel,
        denied: record?.denied ?? [],
        locked: Boolean(record?.locked),
    });
});
server.registerTool('horsewhip_lock_paths', {
    description: 'Lock allowed file paths for the current task (minimum scope only: specific files or deep subdirs, not src/). Writes allowlist.json.',
    inputSchema: {
        paths: z.array(z.string()).min(1),
        reason: z.string().optional(),
    },
}, async ({ paths, reason }) => {
    const root = workspaceOrThrow();
    const rel = normalizeRelPaths(root, paths);
    const scope = validateInitialLockPaths(rel);
    if (!scope.ok) {
        throw new Error(JSON.stringify({
            code: scope.code,
            message: scope.message,
            hints: scope.hints,
            rejected: scope.rejected,
        }));
    }
    const record = await persistAllowlist(root, scope.paths, true);
    await writeMcpSignal(root, { type: 'lock', playWhip: false });
    await writeBoundarySyncFromAllowlist(root, 'lock', { clearEditBlocked: true });
    return textResult({
        ok: true,
        workspaceRoot: root,
        allowed: record.allowed,
        locked: true,
        reason: reason ?? null,
    });
});
server.registerTool('horsewhip_unlock', {
    description: 'Clear boundary lock and allowlist (global unlock).',
    inputSchema: {},
}, async () => {
    const root = workspaceOrThrow();
    await clearAllowlistRecord(root);
    await writeMcpSignal(root, { type: 'unlock', playWhip: false });
    await writeBoundarySync(root, {
        source: 'mcp',
        action: 'unlock',
        lockMode: 'pasture',
        mode: 'pasture',
        locked: false,
        allowed: [],
        clearEditBlocked: true,
    });
    return textResult({ ok: true, workspaceRoot: root, locked: false, allowed: [] });
});
server.registerTool('horsewhip_get_boundary', {
    description: 'Read current allowlist, lock state, and recent edit-blocked marker.',
    inputSchema: {},
}, async () => {
    const root = workspaceOrThrow();
    const record = await readAllowlistRecord(root);
    const editBlocked = await readEditBlocked(root);
    const sessionAudit = await loadSessionAudit(root);
    const full = record?.lockMode === 'full' || record?.mode === 'append-only';
    const denyback = record?.lockMode === 'denyback';
    const locked = Boolean(record?.locked) &&
        (full || denyback || (record?.allowed?.length ?? 0) > 0);
    return textResult({
        workspaceRoot: root,
        allowed: record?.allowed ?? [],
        denied: record?.denied ?? [],
        locked,
        lockMode: record?.lockMode ?? 'pasture',
        mode: record?.mode ?? (record?.lockMode === 'full' ? 'append-only' : 'pasture'),
        gitTrackedCount: record?.gitTrackedCount ?? null,
        guardActive: record?.guardActive !== false,
        updatedAt: record?.updatedAt ?? null,
        task: record?.task ?? null,
        touch: record?.touch ?? null,
        tiers: record?.tiers ?? null,
        autoMode: record?.autoMode ?? false,
        sessionAudit,
        editBlocked,
    });
});
server.registerTool('horsewhip_expand_boundary', {
    description: 'Merge paths into locked allowlist after user agrees. Supports globs; inline=true for one-round expand.',
    inputSchema: {
        paths: z.array(z.string()).min(1),
        inline: z.boolean().optional(),
        grantedBy: z.enum(['user', 'ai']).optional(),
    },
}, async ({ paths, inline, grantedBy }) => {
    const root = workspaceOrThrow();
    const rec = await readAllowlistRecord(root);
    if (!rec?.locked) {
        throw new Error('Boundary is not locked. Call horsewhip_lock_intent or horsewhip_lock_paths first.');
    }
    if (rec.lockMode === 'denyback') {
        throw new Error('lkback 反向锁模式请用 horsewhip_add_denied 或 horsewhip_remove_denied，不要用 expand_boundary。');
    }
    const rel = normalizeRelPaths(root, paths);
    const resolved = resolveExpandPaths(root, rel);
    const scope = validateExpandPaths(resolved.length ? resolved : rel);
    if (!scope.ok) {
        throw new Error(JSON.stringify({
            code: scope.code,
            message: scope.message,
            hints: scope.hints,
            rejected: scope.rejected,
        }));
    }
    const merged = [...new Set([...(rec.allowed ?? []), ...scope.paths])].sort((a, b) => a.localeCompare(b));
    const before = [...(rec.allowed ?? [])];
    const record = (await mergeIntentAllowlist(root, scope.paths)) ??
        (await persistAllowlist(root, merged, true, rec.guardActive !== false));
    for (const p of scope.paths) {
        await appendSessionAuditEvent(root, {
            type: 'user_expand',
            file: p,
            user: grantedBy === 'ai' ? 'AI 批准' : '同意扩展',
            reason: inline ? '内联回合扩展' : 'expand_boundary',
        });
    }
    await writeMcpSignal(root, {
        type: inline ? 'inline_expand' : 'expand',
        playWhip: false,
        addedPaths: scope.paths,
        previousAllowed: before,
        inlinePath: inline ? scope.paths[0] : undefined,
        retryWrite: Boolean(inline),
    });
    await writeBoundarySyncFromAllowlist(root, inline ? 'inline_expand' : 'expand', {
        clearEditBlocked: true,
        retryWrite: Boolean(inline),
        blockedPath: inline ? scope.paths[0] : undefined,
    });
    return textResult({
        ok: true,
        workspaceRoot: root,
        allowed: record.allowed,
        locked: true,
        added: scope.paths,
        inline: Boolean(inline),
        retryPaths: inline ? scope.paths : [],
    });
});
server.registerTool('horsewhip_suggest_scope', {
    description: 'Preview intent lock: resolve touch globs to files + strict/warn partition (no write).',
    inputSchema: {
        task: z.string(),
        touch: z.array(z.string()).optional(),
        core: z.array(z.string()).optional(),
        edge: z.array(z.string()).optional(),
    },
}, async ({ task, touch, core, edge }) => {
    const root = workspaceOrThrow();
    if (!touch?.length) {
        return textResult({
            workspaceRoot: root,
            task,
            note: 'Provide touch globs; call horsewhip_lock_intent with preview:true for full partition.',
            candidates: [],
        });
    }
    const verdict = validateIntentLock(root, {
        task,
        touch,
        core,
        edge,
        preview: true,
    });
    if (!verdict.ok) {
        return textResult({ workspaceRoot: root, task, error: verdict });
    }
    return textResult({
        workspaceRoot: root,
        task,
        preview: true,
        strict: verdict.partition.strict,
        warn: verdict.partition.warn,
        resolved: verdict.partition.resolved,
        summary: verdict.partition.summary,
    });
});
server.registerTool('horsewhip_record_write', {
    description: 'Record an in-pasture file write in session-audit (after editing allowlisted files). Use when the VS Code extension is offline or Agent writes directly to disk.',
    inputSchema: {
        path: z.string().min(1),
    },
}, async ({ path: filePath }) => {
    const root = workspaceOrThrow();
    const rec = await readAllowlistRecord(root);
    if (!rec?.locked) {
        throw new Error('Boundary is not locked. Call horsewhip_lock_append_only, horsewhip_lock_decouple, horsewhip_lock_lkback, or horsewhip_lock_intent first.');
    }
    const full = rec.lockMode === 'full' || rec.mode === 'append-only';
    const denyback = rec.lockMode === 'denyback';
    if (!full && !denyback && !(rec.allowed?.length ?? 0)) {
        throw new Error('Boundary is not locked. Lock before recording writes.');
    }
    const rel = normalizeRelPaths(root, [filePath])[0];
    if (!rel)
        throw new Error('Invalid path');
    const pathAllowed = (rec.allowed ?? []).some((a) => {
        const p = a.replace(/\\/g, '/').replace(/^\.\/+/, '');
        if (p.endsWith('/'))
            return rel === p.slice(0, -1) || rel.startsWith(p);
        return rel === p;
    });
    let permitted = pathAllowed;
    if (denyback) {
        const denied = rec.denied ?? [];
        const isDenied = denied.some((a) => {
            const p = a.replace(/\\/g, '/').replace(/^\.\/+/, '');
            if (p.endsWith('/'))
                return rel === p.slice(0, -1) || rel.startsWith(p);
            return rel === p;
        });
        permitted = !isDenied;
    }
    else if (full && !permitted) {
        permitted = !(await gitIsTrackedPath(root, rel));
    }
    if (!permitted) {
        throw new Error(JSON.stringify({
            code: denyback ? 'denied_path' : full ? 'full_lock_tracked' : 'outside_pasture',
            file: rel,
            allowed: rec.allowed,
            denied: rec.denied,
            hint: denyback
                ? '该路径在 lkback denied 内，禁止修改；其余文件 OK'
                : full
                    ? rec.mode === 'append-only'
                        ? '新建文件 OK；改老文件需 unlock_file'
                        : '新建文件 OK；改老文件需 expand_boundary'
                    : undefined,
        }));
    }
    const tier = pathTier(rel, rec.tiers);
    const id = await recordSessionWriteMcp(root, rel, tier);
    return textResult({ ok: true, workspaceRoot: root, file: rel, tier, lockMode: rec.lockMode ?? 'pasture', auditEventId: id });
});
server.registerTool('horsewhip_whip_ceremony', {
    description: 'Play whip sound + UI feedback in the Horsewhip extension (phase: lock after boundary set, or expand).',
    inputSchema: {
        phase: z.enum(['lock', 'expand']),
    },
}, async ({ phase }) => {
    const root = workspaceOrThrow();
    await writeMcpSignal(root, { type: 'whip_ceremony', phase, playWhip: true });
    return textResult({ ok: true, workspaceRoot: root, phase, playWhip: true });
});
server.registerTool('horsewhip_auto_commit', {
    description: 'Auto-commit only boundary-allowed changes. Requires explicit /horsewhip-lock-auto session. Never uses --no-verify.',
    inputSchema: {
        message: z.string().min(1),
    },
}, async ({ message }) => {
    const root = workspaceOrThrow();
    const result = await horsewhipAutoCommit(root, message);
    await appendSessionAuditEvent(root, {
        type: 'write',
        reason: `auto_commit ${result.commit}`,
        paths: result.staged,
    });
    return textResult(result);
});
server.registerTool('horsewhip_finish_auto', {
    description: 'task_complete + auto_commit in one call. For /horsewhip-lock-auto only. Pre-commit hook must pass.',
    inputSchema: {
        summary: z.string().optional(),
        message: z.string().min(1),
    },
}, async ({ summary, message }) => {
    const root = workspaceOrThrow();
    await releaseAgentSession(root);
    const commit = await horsewhipAutoCommit(root, message);
    await writeMcpSignal(root, {
        type: 'task_complete',
        playWhip: true,
        summary: summary ?? message,
    });
    await writeBoundarySyncFromAllowlist(root, 'task_complete');
    return textResult({
        ok: true,
        workspaceRoot: root,
        summary: summary ?? null,
        commit: commit.commit,
        staged: commit.staged,
    });
});
server.registerTool('horsewhip_task_complete', {
    description: 'Mark task complete — extension plays closing whip + toast.',
    inputSchema: {
        summary: z.string().optional(),
    },
}, async ({ summary }) => {
    const root = workspaceOrThrow();
    const completionEffects = (async () => {
        await releaseAgentSession(root);
        await Promise.all([
            writeMcpSignal(root, {
                type: 'task_complete',
                playWhip: true,
                summary,
            }),
            writeBoundarySyncFromAllowlist(root, 'task_complete'),
        ]);
        return { ok: true };
    })().catch((error) => ({ ok: false, error }));
    let timeout;
    const deadline = new Promise((resolve) => {
        timeout = setTimeout(() => {
            resolve({ ok: false, error: new Error('task_complete side effects timed out') });
        }, 1_500);
    });
    const outcome = await Promise.race([completionEffects, deadline]);
    if (timeout)
        clearTimeout(timeout);
    if (!outcome.ok) {
        console.error(`[horsewhip-mcp] ${String(outcome.error)}`);
    }
    return textResult({ ok: true, workspaceRoot: root, summary: summary ?? null });
});
async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
}
main().catch((err) => {
    console.error('[horsewhip-mcp]', err);
    process.exit(1);
});
