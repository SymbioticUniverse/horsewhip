import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import {
  nodeMissingMessage,
  resolveNodeExecutable,
  type ResolvedNode,
} from './nodeResolver';

type JsonRecord = Record<string, unknown>;

export type AgentSetupIssue =
  | 'not_configured'
  | 'partial_config'
  | 'missing_entry'
  | 'stale_version'
  | 'stale_path'
  | 'stale_hash'
  | 'config_mismatch'
  | 'missing_bundled';

export type AgentSetupFileCheck = {
  label: string;
  file: string;
  ok: boolean;
  issues: AgentSetupIssue[];
  configuredEntry?: string;
  configuredVersion?: string;
  configuredHash?: string;
};

export type AgentSetupCheck = {
  ok: boolean;
  issues: AgentSetupIssue[];
  /** 插件 stamp（.git/horsewhip/agent-setup.json）诊断 */
  files: AgentSetupFileCheck[];
  /** Cursor / Claude 项目配置（可选，仅提示，不影响 ok） */
  externalFiles?: AgentSetupFileCheck[];
  expectedEntry: string;
  expectedVersion: string;
  expectedHash?: string;
  configuredEntry?: string;
  configuredHash?: string;
  stamp?: AgentSetupStamp | null;
};

export type AgentSetupStamp = {
  extensionVersion: string;
  mcpHash?: string;
  mcpEntry: string;
  configuredAt: string;
  by: 'horsewhip-extension';
};

export type BundledAgentPointer = {
  extensionRoot: string;
  extensionVersion: string;
  mcpEntry: string;
  skillDir: string;
  slashCommand: string;
  externalSetupCommand: string;
  onboardingDoc: string;
  vscodeCommand: string;
  updatedAt: string;
  userPrompt: string;
  userPromptCli: string;
};

type BundledMcpManifest = {
  horsewhipExtensionVersion: string;
  mcpPackageVersion: string;
  mcpDistSha256?: string;
};

const DISMISSALS_KEY = 'horsewhip.agentSetupDismissals';
const EXTENSION_VERSION_KEY = 'horsewhip.extensionVersion';
const CURSOR_MCP = '.cursor/mcp.json';
const CLAUDE_MCP = '.mcp.json';
const STAMP_NAME = 'agent-setup.json';

function readJsonSafe(file: string): JsonRecord {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as JsonRecord;
  } catch {
    return {};
  }
}

function normalizePath(p: string): string {
  return path.normalize(p).replace(/\\/g, '/').toLowerCase();
}

export function gitWorkspaceRoots(): string[] {
  return (vscode.workspace.workspaceFolders ?? [])
    .map((f) => f.uri.fsPath)
    .filter((root) => fs.existsSync(path.join(root, '.git', 'HEAD')));
}

function horsewhipServerFromConfig(cfg: JsonRecord): JsonRecord | null {
  const mcpServers =
    cfg.mcpServers && typeof cfg.mcpServers === 'object' ? (cfg.mcpServers as JsonRecord) : null;
  const server = mcpServers?.horsewhip;
  return server && typeof server === 'object' ? (server as JsonRecord) : null;
}

function mcpEntryFromConfig(config: JsonRecord): string | undefined {
  const args = config.args;
  if (!Array.isArray(args) || typeof args[0] !== 'string') return undefined;
  return args[0];
}

function envFromConfig(config: JsonRecord): JsonRecord {
  const env = config.env;
  return env && typeof env === 'object' ? (env as JsonRecord) : {};
}

function issuesFromStamp(
  stamp: AgentSetupStamp | null,
  expectedEntry: string,
  extensionVersion: string,
  expectedHash: string | undefined,
): AgentSetupIssue[] {
  if (!stamp) return ['not_configured'];
  const issues: AgentSetupIssue[] = [];
  if (stamp.extensionVersion !== extensionVersion) issues.push('stale_version');
  if (!stamp.mcpEntry || !fs.existsSync(stamp.mcpEntry)) {
    issues.push('missing_entry');
  } else if (normalizePath(stamp.mcpEntry) !== normalizePath(expectedEntry)) {
    issues.push('stale_path');
  }
  if (expectedHash) {
    if (stamp.mcpHash && stamp.mcpHash !== expectedHash) {
      issues.push('stale_hash');
    } else if (!stamp.mcpHash && stamp.mcpEntry && fs.existsSync(stamp.mcpEntry)) {
      const onDisk = hashFileSync(stamp.mcpEntry);
      if (onDisk && onDisk !== expectedHash) issues.push('stale_hash');
    }
  }
  return issues;
}

