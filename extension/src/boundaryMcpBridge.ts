import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { applyBoundaryFromExternalSource, syncBoundaryMemoryFromDisk } from './boundaryHostSync';
import {
  clearBoundaryAllowlist,
  getBoundaryAllowlist,
  getEffectiveBoundaryLocked,
  reloadBoundaryFromDisk,
} from './boundaryAllowlist';
import {
  flushPendingBoundaryWebview,
  postBoundaryToWebview,
  readMcpBoundaryViewState,
  syncMcpBoundaryFromDiskToWebview,
  watchHorsewhipMetaWithNodeFs,
} from './boundaryWebviewSync';
import { playWhipSoundFromHost } from './whipSoundHost';
import { recordGuardExpand } from './guardStats';
import {
  allowlistFilePath,
  boundarySyncFilePath,
  clearEditBlockedMarker,
  clearMcpSignal,
  isMcpDiskLock,
  mcpSignalFilePath,
  readBoundarySync,
  readAllowlistRecord,
  readEditBlockedMarker,
  readMcpSignal,
  releaseMcpAgentSession,
  type McpSignalRecord,
} from './boundaryPersist';
import { assertMcpTrustForBridge } from './mcpTrustGate';
import { allowRetryWriteForPath, clearWriteInterceptCache, onBoundaryLockChanged } from './boundaryEditGuard';
import { notifySessionAuditExternalChange } from './sessionAudit';

function gitWorkspaceRoots(): string[] {
  return (vscode.workspace.workspaceFolders ?? [])
    .map((f) => f.uri.fsPath)
    .filter((root) => fs.existsSync(path.join(root, '.git', 'HEAD')));
}

function debounceKey(root: string, kind: string): string {
  return `${root}:${kind}`;
}

const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();

function scheduleDebounced(key: string, fn: () => void, ms = 120): void {
  const prev = debounceTimers.get(key);
  if (prev) clearTimeout(prev);
  debounceTimers.set(
    key,
    setTimeout(() => {
      debounceTimers.delete(key);
      fn();
    }, ms),
  );
}

