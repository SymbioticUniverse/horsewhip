/** User-only global unlock — clears all lock modes (pasture / full / denyback / append-only). */
import * as vscode from 'vscode';
import {
  clearBoundaryAllowlist,
  setBoundaryAllowlistWorkspaceRoot,
} from './boundaryAllowlist';
import {
  clearWriteInterceptCache,
  onBoundaryLockChanged,
  refreshEditorsForBoundary,
} from './boundaryEditGuard';
import { runBoundaryGuardCheck } from './boundaryGuardHost';
import {
  clearCommitBlockedMarker,
  clearEditBlockedMarker,
  clearPersistedAllowlist,
  writeBoundarySync,
} from './boundaryPersist';
import { postBoundaryToWebview } from './boundaryWebviewSync';
import { getWorkspaceRoot } from './workspaceGate';

export async function globalUnlockWorkspace(workspaceRoot: string): Promise<void> {
  setBoundaryAllowlistWorkspaceRoot(workspaceRoot);
  await clearPersistedAllowlist(workspaceRoot);
  await clearBoundaryAllowlist();
  await clearEditBlockedMarker(workspaceRoot);
  await clearCommitBlockedMarker(workspaceRoot);
  await clearWriteInterceptCache(workspaceRoot);
  await onBoundaryLockChanged(workspaceRoot, false, []);
  await writeBoundarySync(workspaceRoot, {
    source: 'extension',
    action: 'unlock',
    lockMode: 'pasture',
    mode: 'pasture',
    locked: false,
    allowed: [],
    clearEditBlocked: true,
  });
  await refreshEditorsForBoundary(workspaceRoot);
  await postBoundaryToWebview(workspaceRoot, {
    files: [],
    locked: false,
    playWhip: false,
    releaseAgentReadonly: true,
    toast: '已全局解锁，所有文件可修改',
  });
  await runBoundaryGuardCheck(workspaceRoot, { silent: true });
}

export function registerGlobalUnlockCommand(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('horsewhip.globalUnlock', async () => {
      const root = getWorkspaceRoot();
      if (!root) {
        vscode.window.showWarningMessage('horsewhip：请先打开 Git 项目文件夹。');
        return;
      }
      await globalUnlockWorkspace(root);
      vscode.window.showInformationMessage('horsewhip：已全局解锁，所有文件可修改。');
    }),
  );
}
