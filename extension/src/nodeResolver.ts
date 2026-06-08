import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import * as vscode from 'vscode';
import { ensureHorsewhipPreCommitHook } from './boundaryGitHook';
import { OFFICIAL_DOCS_AGENT_SETUP, OFFICIAL_REPO } from './productLinks';

const execFileAsync = promisify(execFile);

export const NODE_DOWNLOAD_URL = 'https://nodejs.org/en/download';
const MIN_NODE_MAJOR = 18;
const NODE_PATH_INFO_DISMISSED_KEY = 'horsewhip.nodePathInfoDismissed';

export type ResolvedNode = {
  executable: string;
  /** When true, invoke with ELECTRON_RUN_AS_NODE=1 (Cursor/VS Code built-in Node). */
  electronAsNode: boolean;
  source: 'setting' | 'path' | 'common-path' | 'extension-host';
};

export type NodeBootstrapResult =
  | { ok: true; node: ResolvedNode; hookInstalled: boolean }
  | { ok: false; reason: 'missing' | 'hook_failed'; message: string };

function parseNodeMajor(versionOutput: string): number | null {
  const match = versionOutput.trim().match(/^v?(\d+)/);
  return match ? Number.parseInt(match[1], 10) : null;
}

async function probeNodeExecutable(executable: string, electronAsNode: boolean): Promise<boolean> {
  if (!executable || !fs.existsSync(executable)) return false;
  try {
    const env = electronAsNode ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' } : process.env;
    const { stdout } = await execFileAsync(executable, ['-v'], { env, timeout: 5000 });
    const major = parseNodeMajor(stdout);
    return major !== null && major >= MIN_NODE_MAJOR;
  } catch {
    return false;
  }
}

async function findNodeOnPath(): Promise<string | null> {
  const isWin = process.platform === 'win32';
  try {
    const { stdout } = await execFileAsync(isWin ? 'where' : 'which', ['node'], {
      timeout: 5000,
    });
    const first = stdout.trim().split(/\r?\n/)[0]?.trim();
    if (first && fs.existsSync(first)) return first;
  } catch {
    /* not on PATH */
  }
  return null;
}

function commonNodeCandidates(): string[] {
  const home = os.homedir();
  const candidates = [
    path.join(home, '.local', 'bin', 'node'),
    path.join(home, '.fnm', 'current', 'bin', 'node'),
    path.join(home, '.nvm', 'versions', 'node', process.version, 'bin', 'node'),
    '/opt/homebrew/bin/node',
    '/usr/local/bin/node',
    '/Applications/Cursor.app/Contents/Resources/app/resources/helpers/node',
    '/Applications/Visual Studio Code.app/Contents/Resources/app/resources/helpers/node',
  ];
  if (process.platform === 'win32') {
    candidates.push(
      path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'nodejs', 'node.exe'),
      path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'nodejs', 'node.exe'),
    );
  }
  return candidates;
}

/** Resolve a Node 18+ binary for git hooks and MCP spawn. */
export async function resolveNodeExecutable(): Promise<ResolvedNode | null> {
  const configured = vscode.workspace.getConfiguration('horsewhip').get<string>('node.path')?.trim();
  if (configured && (await probeNodeExecutable(configured, false))) {
    return { executable: configured, electronAsNode: false, source: 'setting' };
  }

  const onPath = await findNodeOnPath();
  if (onPath && (await probeNodeExecutable(onPath, false))) {
    return { executable: onPath, electronAsNode: false, source: 'path' };
  }

  for (const candidate of commonNodeCandidates()) {
    if (await probeNodeExecutable(candidate, false)) {
      return { executable: candidate, electronAsNode: false, source: 'common-path' };
    }
    if (await probeNodeExecutable(candidate, true)) {
      return { executable: candidate, electronAsNode: true, source: 'common-path' };
    }
  }

  const execPath = process.execPath;
  if (execPath && (await probeNodeExecutable(execPath, true))) {
    return { executable: execPath, electronAsNode: true, source: 'extension-host' };
  }

  return null;
}

export function nodeMissingMessage(): string {
  return [
    '【必须安装 Node.js 18+】Horsewhip 的 git 守门钩子与 Agent MCP 依赖 Node.js。',
    '请从 nodejs.org 安装 LTS，或在设置中填写 horsewhip.node.path。',
    `官方文档：${OFFICIAL_DOCS_AGENT_SETUP}`,
  ].join('\n');
}