function stampFileCheck(
  workspaceRoot: string,
  stamp: AgentSetupStamp | null,
  issues: AgentSetupIssue[],
): AgentSetupFileCheck {
  const file = agentSetupStampPath(workspaceRoot);
  return {
    label: '插件元数据',
    file,
    ok: issues.length === 0,
    issues,
    configuredEntry: stamp?.mcpEntry,
    configuredVersion: stamp?.extensionVersion,
    configuredHash: stamp?.mcpHash,
  };
}

export function bundledMcpEntry(extensionUri: vscode.Uri): string {
  return path.join(extensionUri.fsPath, 'media', 'mcp', 'dist', 'index.js');
}

export function bundledSkillDir(extensionUri: vscode.Uri): string {
  return path.join(extensionUri.fsPath, 'media', 'skills', 'horsewhip');
}

export function bundledSlashCommandPath(extensionUri: vscode.Uri): string {
  return path.join(extensionUri.fsPath, 'media', 'commands', 'horsewhip.md');
}

export function bundledOnboardingDocPath(extensionUri: vscode.Uri): string {
  return path.join(extensionUri.fsPath, 'media', 'agent-onboarding.md');
}

function externalSetupCommand(extensionRoot: string, project = '.'): string {
  return `npm run setup:agent -- --project ${project} --from-extension "${extensionRoot}"`;
}

export function buildBundledAgentPointer(
  extensionUri: vscode.Uri,
  extensionVersion: string,
): BundledAgentPointer {
  const root = extensionUri.fsPath;
  const extSetup = externalSetupCommand(root);
  const userPrompt =
    '我已在 VS Code/Cursor 安装 Horsewhip 插件。请在本项目执行 VS Code 命令「Horsewhip: 配置 Agent」（horsewhip.setupAgent），插件会写入 .git/horsewhip/ 与赤兔 .mcp.json（alwaysLoad）。若用 Cursor 还需 Skill/斜杠命令，在 horsewhip 源码仓运行：' +
    extSetup +
    '。完成后提醒我重载窗口；改代码前请用 /horsewhip、/horsewhip-lock、/horsewhip-lkback 等；全局解锁用 /horsewhip-unlock 或 VS Code「全局解锁」。';
  const userPromptCli =
    `Horsewhip 插件会写 .git/horsewhip/ 与 .mcp.json。请先读 .git/horsewhip/bundled-agent.json，执行 horsewhip.setupAgent；Cursor Skill 可选：${extSetup}，然后提醒我重载窗口。`;
  return {
    extensionRoot: root,
    extensionVersion,
    mcpEntry: bundledMcpEntry(extensionUri),
    skillDir: bundledSkillDir(extensionUri),
    slashCommand: bundledSlashCommandPath(extensionUri),
    externalSetupCommand: extSetup,
    onboardingDoc: bundledOnboardingDocPath(extensionUri),
    vscodeCommand: 'horsewhip.setupAgent',
    updatedAt: new Date().toISOString(),
    userPrompt,
    userPromptCli,
  };
}

export function buildAgentOnboardingPrompt(
  extensionUri: vscode.Uri,
  extensionVersion: string,
): string {
  return buildBundledAgentPointer(extensionUri, extensionVersion).userPrompt;
}

export async function writeBundledAgentPointer(
  extensionUri: vscode.Uri,
  workspaceRoot: string,
  extensionVersion: string,
): Promise<void> {
  const file = path.join(workspaceRoot, '.git', 'horsewhip', 'bundled-agent.json');
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await fs.promises.writeFile(
    file,
    `${JSON.stringify(buildBundledAgentPointer(extensionUri, extensionVersion), null, 2)}\n`,
    'utf8',
  );
}

export function bundledMcpManifestPath(extensionUri: vscode.Uri): string {
  return path.join(extensionUri.fsPath, 'media', 'mcp', 'manifest.json');
}

