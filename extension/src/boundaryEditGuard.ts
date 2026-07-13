import * as path from 'path';
import * as vscode from 'vscode';
import {
  appendToBoundaryAllowlist,
  getEffectiveAllowlist,
  getEffectiveBoundaryLocked,
  isBoundaryLocked,
  isGuardActive,
  setBoundaryLocked,
} from './boundaryAllowlist';
import {
  buildEditBlockedPrompt,
  buildWriteBlockedPrompt,
  isDecoupleFullLock,
  isDenybackLock,
  isFullWorkspaceLock,
  normalizeRelPath,
  pathIsUnderAllowlist,
} from './boundaryGuard';
import {
  clearEditBlockedMarker,
  isMcpAgentPanelReadOnly,
  readAllowlistRecord,
  writeBoundarySync,
  writeEditBlockedMarker,
} from './boundaryPersist';
import {
  appendSessionAuditEvent,
  pathTier,
  recordSessionWrite,
} from './sessionAudit';
import {
  buildOverreachAuditChain,
  recordGuardEvent,
} from './guardStats';
import { insertTextIntoChat } from './chatInsert';
import { gitIsTrackedPath, gitRestorePaths } from './gitRunner';
import { isGuardIgnoredPath } from './boundaryGuard';

const DIAG_SOURCE = 'horsewhip';
const WARN_DEBOUNCE_MS = 8000;
const AI_NOTIFY_DEBOUNCE_MS = 12000;

let diagnostics: vscode.DiagnosticCollection | undefined;
let sessionEditBypass = false;
const perFileBypass = new Set<string>();
const retryWriteByPath = new Map<string, number>();
const lastWarnAt = new Map<string, number>();
let lastAiNotifyAt = 0;
const revertingPaths = new Set<string>();
const RETRY_WRITE_WINDOW_MS = 5000;

function retryPathKey(raw: string): string {
  return normalizeRelPath(raw);
}

function consumeRetryWrite(pathRel: string): boolean {
  const key = retryPathKey(pathRel);
  const expiry = retryWriteByPath.get(key);
  if (!expiry) return false;
  if (Date.now() > expiry) {
    retryWriteByPath.delete(key);
    return false;
  }
  retryWriteByPath.delete(key);
  return true;
}

export function allowRetryWriteForPath(pathRel: string, ttlMs = RETRY_WRITE_WINDOW_MS): void {
  const key = retryPathKey(pathRel);
  if (!key) return;
  retryWriteByPath.set(key, Date.now() + Math.max(1000, ttlMs));
}

export async function clearWriteInterceptCache(workspaceRoot?: string): Promise<void> {
  sessionEditBypass = false;
  perFileBypass.clear();
  retryWriteByPath.clear();
  revertingPaths.clear();
  lastWarnAt.clear();
  if (workspaceRoot) {
    await clearEditBlockedMarker(workspaceRoot);
    await refreshEditorsForBoundary(workspaceRoot);
  }
}