function sortedPaths(paths: string[]): string[] {
  return [...new Set(paths.filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

function ceremonyToast(signal: McpSignalRecord): string | undefined {
  if (signal.type === 'task_complete') {
    return signal.summary
      ? `horsewhip：任务收束 — ${signal.summary}（泳道已恢复可操作）`
      : 'horsewhip：本任务已在边界内收束（泳道已恢复可操作）';
  }
  if (signal.type === 'whip_ceremony') {
    return signal.phase === 'expand' ? 'horsewhip：边界已扩大' : 'horsewhip：边界已圈定';
  }
  if (signal.type === 'lock') return 'horsewhip：MCP 已锁定跑马范围';
  if (signal.type === 'unlock') return 'horsewhip：MCP 已解除圈定';
  if (signal.type === 'expand') return 'horsewhip：MCP 已扩大跑马范围';
  if (signal.type === 'inline_expand') {
    return signal.inlinePath
      ? `horsewhip：已内联扩展 ${signal.inlinePath}，可立即重写`
      : 'horsewhip：内联扩展完成';
  }
  return undefined;
}

async function recordExpandIfPathsGrew(
  workspaceRoot: string,
  previousAllowed: string[],
  nextAllowed: string[],
  source = 'mcp',
): Promise<void> {
  const prev = sortedPaths(previousAllowed);
  const next = sortedPaths(nextAllowed);
  const prevSet = new Set(prev);
  const added = next.filter((p) => !prevSet.has(p));
  if (!added.length) return;
  await recordGuardExpand(workspaceRoot, {
    addedPaths: added,
    allowedBefore: prev,
    allowedAfter: next,
    source,
  });
}

const lastAllowedByRoot = new Map<string, string[]>();

async function syncAllowlistSnapshot(workspaceRoot: string): Promise<string[]> {
  const rec = await readAllowlistRecord(workspaceRoot);
  const now = sortedPaths(rec?.allowed ?? []);
  if (!rec?.locked) {
    lastAllowedByRoot.set(workspaceRoot, []);
    return now;
  }
  return now;
}

async function handleAllowlistChange(
  context: vscode.ExtensionContext,
  workspaceRoot: string,
): Promise<void> {
  await reloadBoundaryFromDisk(workspaceRoot);
  const rec = await readAllowlistRecord(workspaceRoot);
  const sync = await readBoundarySync(workspaceRoot);
  const blocked = await readEditBlockedMarker(workspaceRoot);
  const syncAt = Date.parse(sync?.at || '');
  const allowlistAt = Date.parse(rec?.updatedAt || '');
  const blockedAt = Date.parse(blocked?.at || '');
  if (
    (Number.isFinite(syncAt) && Number.isFinite(blockedAt) && syncAt >= blockedAt) ||
    (Number.isFinite(allowlistAt) && Number.isFinite(blockedAt) && allowlistAt >= blockedAt)
  ) {
    await clearEditBlockedMarker(workspaceRoot);
    await clearWriteInterceptCache(workspaceRoot);
  }
  if (isMcpDiskLock(rec)) {
    const trusted = await assertMcpTrustForBridge(context, workspaceRoot, 'allowlist');
    if (!trusted) return;
  }

  const prevAllowed = lastAllowedByRoot.get(workspaceRoot) ?? [];
  const nowAllowed = sortedPaths(rec?.allowed ?? []);

  if (isMcpDiskLock(rec) && prevAllowed.length > 0 && nowAllowed.length > prevAllowed.length) {
    await recordExpandIfPathsGrew(workspaceRoot, prevAllowed, nowAllowed);
  }

  if (rec?.locked) {
    lastAllowedByRoot.set(workspaceRoot, nowAllowed);
  } else {
    lastAllowedByRoot.set(workspaceRoot, []);
  }

  await syncBoundaryMemoryFromDisk(workspaceRoot);
  await syncMcpBoundaryFromDiskToWebview(workspaceRoot);
}

async function recordExpandFromSignal(
  workspaceRoot: string,
  signal: McpSignalRecord,
): Promise<void> {
  if (signal.type !== 'expand') return;

  const beforeDisk = sortedPaths(signal.previousAllowed ?? []);
  let added = sortedPaths(signal.addedPaths ?? []);
  if (!added.length && beforeDisk.length) {
    const rec = await readAllowlistRecord(workspaceRoot);
    const afterDisk = sortedPaths(rec?.allowed ?? []);
    const beforeSet = new Set(beforeDisk);
    added = afterDisk.filter((p) => !beforeSet.has(p));
  }
  if (!added.length) return;

  const rec = await readAllowlistRecord(workspaceRoot);
  const afterDisk = sortedPaths(rec?.allowed ?? []);
  await recordGuardExpand(workspaceRoot, {
    addedPaths: added,
    allowedBefore: beforeDisk.length ? beforeDisk : sortedPaths(lastAllowedByRoot.get(workspaceRoot) ?? []),
    allowedAfter: afterDisk.length ? afterDisk : [...beforeDisk, ...added].sort((a, b) => a.localeCompare(b)),
    source: 'mcp',
  });
}

async function handleMcpSignal(
  context: vscode.ExtensionContext,
  workspaceRoot: string,
): Promise<void> {
  const signal = await readMcpSignal(workspaceRoot);
  if (!signal) return;

  // Failsafe: never keep stale local write-intercept state after MCP boundary transition,
  // even if trust gate later rejects applying full bridge state.
  if (
    signal.type === 'unlock'
    || signal.type === 'lock'
    || signal.type === 'expand'
    || signal.type === 'inline_expand'
  ) {
    await clearEditBlockedMarker(workspaceRoot);
    await clearWriteInterceptCache(workspaceRoot);
  }

  const trusted = await assertMcpTrustForBridge(context, workspaceRoot, 'signal');
  if (!trusted) {
    await clearMcpSignal(workspaceRoot);
    return;
  }

  const playWhip = signal.playWhip !== false;
  const toast = ceremonyToast(signal);

  if (signal.type === 'whip_ceremony' && signal.phase === 'expand') {
    if (playWhip) playWhipSoundFromHost(context.extensionUri);
    await applyBoundaryFromExternalSource(context, workspaceRoot, {
      playWhip: false,
      toast,
      syncWebview: true,
    });
    const { files } = await readMcpBoundaryViewState(workspaceRoot);
    lastAllowedByRoot.set(workspaceRoot, files);
    if (toast) vscode.window.showInformationMessage(toast);
    await clearMcpSignal(workspaceRoot);
    return;
  }

  if (signal.type === 'whip_ceremony' || signal.type === 'task_complete') {
    if (signal.type === 'task_complete') {
      await releaseMcpAgentSession(workspaceRoot);
    }
    await reloadBoundaryFromDisk(workspaceRoot);
    const files = getBoundaryAllowlist();
    const locked = await getEffectiveBoundaryLocked(workspaceRoot);
    if (playWhip) {
      playWhipSoundFromHost(context.extensionUri);
    }
    const taskDone = signal.type === 'task_complete';
    await postBoundaryToWebview(workspaceRoot, {
      files,
      locked,
      playWhip: false,
      toast,
      ceremony: taskDone ? 'task_complete' : undefined,
      ceremonyOnly: !taskDone,
      panelReadOnly: !taskDone,
      releaseAgentReadonly: taskDone,
    });
    if (toast) vscode.window.showInformationMessage(toast);
    await clearMcpSignal(workspaceRoot);
    return;
  }

  if (signal.type === 'unlock') {
    await clearBoundaryAllowlist();
    await syncBoundaryMemoryFromDisk(workspaceRoot);
    await onBoundaryLockChanged(workspaceRoot, false, []);
    await applyBoundaryFromExternalSource(context, workspaceRoot, {
      playWhip: false,
      toast,
      syncWebview: true,
    });
    lastAllowedByRoot.set(workspaceRoot, []);
    if (toast) vscode.window.showInformationMessage(toast);
    await clearMcpSignal(workspaceRoot);
    return;
  }

  if (signal.type === 'expand' || signal.type === 'inline_expand') {
    await recordExpandFromSignal(workspaceRoot, signal);
  } else if (signal.type === 'lock') {
    await reloadBoundaryFromDisk(workspaceRoot);
    const rec = await readAllowlistRecord(workspaceRoot);
    lastAllowedByRoot.set(workspaceRoot, sortedPaths(rec?.allowed ?? []));
  }

  await applyBoundaryFromExternalSource(context, workspaceRoot, {
    playWhip,
    toast,
    syncWebview: true,
  });

  if (signal.type === 'lock') {
    playWhipSoundFromHost(context.extensionUri);
  }

  const snapshot = await syncAllowlistSnapshot(workspaceRoot);
  if (signal.type !== 'lock') {
    lastAllowedByRoot.set(workspaceRoot, snapshot);
  }

  await clearMcpSignal(workspaceRoot);
}

async function handleBoundarySync(
  context: vscode.ExtensionContext,
  workspaceRoot: string,
): Promise<void> {
  const sync = await readBoundarySync(workspaceRoot);
  if (!sync || sync.source !== 'mcp') return;

  const blocked = await readEditBlockedMarker(workspaceRoot);
  const syncAt = Date.parse(sync.at || '');
  const blockedAt = Date.parse(blocked?.at || '');
  const staleBlocked = Number.isFinite(syncAt) && Number.isFinite(blockedAt) && syncAt >= blockedAt;
  if (sync.clearEditBlocked || staleBlocked) {
    await clearEditBlockedMarker(workspaceRoot);
    await clearWriteInterceptCache(workspaceRoot);
  }

  if (sync.retryWrite) {
    const targets = sync.blockedPath
      ? [sync.blockedPath]
      : sync.allowed.length
        ? sync.allowed
        : [];
    for (const p of targets) {
      allowRetryWriteForPath(p);
    }
  }

  const trusted = await assertMcpTrustForBridge(context, workspaceRoot, 'allowlist');
  if (!trusted) return;

  await onBoundaryLockChanged(workspaceRoot, sync.locked, sync.allowed);
  await applyBoundaryFromExternalSource(context, workspaceRoot, {
    playWhip: false,
    syncWebview: true,
  });

  const rec = await readAllowlistRecord(workspaceRoot);
  lastAllowedByRoot.set(workspaceRoot, sortedPaths(rec?.allowed ?? []));
}

function watchHorsewhipMeta(
  context: vscode.ExtensionContext,
  workspaceRoot: string,
): void {
  const allowlistPattern = new vscode.RelativePattern(
    vscode.Uri.file(workspaceRoot),
    '.git/horsewhip/allowlist.json',
  );
  const signalPattern = new vscode.RelativePattern(
    vscode.Uri.file(workspaceRoot),
    '.git/horsewhip/mcp-signal.json',
  );
  const syncPattern = new vscode.RelativePattern(
    vscode.Uri.file(workspaceRoot),
    '.git/horsewhip/sync.json',
  );
  const sessionAuditPattern = new vscode.RelativePattern(
    vscode.Uri.file(workspaceRoot),
    '.git/horsewhip/session-audit.json',
  );

  const allowlistWatcher = vscode.workspace.createFileSystemWatcher(allowlistPattern);
  allowlistWatcher.onDidChange(() => {
    scheduleDebounced(debounceKey(workspaceRoot, 'allowlist'), () => {
      void handleAllowlistChange(context, workspaceRoot);
    });
  });
  allowlistWatcher.onDidCreate(() => {
    scheduleDebounced(debounceKey(workspaceRoot, 'allowlist'), () => {
      void handleAllowlistChange(context, workspaceRoot);
    });
  });

  const signalWatcher = vscode.workspace.createFileSystemWatcher(signalPattern);
  const onSignal = () => {
    scheduleDebounced(debounceKey(workspaceRoot, 'signal'), () => {
      void handleMcpSignal(context, workspaceRoot);
    });
  };
  signalWatcher.onDidChange(onSignal);
  signalWatcher.onDidCreate(onSignal);

  const syncWatcher = vscode.workspace.createFileSystemWatcher(syncPattern);
  const onSync = () => {
    scheduleDebounced(debounceKey(workspaceRoot, 'sync'), () => {
      void handleBoundarySync(context, workspaceRoot);
    });
  };
  syncWatcher.onDidChange(onSync);
  syncWatcher.onDidCreate(onSync);

  const onSessionAudit = () => {
    scheduleDebounced(debounceKey(workspaceRoot, 'session-audit'), () => {
      notifySessionAuditExternalChange(workspaceRoot);
    });
  };
  const sessionAuditWatcher = vscode.workspace.createFileSystemWatcher(sessionAuditPattern);
  sessionAuditWatcher.onDidChange(onSessionAudit);
  sessionAuditWatcher.onDidCreate(onSessionAudit);

  context.subscriptions.push(allowlistWatcher, signalWatcher, syncWatcher, sessionAuditWatcher);

  const disposeNodeWatch = watchHorsewhipMetaWithNodeFs(
    workspaceRoot,
    () => {
      scheduleDebounced(debounceKey(workspaceRoot, 'allowlist-fs'), () => {
        void handleAllowlistChange(context, workspaceRoot);
      });
    },
    () => {
      scheduleDebounced(debounceKey(workspaceRoot, 'signal-fs'), () => {
        void handleMcpSignal(context, workspaceRoot);
      });
    },
    () => {
      scheduleDebounced(debounceKey(workspaceRoot, 'sync-fs'), () => {
        void handleBoundarySync(context, workspaceRoot);
      });
    },
    () => {
      scheduleDebounced(debounceKey(workspaceRoot, 'session-audit-fs'), () => {
        notifySessionAuditExternalChange(workspaceRoot);
      });
    },
  );
  context.subscriptions.push({ dispose: disposeNodeWatch });
}

async function bootstrapMcpBridgeState(
  context: vscode.ExtensionContext,
  workspaceRoot: string,
): Promise<void> {
  lastAllowedByRoot.set(workspaceRoot, await syncAllowlistSnapshot(workspaceRoot));
  await handleAllowlistChange(context, workspaceRoot);
  await handleBoundarySync(context, workspaceRoot);
  await handleMcpSignal(context, workspaceRoot);
  flushPendingBoundaryWebview(workspaceRoot);
  const rec = await readAllowlistRecord(workspaceRoot);
  lastAllowlistFp.set(workspaceRoot, allowlistFingerprint(rec));
}

const watchedRoots = new Set<string>();
const pollStarted = new Set<string>();
const lastAllowlistFp = new Map<string, string>();

function allowlistFingerprint(rec: Awaited<ReturnType<typeof readAllowlistRecord>>): string {
  if (!rec) return '';
  return [
    rec.updatedAt,
    rec.locked ? 1 : 0,
    rec.lockMode ?? '',
    rec.mode ?? '',
    rec.task ?? '',
    (rec.allowed ?? []).join('\0'),
    rec.lockSource ?? '',
  ].join('|');
}

function startAllowlistPoll(context: vscode.ExtensionContext, workspaceRoot: string): void {
  if (pollStarted.has(workspaceRoot)) return;
  pollStarted.add(workspaceRoot);

  const timer = setInterval(() => {
    void (async () => {
      const rec = await readAllowlistRecord(workspaceRoot);
      if (!isMcpDiskLock(rec)) return;
      const fp = allowlistFingerprint(rec);
      if (fp === lastAllowlistFp.get(workspaceRoot)) return;
      lastAllowlistFp.set(workspaceRoot, fp);
      await handleAllowlistChange(context, workspaceRoot);
      await handleBoundarySync(context, workspaceRoot);
      const signal = await readMcpSignal(workspaceRoot);
      if (signal) await handleMcpSignal(context, workspaceRoot);
    })();
  }, 2000);

  context.subscriptions.push({ dispose: () => clearInterval(timer) });
}

/** Watch `.git/horsewhip/` for MCP-driven allowlist + ceremony signals. */
export function registerBoundaryMcpBridge(context: vscode.ExtensionContext): void {
  const attach = (root: string) => {
    if (watchedRoots.has(root)) return;
    watchedRoots.add(root);
    void allowlistFilePath(root);
    void mcpSignalFilePath(root);
    void boundarySyncFilePath(root);
    watchHorsewhipMeta(context, root);
    startAllowlistPoll(context, root);
    void bootstrapMcpBridgeState(context, root);
  };

  for (const root of gitWorkspaceRoots()) {
    attach(root);
  }

  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      for (const root of gitWorkspaceRoots()) {
        attach(root);
      }
    }),
  );
}