export function agentSetupStampPath(workspaceRoot: string): string {
  return path.join(workspaceRoot, '.git', 'horsewhip', STAMP_NAME);
}

export function readBundledMcpManifest(extensionUri: vscode.Uri): BundledMcpManifest | null {
  const manifestPath = bundledMcpManifestPath(extensionUri);
  if (!fs.existsSync(manifestPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as BundledMcpManifest;
  } catch {
    return null;
  }
}

function hashFileSync(filePath: string): string | undefined {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  } catch {
    return undefined;
  }
}

export function readAgentSetupStamp(workspaceRoot: string): AgentSetupStamp | null {
  const stampPath = agentSetupStampPath(workspaceRoot);
  if (!fs.existsSync(stampPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(stampPath, 'utf8')) as AgentSetupStamp;
  } catch {
    return null;
  }
}

async function writeAgentSetupStamp(
  workspaceRoot: string,
  extensionVersion: string,
  mcpEntry: string,
  mcpHash: string | undefined,
): Promise<void> {
  const stampPath = agentSetupStampPath(workspaceRoot);
  await fs.promises.mkdir(path.dirname(stampPath), { recursive: true });
  const stamp: AgentSetupStamp = {
    extensionVersion,
    mcpHash,
    mcpEntry,
    configuredAt: new Date().toISOString(),
    by: 'horsewhip-extension',
  };
  await fs.promises.writeFile(stampPath, `${JSON.stringify(stamp, null, 2)}\n`, 'utf8');
}

function issuesForServer(
  server: JsonRecord | null,
  expectedEntry: string,
  extensionVersion: string,
  expectedHash: string | undefined,
  options: { requireChitu?: boolean } = {},
): AgentSetupIssue[] {
  if (!server) return ['not_configured'];

  const configuredEntry = mcpEntryFromConfig(server);
  const env = envFromConfig(server);
  const configuredVersion =
    typeof env.HORSEWHIP_MCP_VERSION === 'string' ? env.HORSEWHIP_MCP_VERSION : undefined;
  const configuredHash =
    typeof env.HORSEWHIP_MCP_HASH === 'string' ? env.HORSEWHIP_MCP_HASH : undefined;

  const issues: AgentSetupIssue[] = [];

  if (!configuredEntry) {
    issues.push('missing_entry');
  } else if (!fs.existsSync(configuredEntry)) {
    issues.push('missing_entry');
  } else if (normalizePath(configuredEntry) !== normalizePath(expectedEntry)) {
    issues.push('stale_path');
  }

  if (!configuredVersion || configuredVersion !== extensionVersion) {
    issues.push('stale_version');
  }

  if (expectedHash) {
    if (configuredHash && configuredHash !== expectedHash) {
      issues.push('stale_hash');
    } else if (!configuredHash && configuredEntry && fs.existsSync(configuredEntry)) {
      const onDiskHash = hashFileSync(configuredEntry);
      if (onDiskHash && onDiskHash !== expectedHash) {
        issues.push('stale_hash');
      }
    }
  }

  if (options.requireChitu) {
    const ws = env.HORSEWHIP_WORKSPACE;
    if (ws !== '${CHITU_PROJECT_DIR}') issues.push('config_mismatch');
    if (server.alwaysLoad !== true) issues.push('config_mismatch');
  }

  return issues;
}

function checkOneMcpFile(
  label: string,
  filePath: string,
  expectedEntry: string,
  extensionVersion: string,
  expectedHash: string | undefined,
  options: { requireChitu?: boolean } = {},
): AgentSetupFileCheck {
  const cfg = readJsonSafe(filePath);
  const server = horsewhipServerFromConfig(cfg);
  const issues = issuesForServer(
    server,
    expectedEntry,
    extensionVersion,
    expectedHash,
    options,
  );
  const env = server ? envFromConfig(server) : {};
  return {
    label,
    file: filePath,
    ok: issues.length === 0,
    issues,
    configuredEntry: server ? mcpEntryFromConfig(server) : undefined,
    configuredVersion:
      typeof env.HORSEWHIP_MCP_VERSION === 'string' ? env.HORSEWHIP_MCP_VERSION : undefined,
    configuredHash:
      typeof env.HORSEWHIP_MCP_HASH === 'string' ? env.HORSEWHIP_MCP_HASH : undefined,
  };
}