async function recordOverreachIntercept(
  workspaceRoot: string,
  rel: string,
  allowed: string[],
  kind: 'write' | 'edit',
  reason: 'no-pasture' | 'outside-pasture' | 'full-lock-tracked' | 'denied-path',
): Promise<void> {
  const rec = await readAllowlistRecord(workspaceRoot);
  const fullLock = isFullWorkspaceLock(rec);
  const denyback = isDenybackLock(rec);
  const auditChain = reason === 'outside-pasture' || reason === 'full-lock-tracked' || reason === 'denied-path'
    ? buildOverreachAuditChain(rel, allowed)
    : undefined;
  const inlinePrompt =
    reason === 'denied-path'
      ? `【horsewhip · lkback】${rel} 在禁止修改列表内。向用户确认：「必须改 ${rel} 吗？」→ 同意后 horsewhip_remove_denied({ path: "${rel}", grantedBy: "user" }) → 立即重写。`
      : reason === 'outside-pasture' || reason === 'full-lock-tracked'
      ? fullLock
        ? `【horsewhip · 解耦架构 · 解锁老文件】${rel} 为已跟踪文件，默认只读。向用户确认：「必须改 ${rel} 吗？」→ 同意后 horsewhip_expand_boundary({ paths: ["${rel}"], grantedBy: "user" }) → 立即重写。否则请新建文件 + import。`
        : `【horsewhip · 内联扩展】${rel} 不在当前 pasture。向用户确认：「${rel} 需扩入，同意吗？」→ 用户同意后调用 horsewhip_expand_boundary({ paths: ["${rel}"], inline: true, grantedBy: "user" }) → 立即重写 ${rel}。`
      : undefined;
  const message = buildWriteBlockedPrompt(rel, allowed, reason);
  await writeEditBlockedMarker(workspaceRoot, {
    file: rel,
    allowed,
    message,
    auditChain,
    inlineExpand: inlinePrompt
      ? { path: rel, suggestedPaths: [rel], prompt: inlinePrompt }
      : undefined,
  });
  await writeBoundarySync(workspaceRoot, {
    source: 'extension',
    action: 'edit_blocked',
    lockMode: rec?.lockMode === 'full' ? 'full' : rec?.lockMode === 'denyback' ? 'denyback' : 'pasture',
    mode: rec?.mode === 'append-only' ? 'append-only' : 'pasture',
    locked: Boolean(rec?.locked),
    allowed,
    blockedPath: rel,
    blockedReason: reason,
  });
  void appendSessionAuditEvent(workspaceRoot, {
    type: 'strict_block',
    file: rel,
    reason:
      reason === 'full-lock-tracked'
        ? '解耦架构：已跟踪文件默认只读'
        : reason === 'denied-path'
          ? 'lkback 反向锁：禁止修改'
          : reason === 'outside-pasture'
          ? '不在核心/边缘范围'
          : '尚未圈定',
  });
  void recordGuardEvent(workspaceRoot, {
    kind,
    files: [rel],
    source: reason === 'outside-pasture' ? 'outside_pasture' : reason,
    pasture: [...allowed],
    auditChain,
    dedupeKey: `${kind}:${reason}:${rel}`,
  });
}

function editGuardConfig(): {
  mode: 'off' | 'warn' | 'lock';
  offerToChat: boolean;
  revertOnWrite: boolean;
  notifyAiOnWrite: boolean;
} {
  const cfg = vscode.workspace.getConfiguration('horsewhip.guard');
  const raw = cfg.get<string>('blockEdit', 'lock');
  const mode = raw === 'off' || raw === 'warn' ? raw : 'lock';
  return {
    mode,
    offerToChat: cfg.get<boolean>('offerEditBlockToChat', true),
    revertOnWrite: cfg.get<boolean>('revertOnWrite', true),
    notifyAiOnWrite: cfg.get<boolean>('notifyAiOnWrite', true),
  };
}

function relPathFromUri(uri: vscode.Uri, workspaceRoot: string): string | undefined {
  if (uri.scheme !== 'file') return undefined;
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  if (!folder || folder.uri.fsPath !== workspaceRoot) return undefined;
  return normalizeRelPath(path.relative(workspaceRoot, uri.fsPath));
}

function relPathForDoc(doc: vscode.TextDocument, workspaceRoot: string): string | undefined {
  const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
  if (!folder || folder.uri.fsPath !== workspaceRoot) return undefined;
  if (doc.uri.scheme !== 'file') return undefined;
  return normalizeRelPath(path.relative(workspaceRoot, doc.uri.fsPath));
}

export function isEditBypassed(rel: string): boolean {
  if (sessionEditBypass) return true;
  return perFileBypass.has(rel);
}

export async function shouldBlockEdit(
  workspaceRoot: string,
  rel: string,
): Promise<{ block: boolean; allowed: string[]; reason?: 'no-pasture' | 'outside-pasture' | 'full-lock-tracked' | 'denied-path' }> {
  const { mode } = editGuardConfig();
  if (mode === 'off' || !isGuardActive()) return { block: false, allowed: [] };

  const rec = await readAllowlistRecord(workspaceRoot);
  const locked = await getEffectiveBoundaryLocked(workspaceRoot);

  if (!locked) {
    return { block: false, allowed: [] };
  }

  if (isEditBypassed(rel)) return { block: false, allowed: [] };

  if (isDenybackLock(rec)) {
    const denied = rec?.denied ?? [];
    if (!denied.length) return { block: false, allowed: [] };
    const under = pathIsUnderAllowlist(rel, denied);
    if (under && consumeRetryWrite(rel)) return { block: false, allowed: denied };
    return { block: under, allowed: denied, reason: under ? 'denied-path' : undefined };
  }

  const allowed = await getEffectiveAllowlist(workspaceRoot);

  if (isFullWorkspaceLock(rec)) {
    if (pathIsUnderAllowlist(rel, allowed)) return { block: false, allowed };
    const tracked = await gitIsTrackedPath(workspaceRoot, rel);
    if (!tracked) return { block: false, allowed };
    if (consumeRetryWrite(rel)) return { block: false, allowed };
    return { block: true, allowed, reason: 'full-lock-tracked' };
  }

  if (!allowed.length) {
    return { block: false, allowed: [] };
  }

  const under = pathIsUnderAllowlist(rel, allowed);
  if (!under && consumeRetryWrite(rel)) return { block: false, allowed };
  return { block: !under, allowed, reason: under ? undefined : 'outside-pasture' };
}