export function nodeSourceLabel(node: ResolvedNode): string {
  switch (node.source) {
    case 'setting':
      return '自定义 Node 路径';
    case 'path':
      return '系统 PATH 中的 Node';
    case 'common-path':
      return '自动检测到的 Node';
    case 'extension-host':
      return 'Cursor/VS Code 内置 Node';
  }
}

export async function showNodeRequiredModal(context: vscode.ExtensionContext): Promise<void> {
  const pick = await vscode.window.showErrorMessage(
    nodeMissingMessage(),
    { modal: true },
    '打开 Node 下载页',
    '打开官方文档',
  );
  if (pick === '打开 Node 下载页') {
    void vscode.env.openExternal(vscode.Uri.parse(NODE_DOWNLOAD_URL));
  } else if (pick === '打开官方文档') {
    void vscode.env.openExternal(vscode.Uri.parse(OFFICIAL_DOCS_AGENT_SETUP));
  }
  await context.globalState.update('horsewhip.nodeMissingLastWarned', Date.now());
}

async function maybeNotifyAutoConfiguredNode(
  context: vscode.ExtensionContext,
  node: ResolvedNode,
): Promise<void> {
  if (node.source === 'path' || node.source === 'setting') return;
  if (context.globalState.get<boolean>(NODE_PATH_INFO_DISMISSED_KEY)) return;

  const pick = await vscode.window.showInformationMessage(
    `Horsewhip 已自动检测到 Node（${nodeSourceLabel(node)}），并写入 git pre-commit 守门钩子。终端 git commit 无需单独配置 PATH。`,
    '知道了',
    '不再提示',
  );
  if (pick === '不再提示') {
    await context.globalState.update(NODE_PATH_INFO_DISMISSED_KEY, true);
  }
}

/** Detect Node, auto-install git hook when possible, or show blocking warning. */
export async function bootstrapNodeEnvironment(
  context: vscode.ExtensionContext,
  extensionUri: vscode.Uri,
  workspaceRoot: string,
  options: { installHook?: boolean } = {},
): Promise<NodeBootstrapResult> {
  const installHook =
    options.installHook ??
    vscode.workspace.getConfiguration('horsewhip.guard').get<boolean>('installHookOnOpen', true);

  const node = await resolveNodeExecutable();
  if (!node) {
    await showNodeRequiredModal(context);
    return { ok: false, reason: 'missing', message: nodeMissingMessage() };
  }

  let hookInstalled = false;
  if (installHook) {
    try {
      await ensureHorsewhipPreCommitHook(extensionUri, workspaceRoot);
      hookInstalled = true;
      void maybeNotifyAutoConfiguredNode(context, node);
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      await vscode.window.showErrorMessage(
        `Horsewhip 无法安装 git pre-commit 守门钩子：${text}`,
        { modal: true },
        '打开官方文档',
      ).then((pick) => {
        if (pick === '打开官方文档') {
          void vscode.env.openExternal(vscode.Uri.parse(OFFICIAL_DOCS_AGENT_SETUP));
        }
      });
      return { ok: false, reason: 'hook_failed', message: text };
    }
  }

  return { ok: true, node, hookInstalled };
}

export async function promptNodeMissing(context: vscode.ExtensionContext): Promise<void> {
  await showNodeRequiredModal(context);
}

/** Warn when extension metadata points at an unexpected repository (e.g. old fork). */
export function warnIfUnofficialExtensionSource(context: vscode.ExtensionContext): void {
  const repo = String(
    (context.extension.packageJSON.repository as { url?: string } | undefined)?.url ?? '',
  )
    .trim()
    .replace(/\.git$/i, '')
    .toLowerCase();
  const official = OFFICIAL_REPO.toLowerCase();
  if (!repo || repo === official || repo.endsWith(official)) return;

  void vscode.window
    .showWarningMessage(
      `【仓库地址可能不正确】当前 Horsewhip 插件指向 ${repo}，官方仓库为 ${OFFICIAL_REPO}。请从官方 Releases 安装，否则可能缺少更新或文档。`,
      { modal: true },
      '打开官方仓库',
    )
    .then((pick) => {
      if (pick === '打开官方仓库') {
        void vscode.env.openExternal(vscode.Uri.parse(OFFICIAL_REPO));
      }
    });
}