function buildChituMcpServerConfig(
  mcpEntry: string,
  extensionVersion: string,
  mcpHash: string | undefined,
  node: ResolvedNode,
): JsonRecord {
  const env: JsonRecord = {
    HORSEWHIP_WORKSPACE: '${CHITU_PROJECT_DIR}',
    HORSEWHIP_MCP_VERSION: extensionVersion,
  };
  if (mcpHash) env.HORSEWHIP_MCP_HASH = mcpHash;
  if (node.electronAsNode) env.ELECTRON_RUN_AS_NODE = '1';
  return {
    command: node.executable,
    args: [mcpEntry],
    env,
    alwaysLoad: true,
  };
}

async function writeChituMcpConfig(
  workspaceRoot: string,
  mcpEntry: string,
  extensionVersion: string,
  mcpHash: string | undefined,
  node: ResolvedNode,
): Promise<string> {
  const targetFile = path.join(workspaceRoot, CLAUDE_MCP);
  await fs.promises.mkdir(path.dirname(targetFile), { recursive: true });
  const existing = readJsonSafe(targetFile);
  const mcpServers =
    existing.mcpServers && typeof existing.mcpServers === 'object'
      ? (existing.mcpServers as JsonRecord)
      : {};
  mcpServers.horsewhip = buildChituMcpServerConfig(mcpEntry, extensionVersion, mcpHash, node);
  await fs.promises.writeFile(
    targetFile,
    `${JSON.stringify({ ...existing, mcpServers }, null, 2)}\n`,
    'utf8',
  );
  return targetFile;
}

export function checkAgentSetup(
  extensionUri: vscode.Uri,
  workspaceRoot: string,
  extensionVersion: string,
): AgentSetupCheck {
  const expectedEntry = bundledMcpEntry(extensionUri);
  if (!fs.existsSync(expectedEntry)) {
    return {
      ok: false,
      issues: ['missing_bundled'],
      files: [],
      expectedEntry,
      expectedVersion: extensionVersion,
    };
  }

  const manifest = readBundledMcpManifest(extensionUri);
  const expectedHash = manifest?.mcpDistSha256 ?? hashFileSync(expectedEntry);
  const stamp = readAgentSetupStamp(workspaceRoot);
  const stampIssues = issuesFromStamp(stamp, expectedEntry, extensionVersion, expectedHash);
  const chituMcpCheck = checkOneMcpFile(
    '赤兔 MCP',
    path.join(workspaceRoot, CLAUDE_MCP),
    expectedEntry,
    extensionVersion,
    expectedHash,
    { requireChitu: true },
  );
  const issues = [...new Set([...stampIssues, ...chituMcpCheck.issues])];
  const files = [stampFileCheck(workspaceRoot, stamp, stampIssues), chituMcpCheck];

  const externalFiles = [
    checkOneMcpFile(
      'Cursor / Vibecode（可选）',
      path.join(workspaceRoot, CURSOR_MCP),
      expectedEntry,
      extensionVersion,
      expectedHash,
    ),
  ];

  return {
    ok: issues.length === 0,
    issues,
    files,
    externalFiles,
    expectedEntry,
    expectedVersion: extensionVersion,
    expectedHash,
    configuredEntry: stamp?.mcpEntry ?? chituMcpCheck.configuredEntry,
    configuredHash: stamp?.mcpHash ?? chituMcpCheck.configuredHash,
    stamp,
  };
}