type EditorOptsWithReadonly = vscode.TextEditorOptions & { readOnly?: boolean };

function applyReadonlyToEditor(editor: vscode.TextEditor, readonly: boolean): void {
  const opts = editor.options as EditorOptsWithReadonly;
  if (opts.readOnly === readonly) return;
  editor.options = { ...opts, readOnly: readonly } as vscode.TextEditorOptions;
}

export async function refreshEditorsForBoundary(workspaceRoot: string): Promise<void> {
  const { mode } = editGuardConfig();
  for (const editor of vscode.window.visibleTextEditors) {
    const rel = relPathForDoc(editor.document, workspaceRoot);
    if (!rel) {
      applyReadonlyToEditor(editor, false);
      continue;
    }
    if (mode === 'off') {
      applyReadonlyToEditor(editor, false);
      diagnostics?.delete(editor.document.uri);
      continue;
    }
    const { block, reason } = await shouldBlockEdit(workspaceRoot, rel);
    const readonly = mode === 'lock' && block;
    applyReadonlyToEditor(editor, readonly);
    if (block) {
      setEditDiagnostic(editor.document.uri, rel, reason === 'no-pasture');
    } else {
      diagnostics?.delete(editor.document.uri);
    }
  }
}

function setEditDiagnostic(uri: vscode.Uri, rel: string, noPasture = false): void {
  if (!diagnostics) return;
  const msg = noPasture
    ? `尚未挥鞭圈定跑马范围，禁止修改任何文件。路径：${rel}`
    : `未在挥鞭圈定范围内，禁止修改。路径：${rel}`; // overridden in notify
  diagnostics.set(uri, [
    new vscode.Diagnostic(
      new vscode.Range(0, 0, 0, 0),
      msg,
      vscode.DiagnosticSeverity.Error,
    ),
  ]);
}

async function notifyEditBlocked(
  workspaceRoot: string,
  rel: string,
  allowed: string[],
): Promise<void> {
  const now = Date.now();
  const last = lastWarnAt.get(rel) ?? 0;
  if (now - last < WARN_DEBOUNCE_MS) return;
  lastWarnAt.set(rel, now);

  const message = buildEditBlockedPrompt(rel, allowed);
  await recordOverreachIntercept(
    workspaceRoot,
    rel,
    allowed,
    'edit',
    !allowed.length ? 'no-pasture' : 'outside-pasture',
  );
  const rec = await readAllowlistRecord(workspaceRoot);
  if (isMcpAgentPanelReadOnly(rec)) return;

  const noPasture = !allowed.length;
  const pick = await vscode.window.showWarningMessage(
    noPasture
      ? `horsewhip：尚未挥鞭圈定，禁止修改任何文件（${rel}）。`
      : `horsewhip：${rel} 不在圈定范围内，禁止修改（仅圈定路径可改）。`,
    { modal: false },
    '在泳道扩大边界',
    '本次允许此文件',
    '本会话跳过编辑锁',
    '插入说明到 Chat',
  );

  if (pick === '在泳道扩大边界') {
    void vscode.commands.executeCommand('horsewhip.showTimeline');
    return;
  }
  if (pick === '本次允许此文件') {
    perFileBypass.add(rel);
    await appendToBoundaryAllowlist([rel]);
    await refreshEditorsForBoundary(workspaceRoot);
    vscode.window.showInformationMessage(`horsewhip：已临时允许编辑 ${rel}`);
    return;
  }
  if (pick === '本会话跳过编辑锁') {
    sessionEditBypass = true;
    await refreshEditorsForBoundary(workspaceRoot);
    vscode.window.showWarningMessage(
      'horsewhip：已跳过编辑锁（本会话）。commit 守门仍生效。',
    );
    return;
  }
  if (pick === '插入说明到 Chat') {
    const { offerToChat } = editGuardConfig();
    if (offerToChat) await insertTextIntoChat(message);
  }
}

