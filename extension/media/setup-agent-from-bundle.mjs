#!/usr/bin/env node
/**
 * Configure Horsewhip Agent (MCP + Skill + slash command) from the VSIX bundled assets.
 *
 * Usage (from your Git project):
 *   node "/path/to/horsewhip/extension/media/setup-agent-from-bundle.mjs" --project .
 *
 * Extension root is inferred from this script location (../ = extension root).
 * Or pass: --extension /path/to/horsewhip/extension
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function usage() {
  console.log(`
Horsewhip — setup Agent from VSIX bundle (MCP + Skill + /horsewhip command)

  node setup-agent-from-bundle.mjs [options]

Options:
  --project <dir>      Target git project (default: cwd)
  --extension <dir>  Horsewhip extension root (default: parent of media/)
  -h, --help         This help

Writes into --project:
  .cursor/mcp.json, .mcp.json
  .cursor/skills/horsewhip*/, .claude/skills/horsewhip*/
  .cursor/commands/horsewhip*.md, .claude/commands/horsewhip*.md
  .git/horsewhip/agent-setup.json
`);
}

function parseArgs(argv) {
  const opts = {
    project: process.cwd(),
    extension: path.resolve(__dirname, '..'),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') {
      usage();
      process.exit(0);
    }
    if (a === '--project') opts.project = path.resolve(argv[++i] || '');
    else if (a === '--extension') opts.extension = path.resolve(argv[++i] || '');
    else {
      console.error(`Unknown option: ${a}`);
      usage();
      process.exit(1);
    }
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

function writeMcpConfig(targetFile, serverConfig) {
  fs.mkdirSync(path.dirname(targetFile), { recursive: true });
  const existing = readJsonSafe(targetFile);
  const mcpServers = existing.mcpServers && typeof existing.mcpServers === 'object' ? existing.mcpServers : {};
  mcpServers.horsewhip = serverConfig;
  fs.writeFileSync(targetFile, `${JSON.stringify({ ...existing, mcpServers }, null, 2)}\n`, 'utf8');
  console.log('→ Wrote', targetFile);
}

function copyDir(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, { recursive: true });
  console.log('→ Copied', dest);
}

function copySlashCommands(project, commandSrc, commandLockSrc, commandLockAutoSrc, commandAutoSrc) {
  if (fs.existsSync(commandSrc)) {
    for (const sub of ['.cursor/commands', '.claude/commands']) {
      const destDir = path.join(project, sub);
      fs.mkdirSync(destDir, { recursive: true });
      fs.copyFileSync(commandSrc, path.join(destDir, 'horsewhip.md'));
      console.log('→ Wrote', path.join(destDir, 'horsewhip.md'));
    }
  }
  if (fs.existsSync(commandLockSrc)) {
    for (const sub of ['.cursor/commands', '.claude/commands']) {
      const destDir = path.join(project, sub);
      fs.mkdirSync(destDir, { recursive: true });
      fs.copyFileSync(commandLockSrc, path.join(destDir, 'horsewhip-lock.md'));
      console.log('→ Wrote', path.join(destDir, 'horsewhip-lock.md'));
    }
  }
  if (fs.existsSync(commandLockAutoSrc)) {
    for (const sub of ['.cursor/commands', '.claude/commands']) {
      const destDir = path.join(project, sub);
      fs.mkdirSync(destDir, { recursive: true });
      fs.copyFileSync(commandLockAutoSrc, path.join(destDir, 'horsewhip-lock-auto.md'));
      console.log('→ Wrote', path.join(destDir, 'horsewhip-lock-auto.md'));
    }
  }
  if (fs.existsSync(commandAutoSrc)) {
    for (const sub of ['.cursor/commands', '.claude/commands']) {
      const destDir = path.join(project, sub);
      fs.mkdirSync(destDir, { recursive: true });
      fs.copyFileSync(commandAutoSrc, path.join(destDir, 'horsewhip-auto.md'));
      console.log('→ Wrote', path.join(destDir, 'horsewhip-auto.md'));
    }
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const project = opts.project;
  const ext = opts.extension;

  if (!fs.existsSync(path.join(project, '.git'))) {
    console.warn('Warning: --project has no .git/ — Horsewhip expects a git workspace.');
  }

  const mcpEntry = path.join(ext, 'media', 'mcp', 'dist', 'index.js');
  const skillSrc = path.join(ext, 'media', 'skills', 'horsewhip');
  const skillLockSrc = path.join(ext, 'media', 'skills', 'horsewhip-lock');
  const skillLockAutoSrc = path.join(ext, 'media', 'skills', 'horsewhip-lock-auto');
  const skillAutoSrc = path.join(ext, 'media', 'skills', 'horsewhip-auto');
  const commandSrc = path.join(ext, 'media', 'commands', 'horsewhip.md');
  const commandLockSrc = path.join(ext, 'media', 'commands', 'horsewhip-lock.md');
  const commandLockAutoSrc = path.join(ext, 'media', 'commands', 'horsewhip-lock-auto.md');
  const commandAutoSrc = path.join(ext, 'media', 'commands', 'horsewhip-auto.md');
  const extPkg = readJsonSafe(path.join(ext, 'package.json'));
  const manifest = readJsonSafe(path.join(ext, 'media', 'mcp', 'manifest.json'));

  if (!fs.existsSync(mcpEntry)) {
    console.error('Bundled MCP missing:', mcpEntry);
    console.error('Install/rebuild Horsewhip extension (npm run build:extension in horsewhip repo).');
    process.exit(1);
  }
  if (!fs.existsSync(skillSrc)) {
    console.error('Bundled Skill missing:', skillSrc);
    process.exit(1);
  }

  const mcpHash =
    manifest.mcpDistSha256 ??
    crypto.createHash('sha256').update(fs.readFileSync(mcpEntry)).digest('hex');
  const version = extPkg.version ?? '0.0.0';

  const baseEnv = {
    HORSEWHIP_MCP_VERSION: version,
    HORSEWHIP_MCP_HASH: mcpHash,
  };

  writeMcpConfig(path.join(project, '.cursor', 'mcp.json'), {
    command: 'node',
    args: [mcpEntry],
    env: { HORSEWHIP_WORKSPACE: '${workspaceFolder}', ...baseEnv },
  });
  writeMcpConfig(path.join(project, '.mcp.json'), {
    command: 'node',
    args: [mcpEntry],
    env: { HORSEWHIP_WORKSPACE: '${CLAUDE_PROJECT_DIR}', ...baseEnv },
    alwaysLoad: true,
  });

  copyDir(skillSrc, path.join(project, '.cursor', 'skills', 'horsewhip'));
  copyDir(skillSrc, path.join(project, '.claude', 'skills', 'horsewhip'));
  if (fs.existsSync(skillLockSrc)) {
    copyDir(skillLockSrc, path.join(project, '.cursor', 'skills', 'horsewhip-lock'));
    copyDir(skillLockSrc, path.join(project, '.claude', 'skills', 'horsewhip-lock'));
  }
  if (fs.existsSync(skillLockAutoSrc)) {
    copyDir(skillLockAutoSrc, path.join(project, '.cursor', 'skills', 'horsewhip-lock-auto'));
    copyDir(skillLockAutoSrc, path.join(project, '.claude', 'skills', 'horsewhip-lock-auto'));
  }
  if (fs.existsSync(skillAutoSrc)) {
    copyDir(skillAutoSrc, path.join(project, '.cursor', 'skills', 'horsewhip-auto'));
    copyDir(skillAutoSrc, path.join(project, '.claude', 'skills', 'horsewhip-auto'));
  }
  copySlashCommands(project, commandSrc, commandLockSrc, commandLockAutoSrc, commandAutoSrc);

  const stampDir = path.join(project, '.git', 'horsewhip');
  fs.mkdirSync(stampDir, { recursive: true });
  fs.writeFileSync(
    path.join(stampDir, 'agent-setup.json'),
    `${JSON.stringify(
      {
        extensionVersion: version,
        mcpHash,
        mcpEntry,
        configuredAt: new Date().toISOString(),
        by: 'setup-agent-from-bundle',
      },
      null,
      2,
    )}\n`,
  );
  console.log('→ Wrote', path.join(stampDir, 'agent-setup.json'));

  console.log(`
Done. Next:
  1. Reload VS Code / Cursor window
  2. Enable horsewhip in MCP settings
  3. Use /horsewhip-lock <task>, /horsewhip-lock-auto <task>, /horsewhip <task>, or /horsewhip-auto <task> (auto commit)
`);
}

main();