export function formatAgentSetupReport(check: AgentSetupCheck): string {
  const lines: string[] = [
    'Horsewhip Agent 配置诊断',
    '────────────────────────',
    `插件版本: ${check.expectedVersion}`,
    `内嵌 MCP: ${check.expectedEntry}`,
  ];
  if (check.expectedHash) lines.push(`MCP SHA256: ${check.expectedHash.slice(0, 16)}…`);
  lines.push('');

  if (check.stamp) {
    lines.push(
      `上次配置: ${check.stamp.configuredAt} (@ ${check.stamp.extensionVersion})`,
      '',
    );
  }

  for (const file of check.files) {
    lines.push(`[${file.label}] ${file.file}`);
    if (file.ok) {
      lines.push('  ✓ 正常');
    } else {
      lines.push(`  ✗ ${file.issues.join(', ')}`);
      if (file.configuredEntry) lines.push(`    entry: ${file.configuredEntry}`);
      if (file.configuredVersion) lines.push(`    version: ${file.configuredVersion}`);
    }
    lines.push('');
  }

  if (check.externalFiles?.length) {
    lines.push('Cursor Agent 配置（可选，插件不写入，需 npm run setup:agent）：');
    for (const file of check.externalFiles) {
      lines.push(`[${file.label}] ${file.file}`);
      if (file.ok) {
        lines.push('  ✓ 已配置且与插件一致');
      } else if (file.issues.includes('not_configured')) {
        lines.push('  ○ 未配置（可选）');
      } else {
        lines.push(`  ! ${file.issues.join(', ')}（建议重新 setup:agent）`);
        if (file.configuredEntry) lines.push(`    entry: ${file.configuredEntry}`);
      }
      lines.push('');
    }
  }

  if (check.ok) {
    lines.push('结论: 插件元数据与赤兔 MCP 配置与当前版本一致。');
    const cursorOk = check.externalFiles?.every((f) => f.ok);
    if (cursorOk) {
      lines.push('Cursor 项目 MCP 也已对齐。');
    } else {
      lines.push(
        '提示: 若使用 Cursor，可运行 npm run setup:agent -- --from-extension … 写入 .cursor/mcp.json 与 Skill。',
      );
    }
  } else {
    lines.push(`结论: ${issueSummary(check.issues, check.expectedVersion)}`);
    lines.push('修复: 运行「配置 Agent」；Cursor Skill/斜杠命令见 npm run setup:agent。');
  }
  return lines.join('\n');
}

export function issueSummary(issues: AgentSetupIssue[], extensionVersion: string): string {
  if (issues.includes('not_configured')) {
    return '尚未配置 Horsewhip Agent（.git/horsewhip/ 或 .mcp.json）。';
  }
  if (issues.includes('missing_bundled')) {
    return '扩展包内缺少 MCP，请重新安装 Horsewhip 插件。';
  }
  const parts: string[] = [];
  if (issues.includes('stale_version')) {
    parts.push(`Agent 配置版本与当前 ${extensionVersion} 不一致`);
  }
  if (issues.includes('stale_path')) {
    parts.push('MCP 路径未指向当前插件内嵌目录');
  }
  if (issues.includes('missing_entry')) {
    parts.push('MCP 入口文件不存在或配置无效');
  }
  if (issues.includes('config_mismatch')) {
    parts.push('赤兔 .mcp.json 缺少 alwaysLoad 或 CHITU_PROJECT_DIR 工作区变量');
  }
  if (issues.includes('stale_hash')) {
    parts.push('MCP 产物哈希与插件内嵌版本不匹配');
  }
  return `${parts.join('；')}。请运行「配置 Agent」；Cursor Skill 请用 npm run setup:agent。`;
}

function dismissalKey(workspaceRoot: string, issue: AgentSetupIssue): string {
  return `${workspaceRoot}::${issue}`;
}

function isIssueDismissed(
  context: vscode.ExtensionContext,
  workspaceRoot: string,
  issue: AgentSetupIssue,
  extensionVersion: string,
): boolean {
  const dismissals = context.globalState.get<Record<string, string>>(DISMISSALS_KEY) ?? {};
  return dismissals[dismissalKey(workspaceRoot, issue)] === extensionVersion;
}

async function dismissIssue(
  context: vscode.ExtensionContext,
  workspaceRoot: string,
  issue: AgentSetupIssue,
  extensionVersion: string,
): Promise<void> {
  const dismissals = {
    ...(context.globalState.get<Record<string, string>>(DISMISSALS_KEY) ?? {}),
    [dismissalKey(workspaceRoot, issue)]: extensionVersion,
  };
  await context.globalState.update(DISMISSALS_KEY, dismissals);
}

async function clearAgentSetupDismissals(context: vscode.ExtensionContext): Promise<void> {
  await context.globalState.update(DISMISSALS_KEY, undefined);
}