async function onActiveEditorChanged(workspaceRoot: string): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return;
  const rel = relPathForDoc(editor.document, workspaceRoot);
  if (!rel) return;

  await refreshEditorsForBoundary(workspaceRoot);

  const { block, allowed, reason } = await shouldBlockEdit(workspaceRoot, rel);
  if (!block) return;

  const { mode } = editGuardConfig();
  if (mode === 'warn') {
    await notifyEditBlocked(workspaceRoot, rel, allowed);
  } else if (mode === 'lock') {
    const last = lastWarnAt.get(rel) ?? 0;
    if (Date.now() - last >= WARN_DEBOUNCE_MS) {
      lastWarnAt.set(rel, Date.now());
      await recordOverreachIntercept(
        workspaceRoot,
        rel,
        allowed,
        'edit',
        reason === 'no-pasture' ? 'no-pasture' : 'outside-pasture',
      );
      const rec = await readAllowlistRecord(workspaceRoot);
      if (isMcpAgentPanelReadOnly(rec)) return;
      const noPasture = reason === 'no-pasture';
      void vscode.window
        .showWarningMessage(
          noPasture
            ? `horsewhip：尚未挥鞭圈定，${rel} 已设为只读。`
            : `horsewhip：${rel} 不在圈定范围内，已设为只读。`,
          '扩大边界',
          '允许本文件',
        )
        .then((pick) => {
          if (pick === '扩大边界') void vscode.commands.executeCommand('horsewhip.showTimeline');
          if (pick === '允许本文件') {
            perFileBypass.add(rel);
            void appendToBoundaryAllowlist([rel]).then(() =>
              refreshEditorsForBoundary(workspaceRoot),
            );
          }
        });
    }
  }
}

/**
 * 写盘守门：Agent/终端直写文件时立即还原（不等到 commit/save）。
 */
export async function enforceWriteGuard(
  uri: vscode.Uri,
  workspaceRoot: string,
): Promise<boolean> {
  const { mode, revertOnWrite, notifyAiOnWrite, offerToChat } = editGuardConfig();
  if (mode === 'off') return false;

  const rel = relPathFromUri(uri, workspaceRoot);
  if (!rel || isGuardIgnoredPath(rel)) return false;

  const { block, allowed, reason } = await shouldBlockEdit(workspaceRoot, rel);
  if (!block || !reason) return false;

  if (revertOnWrite && !revertingPaths.has(rel)) {
    revertingPaths.add(rel);
    try {
      await gitRestorePaths(workspaceRoot, [rel]);
    } catch {
      /* ignore */
    } finally {
      setTimeout(() => revertingPaths.delete(rel), 400);
    }
  }

  await refreshEditorsForBoundary(workspaceRoot);

  const prompt = buildWriteBlockedPrompt(rel, allowed, reason);
  await recordOverreachIntercept(workspaceRoot, rel, allowed, 'write', reason);

  const now = Date.now();
  if (notifyAiOnWrite && offerToChat && now - lastAiNotifyAt >= AI_NOTIFY_DEBOUNCE_MS) {
    lastAiNotifyAt = now;
    void insertTextIntoChat(prompt);
  }

  const last = lastWarnAt.get(rel) ?? 0;
  if (now - last >= WARN_DEBOUNCE_MS) {
    lastWarnAt.set(rel, now);
    const noPasture = reason === 'no-pasture';
    void vscode.window.showErrorMessage(
      reason === 'denied-path'
        ? `horsewhip：${rel} 在 lkback 禁止列表内，已自动还原。`
        : noPasture
          ? `horsewhip：未圈定，已还原 ${rel}。请让用户先在泳道挥鞭圈定。`
          : `horsewhip：${rel} 在圈外，已自动还原。请让用户扩大圈定或授权。`,
      '打开泳道',
    ).then((pick) => {
      if (pick === '打开泳道') void vscode.commands.executeCommand('horsewhip.showTimeline');
    });
  }

  return true;
}

