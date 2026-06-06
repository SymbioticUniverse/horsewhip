#!/usr/bin/env node
/**
 * @deprecated 请用 VS Code 命令「Horsewhip: 配置 Agent」；插件会写 .git/horsewhip/ 与 .mcp.json。
 * 本脚本仅作兜底：更新 stamp + .mcp.json，并提示 Cursor Skill 可选 CLI。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const extRoot = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const opts = { project: process.cwd(), extension: extRoot };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--project') opts.project = path.resolve(argv[++i] || '');
    else if (a === '--extension') opts.extension = path.resolve(argv[++i] || '');
  }
  return opts;
}

function readJsonSafe(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

function main() {
  const { project, extension } = parseArgs(process.argv.slice(2));
  const mcpEntry = path.join(extension, 'media', 'mcp', 'dist', 'index.js');
  const extPkg = JSON.parse(fs.readFileSync(path.join(extension, 'package.json'), 'utf8'));
  const version = extPkg.version ?? '0.0.0';

  if (!fs.existsSync(mcpEntry)) {
    console.error('Bundled MCP missing:', mcpEntry);
    process.exit(1);
  }

  const mcpHash = crypto.createHash('sha256').update(fs.readFileSync(mcpEntry)).digest('hex');
  const stampDir = path.join(project, '.git', 'horsewhip');
  fs.mkdirSync(stampDir, { recursive: true });

  const stamp = {
    extensionVersion: version,
    mcpHash,
    mcpEntry,
    configuredAt: new Date().toISOString(),
    by: 'setup-agent-from-bundle',
  };
  fs.writeFileSync(path.join(stampDir, 'agent-setup.json'), `${JSON.stringify(stamp, null, 2)}\n`);

  const mcpFile = path.join(project, '.mcp.json');
  const existing = readJsonSafe(mcpFile);
  const mcpServers = existing.mcpServers && typeof existing.mcpServers === 'object' ? existing.mcpServers : {};
  mcpServers.horsewhip = {
    command: 'node',
    args: [mcpEntry],
    env: {
      HORSEWHIP_WORKSPACE: '${CHITU_PROJECT_DIR}',
      HORSEWHIP_MCP_VERSION: version,
      HORSEWHIP_MCP_HASH: mcpHash,
    },
    alwaysLoad: true,
  };
  fs.writeFileSync(mcpFile, `${JSON.stringify({ ...existing, mcpServers }, null, 2)}\n`);

  const cursorSetup = `npm run setup:agent -- --project ${JSON.stringify(project)} --from-extension ${JSON.stringify(extension)}`;

  console.log(`
Horsewhip：已更新
  ${path.join(stampDir, 'agent-setup.json')}
  ${mcpFile}（赤兔 MCP，alwaysLoad）

推荐改用 VS Code 命令「Horsewhip: 配置 Agent」。

Cursor Skill / .cursor/mcp.json（可选）：
  ${cursorSetup}
`);
}

main();