export async function noteExtensionVersion(context: vscode.ExtensionContext): Promise<boolean> {
  const current = context.extension.packageJSON.version as string;
  const prev = context.globalState.get<string>(EXTENSION_VERSION_KEY);
  if (prev && prev !== current) {
    await context.globalState.update(EXTENSION_VERSION_KEY, current);
    await clearAgentSetupDismissals(context);
    return true;
  }
  if (!prev) {
    await context.globalState.update(EXTENSION_VERSION_KEY, current);
  }
  return false;
}

export async function pickGitWorkspaceRoot(
  placeHolder = '选择要配置 Agent 的 Git 项目',
): Promise<string | undefined> {
  const roots = gitWorkspaceRoots();
  if (roots.length === 0) return undefined;
  if (roots.length === 1) return roots[0];
  const pick = await vscode.window.showQuickPick(
    roots.map((r) => ({ label: path.basename(r), description: r, root: r })),
    { placeHolder },
  );
  return pick?.root;
}

export async function setupAgentInWorkspace(
  extensionUri: vscode.Uri,
  workspaceRoot: string,
  extensionVersion: string,
  options: { confirmNonGit?: boolean } = {},
): Promise<{ ok: boolean; message: string }> {
  const mcpEntry = bundledMcpEntry(extensionUri);
  if (!fs.existsSync(mcpEntry)) {
    return {
      ok: false,
      message:
        '扩展包内未找到 MCP（请更新 Horsewhip 插件；开发者请在本仓库执行 npm run build:extension）。',
    };
  }

  const node = await resolveNodeExecutable();
  if (!node) {
    return { ok: false, message: nodeMissingMessage() };
  }

  if (!fs.existsSync(path.join(workspaceRoot, '.git')) && options.confirmNonGit !== false) {
    return { ok: false, message: '已取消：当前文件夹不是 Git 仓库。' };
  }

  const manifest = readBundledMcpManifest(extensionUri);
  const mcpHash = manifest?.mcpDistSha256 ?? hashFileSync(mcpEntry);
  const extSetup = externalSetupCommand(extensionUri.fsPath, workspaceRoot);

  await writeBundledAgentPointer(extensionUri, workspaceRoot, extensionVersion);
  await writeAgentSetupStamp(workspaceRoot, extensionVersion, mcpEntry, mcpHash);
  const chituMcpFile = await writeChituMcpConfig(
    workspaceRoot,
    mcpEntry,
    extensionVersion,
    mcpHash,
    node,
  );

  return {
    ok: true,
    message: [
      '已配置 Horsewhip Agent：',
      `- ${agentSetupStampPath(workspaceRoot)}`,
      `- ${path.join(workspaceRoot, '.git', 'horsewhip', 'bundled-agent.json')}`,
      `- ${chituMcpFile}（赤兔 MCP，alwaysLoad）`,
      '',
      '未写入 .cursor / .claude（Skill、斜杠命令）。若用 Cursor，可选运行：',
      extSetup,
      '',
      '完成后重载窗口；赤兔 / Claude Code 会话内 /mcp 批准 horsewhip。',
    ].join('\n'),
  };
}

export async function runSetupAgent(
  context: vscode.ExtensionContext,
  workspaceRoot?: string,
): Promise<boolean> {
  const root = workspaceRoot ?? (await pickGitWorkspaceRoot());
  if (!root) {
    vscode.window.showWarningMessage('请先打开 Git 项目文件夹。');
    return false;
  }

  if (!fs.existsSync(path.join(root, '.git'))) {
    const pick = await vscode.window.showWarningMessage(
      '当前文件夹不是 Git 仓库，MCP 需要 Git 工作区才能正常工作。是否仍继续写入配置？',
      '继续',
      '取消',
    );
    if (pick !== '继续') return false;
  }

  const result = await setupAgentInWorkspace(
    context.extensionUri,
    root,
    context.extension.packageJSON.version as string,
    { confirmNonGit: false },
  );

  if (result.ok) {
    await clearAgentSetupDismissals(context);
    const reload = await vscode.window.showInformationMessage(
      `Horsewhip：Agent 已配置（${path.basename(root)}）。`,
      '重载窗口',
      '知道了',
    );
    if (reload === '重载窗口') {
      await vscode.commands.executeCommand('workbench.action.reloadWindow');
    }
    return true;
  }

  vscode.window.showErrorMessage(`Horsewhip Agent 配置失败：${result.message}`);
  return false;
}