function registerWorkspaceWriteWatchers(context: vscode.ExtensionContext): void {
  const recordPastureWrite = (uri: vscode.Uri, root: string) => {
    void (async () => {
      const rel = relPathFromUri(uri, root);
      if (!rel || isGuardIgnoredPath(rel)) return;
      const rec = await readAllowlistRecord(root);
      if (!rec?.locked) return;
      const { block } = await shouldBlockEdit(root, rel);
      if (block) return;
      const tier = pathTier(rel, rec.tiers);
      await recordSessionWrite(root, rel, tier);
    })();
  };

  const attach = (folder: vscode.WorkspaceFolder) => {
    const root = folder.uri.fsPath;
    const pattern = new vscode.RelativePattern(folder, '**/*');
    const watcher = vscode.workspace.createFileSystemWatcher(pattern, false, false, false);
    const onFs = (uri: vscode.Uri) => {
      void enforceWriteGuard(uri, root);
      recordPastureWrite(uri, root);
    };
    watcher.onDidChange(onFs);
    watcher.onDidCreate(onFs);
    context.subscriptions.push(watcher);
  };

  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    attach(folder);
  }

  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders((e) => {
      e.added.forEach(attach);
    }),
  );
}

/** Call when webview arms or clears boundary lock. */
export async function onBoundaryLockChanged(
  workspaceRoot: string,
  locked: boolean,
  files: string[],
): Promise<void> {
  if (!locked || !files.length) {
    await clearWriteInterceptCache(workspaceRoot);
  }
  if (workspaceRoot) await refreshEditorsForBoundary(workspaceRoot);
}

export function registerBoundaryEditGuard(context: vscode.ExtensionContext): void {
  diagnostics = vscode.languages.createDiagnosticCollection(DIAG_SOURCE);
  context.subscriptions.push(diagnostics);

  const scheduleRefresh = (root: string | undefined) => {
    if (!root) return;
    void refreshEditorsForBoundary(root);
  };

  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      const root = vscode.workspace.getWorkspaceFolder(editor?.document.uri ?? vscode.Uri.file(''))
        ?.uri.fsPath;
      if (!root) return;
      void onActiveEditorChanged(root);
    }),

    vscode.workspace.onDidOpenTextDocument((doc) => {
      const root = vscode.workspace.getWorkspaceFolder(doc.uri)?.uri.fsPath;
      scheduleRefresh(root);
    }),

    vscode.workspace.onDidCloseTextDocument(() => {
      const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      scheduleRefresh(root);
    }),

    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('horsewhip.guard.blockEdit')) {
        const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        scheduleRefresh(root);
      }
    }),

    vscode.commands.registerCommand('horsewhip.skipEditLockSession', () => {
      sessionEditBypass = true;
      const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (root) void refreshEditorsForBoundary(root);
      vscode.window.showWarningMessage('horsewhip：本会话已跳过编辑锁。commit 仍受守门约束。');
    }),

    vscode.commands.registerCommand('horsewhip.clearEditLockBypass', () => {
      sessionEditBypass = false;
      perFileBypass.clear();
      const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (root) void refreshEditorsForBoundary(root);
      vscode.window.showInformationMessage('horsewhip：已恢复编辑锁。');
    }),
  );

  const folder = vscode.workspace.workspaceFolders?.[0];
  if (folder && editGuardConfig().mode !== 'off') {
    void refreshEditorsForBoundary(folder.uri.fsPath);
  }

  registerWorkspaceWriteWatchers(context);

  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument((doc) => {
      const root = vscode.workspace.getWorkspaceFolder(doc.uri)?.uri.fsPath;
      if (root) void enforceWriteGuard(doc.uri, root);
      if (!root || doc.uri.scheme !== 'file') return;
      void (async () => {
        const rel = relPathForDoc(doc, root);
        if (!rel || isGuardIgnoredPath(rel)) return;
        const { block } = await shouldBlockEdit(root, rel);
        if (block) return;
        const rec = await readAllowlistRecord(root);
        if (!rec?.locked) return;
        const tier = pathTier(rel, rec.tiers);
        await recordSessionWrite(root, rel, tier);
      })();
    }),

    vscode.workspace.onDidChangeTextDocument((e) => {
      const root = vscode.workspace.getWorkspaceFolder(e.document.uri)?.uri.fsPath;
      if (!root || e.document.uri.scheme !== 'file') return;
      if (e.contentChanges.length === 0) return;
      void enforceWriteGuard(e.document.uri, root);
    }),
  );
}
