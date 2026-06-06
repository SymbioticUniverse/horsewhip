import * as fs from 'fs';
import * as vscode from 'vscode';
import { reloadBoundaryFromDisk, setBoundaryAllowlistWorkspaceRoot } from './boundaryAllowlist';
import { isMcpAgentPanelReadOnly, isMcpDiskLock, readAllowlistRecord } from './boundaryPersist';
import { HorsewhipPanel } from './horsewhipPanel';

export type BoundaryWebviewPayload = {
  files: string[];
  locked: boolean;
  playWhip?: boolean;
  toast?: string;
  ceremony?: 'task_complete';
  ceremonyOnly?: boolean;
  panelReadOnly?: boolean;
  releaseAgentReadonly?: boolean;
};

const pendingByRoot = new Map<string, BoundaryWebviewPayload>();

export async function readMcpBoundaryViewState(
  workspaceRoot: string,
): Promise<{ files: string[]; locked: boolean; viaMcp: boolean; panelReadOnly: boolean }> {
  setBoundaryAllowlistWorkspaceRoot(workspaceRoot);
  await reloadBoundaryFromDisk(workspaceRoot);
  const rec = await readAllowlistRecord(workspaceRoot);
  const files =
    rec?.lockMode === 'denyback'
      ? [...new Set((rec?.denied ?? []).filter(Boolean))].sort((a, b) => a.localeCompare(b))
      : [...new Set((rec?.allowed ?? []).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const locked =
    Boolean(rec?.locked) &&
    (rec?.lockMode === 'full' || rec?.lockMode === 'denyback' || files.length > 0);
  const viaMcp = isMcpDiskLock(rec);
  const panelReadOnly = viaMcp && locked && isMcpAgentPanelReadOnly(rec);
  return { files, locked, viaMcp, panelReadOnly };
}

async function ensureHorsewhipPanelForMcpSync(workspaceRoot: string): Promise<void> {
  if (HorsewhipPanel.get()) return;
  const cfg = vscode.workspace.getConfiguration('horsewhip.agent');
  if (!cfg.get<boolean>('focusPanelOnMcpLock', true)) return;
  const folders = vscode.workspace.workspaceFolders ?? [];
  const inWorkspace = folders.some(
    (f) => f.uri.fsPath === workspaceRoot || workspaceRoot.startsWith(f.uri.fsPath),
  );
  if (!inWorkspace) return;
  await vscode.commands.executeCommand('horsewhip.open');
}

/** Push boundary state to the timeline webview, or queue until the panel opens. */
export async function postBoundaryToWebview(
  workspaceRoot: string,
  payload: BoundaryWebviewPayload,
): Promise<void> {
  if (payload.locked && payload.files.length) {
    await ensureHorsewhipPanelForMcpSync(workspaceRoot);
  }

  const panel = HorsewhipPanel.get();
  if (panel) {
    panel.timeline.postBoundarySync(payload);
    pendingByRoot.delete(workspaceRoot);
    return;
  }
  pendingByRoot.set(workspaceRoot, payload);
}

/** Apply queued boundary sync after Horsewhip panel / webview is ready. */
export function flushPendingBoundaryWebview(workspaceRoot: string): void {
  const pending = pendingByRoot.get(workspaceRoot);
  if (!pending) return;
  const panel = HorsewhipPanel.get();
  if (!panel) return;
  panel.timeline.postBoundarySync(pending);
  pendingByRoot.delete(workspaceRoot);
}

/** Reload MCP lock from disk and sync UI (used on panel open / webview ready). */
export async function syncMcpBoundaryFromDiskToWebview(
  workspaceRoot: string,
  options: Partial<BoundaryWebviewPayload> = {},
): Promise<void> {
  const { files, locked, viaMcp, panelReadOnly } = await readMcpBoundaryViewState(workspaceRoot);

  if (!viaMcp && !locked) {
    await postBoundaryToWebview(workspaceRoot, {
      files: [],
      locked: false,
      playWhip: false,
      ...options,
    });
    return;
  }

  if (!viaMcp) return;

  await postBoundaryToWebview(workspaceRoot, {
    ...options,
    files,
    locked,
    playWhip: Boolean(options.playWhip),
    panelReadOnly,
    releaseAgentReadonly: Boolean(options.releaseAgentReadonly),
  });
}

/** Node fs.watch fallback when VS Code excludes `.git/**` from file watchers. */
export function watchHorsewhipMetaWithNodeFs(
  workspaceRoot: string,
  onAllowlist: () => void,
  onSignal: () => void,
  onSync?: () => void,
  onSessionAudit?: () => void,
): () => void {
  const dir = `${workspaceRoot}/.git/horsewhip`;
  const allowlist = `${dir}/allowlist.json`;
  const signal = `${dir}/mcp-signal.json`;
  const sync = `${dir}/sync.json`;
  const sessionAudit = `${dir}/session-audit.json`;
  const watchers: fs.FSWatcher[] = [];

  const attach = (file: string, fn: () => void) => {
    if (!fs.existsSync(file)) return;
    try {
      watchers.push(fs.watch(file, () => fn()));
    } catch {
      /* non-fatal */
    }
  };

  attach(allowlist, onAllowlist);
  attach(signal, onSignal);
  if (onSync) attach(sync, onSync);
  if (onSessionAudit) attach(sessionAudit, onSessionAudit);

  let dirWatcher: fs.FSWatcher | undefined;
  try {
    if (fs.existsSync(dir)) {
      dirWatcher = fs.watch(dir, (_event, name) => {
        if (name === 'allowlist.json') onAllowlist();
        if (name === 'mcp-signal.json') onSignal();
        if (name === 'sync.json') onSync?.();
        if (name === 'session-audit.json') onSessionAudit?.();
      });
    }
  } catch {
    /* non-fatal */
  }

  return () => {
    for (const w of watchers) w.close();
    dirWatcher?.close();
  };
}

export function onHorsewhipPanelOpened(workspaceRoot: string): void {
  flushPendingBoundaryWebview(workspaceRoot);
  void syncMcpBoundaryFromDiskToWebview(workspaceRoot);
}