function isAutoFixable(issues: AgentSetupIssue[]): boolean {
  if (issues.includes('stale_hash')) return false;
  return (
    issues.length > 0 &&
    !issues.includes('missing_bundled') &&
    issues.every((i) =>
      ['not_configured', 'stale_version', 'stale_path', 'missing_entry', 'config_mismatch'].includes(
        i,
      ),
    )
  );
}

export async function promptAgentSetupIfNeeded(
  context: vscode.ExtensionContext,
  workspaceRoot: string,
  options?: { afterUpgrade?: boolean },
): Promise<void> {
  const cfg = vscode.workspace.getConfiguration('horsewhip.agent');
  if (!cfg.get<boolean>('validateOnOpen', true)) return;

  const extensionVersion = context.extension.packageJSON.version as string;
  const check = checkAgentSetup(context.extensionUri, workspaceRoot, extensionVersion);
  if (check.ok) return;

  if (check.issues.includes('stale_hash')) {
    const { showMcpTamperBlockedAlert } = await import('./mcpTrustGate');
    await showMcpTamperBlockedAlert(context, workspaceRoot, check, {
      force: options?.afterUpgrade,
    });
    return;
  }

  const autoFix =
    cfg.get<boolean>('autoFixOnUpgrade', true) &&
    options?.afterUpgrade &&
    isAutoFixable(check.issues);

  if (autoFix) {
    const ok = await setupAgentInWorkspace(
      context.extensionUri,
      workspaceRoot,
      extensionVersion,
      { confirmNonGit: false },
    );
    if (ok.ok) {
      await clearAgentSetupDismissals(context);
      const reload = await vscode.window.showInformationMessage(
        `Horsewhip 已升级到 ${extensionVersion}，Agent 与赤兔 MCP 配置已自动更新。`,
        '重载窗口',
        '稍后',
      );
      if (reload === '重载窗口') {
        await vscode.commands.executeCommand('workbench.action.reloadWindow');
      }
      return;
    }
  }

  if (
    check.issues.length > 0 &&
    check.issues.every((issue) =>
      isIssueDismissed(context, workspaceRoot, issue, extensionVersion),
    ) &&
    !options?.afterUpgrade
  ) {
    return;
  }

  const summary = issueSummary(check.issues, extensionVersion);
  const title = options?.afterUpgrade
    ? `Horsewhip 已升级到 ${extensionVersion}`
    : 'Horsewhip Agent 配置需更新';

  const pick = await vscode.window.showWarningMessage(
    `${title}：${summary}`,
    '立即配置',
    '诊断详情',
    '稍后',
  );

  if (pick === '立即配置') {
    await runSetupAgent(context, workspaceRoot);
    return;
  }

  if (pick === '诊断详情') {
    await vscode.commands.executeCommand('horsewhip.checkAgentSetup', workspaceRoot);
    return;
  }

  for (const issue of check.issues) {
    await dismissIssue(context, workspaceRoot, issue, extensionVersion);
  }
}

export async function runAgentSetupCheck(
  context: vscode.ExtensionContext,
  workspaceRoot?: string,
): Promise<AgentSetupCheck | null> {
  const root = workspaceRoot ?? (await pickGitWorkspaceRoot('选择要诊断 Agent 配置的项目'));
  if (!root) {
    vscode.window.showWarningMessage('请先打开 Git 项目文件夹。');
    return null;
  }
  return checkAgentSetup(
    context.extensionUri,
    root,
    context.extension.packageJSON.version as string,
  );
}

export async function bootstrapAgentSetupChecks(context: vscode.ExtensionContext): Promise<void> {
  const upgraded = await noteExtensionVersion(context);
  const version = context.extension.packageJSON.version as string;
  for (const root of gitWorkspaceRoots()) {
    try {
      await writeBundledAgentPointer(context.extensionUri, root, version);
    } catch {
      /* non-fatal */
    }
    await promptAgentSetupIfNeeded(context, root, { afterUpgrade: upgraded });
  }
}
