import * as vscode from 'vscode';
import {
  bootstrapNodeEnvironment,
  nodeMissingMessage,
  nodeSourceLabel,
  resolveNodeExecutable,
  showNodeRequiredModal,
} from './nodeResolver';
import { OFFICIAL_DOCS_AGENT_SETUP } from './productLinks';

let nodeStatusBar: vscode.StatusBarItem | undefined;
let lastNodeOk = true;

function gitWorkspaceRoots(): string[] {
  return (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
}

async function refreshNodeStatus(
  context: vscode.ExtensionContext,
  workspaceRoot?: string,
): Promise<void> {
  if (!nodeStatusBar) return;
  const root = workspaceRoot ?? gitWorkspaceRoots()[0];
  if (!root) {
    nodeStatusBar.hide();
    return;
  }

  const node = await resolveNodeExecutable();
  if (!node) {
    lastNodeOk = false;
    nodeStatusBar.text = '$(error) 缺少 Node.js';
    nodeStatusBar.tooltip = nodeMissingMessage();
    nodeStatusBar.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
    nodeStatusBar.command = 'horsewhip.checkNode';
    nodeStatusBar.show();
    return;
  }

  lastNodeOk = true;
  nodeStatusBar.text = '$(check) Node 就绪';
  nodeStatusBar.tooltip = `Node: ${node.executable}\n来源: ${nodeSourceLabel(node)}`;
  nodeStatusBar.backgroundColor = undefined;
  nodeStatusBar.command = 'horsewhip.checkNode';
  nodeStatusBar.show();
}

export function registerNodeSetupUi(context: vscode.ExtensionContext): void {
  nodeStatusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 48);
  context.subscriptions.push(nodeStatusBar);

  context.subscriptions.push(
    vscode.commands.registerCommand('horsewhip.checkNode', async (workspaceRoot?: string) => {
      const root = workspaceRoot ?? gitWorkspaceRoots()[0];
      if (!root) {
        vscode.window.showWarningMessage('请先打开 Git 工作区。');
        return;
      }

      const node = await resolveNodeExecutable();
      if (!node) {
        await showNodeRequiredModal(context);
        await refreshNodeStatus(context, root);
        return;
      }

      const result = await bootstrapNodeEnvironment(context, context.extensionUri, root);
      await refreshNodeStatus(context, root);

      if (result.ok) {
        const resolved = result.node;
        const nodeLine = resolved
          ? `Node.js 已就绪（${resolved.executable}）。`
          : 'git 守门脚本会在 commit 时自动查找 Node.js。';
        vscode.window.showInformationMessage(
          `${nodeLine}${result.hookInstalled ? 'git pre-commit 守门已安装/更新。' : ''}`,
        );
      } else {
        void vscode.env.openExternal(vscode.Uri.parse(OFFICIAL_DOCS_AGENT_SETUP));
      }
    }),
  );

  const attach = (root: string) => {
    void refreshNodeStatus(context, root);
  };

  for (const root of gitWorkspaceRoots()) attach(root);

  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      for (const root of gitWorkspaceRoots()) attach(root);
      void refreshNodeStatus(context);
    }),
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('horsewhip.node') || e.affectsConfiguration('horsewhip.guard')) {
        void refreshNodeStatus(context);
      }
    }),
  );

  void refreshNodeStatus(context);
}

export function isNodeEnvironmentHealthy(): boolean {
  return lastNodeOk;
}
