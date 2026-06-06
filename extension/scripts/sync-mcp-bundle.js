#!/usr/bin/env node
/**
 * Bundle agent/mcp + skill into extension/media for VSIX and one-click Agent setup.
 * MCP is esbuild-bundled to a single dist/index.js (no node_modules in VSIX).
 */
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const extRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(extRoot, '..');
const mcpSrc = path.join(repoRoot, 'agent', 'mcp');
const mcpDest = path.join(extRoot, 'media', 'mcp');
const mcpBundleOut = path.join(mcpDest, 'dist', 'index.js');
const skillSrc = path.join(repoRoot, 'agent', 'skills', 'horsewhip');
const skillDest = path.join(extRoot, 'media', 'skills', 'horsewhip');
const skillAutoSrc = path.join(repoRoot, 'agent', 'skills', 'horsewhip-auto');
const skillAutoDest = path.join(extRoot, 'media', 'skills', 'horsewhip-auto');

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) {
    process.exit(r.status ?? 1);
  }
}

if (!fs.existsSync(path.join(mcpSrc, 'package.json'))) {
  console.error('sync-mcp-bundle: missing agent/mcp — run from horsewhip repo');
  process.exit(1);
}

console.log('→ Building agent/mcp …');
run('npm', ['install'], mcpSrc);
run('npm', ['run', 'build'], mcpSrc);

const distSrc = path.join(mcpSrc, 'dist', 'index.js');
if (!fs.existsSync(distSrc)) {
  console.error('sync-mcp-bundle: MCP build failed — missing', distSrc);
  process.exit(1);
}

fs.rmSync(mcpDest, { recursive: true, force: true });
fs.mkdirSync(path.join(mcpDest, 'dist'), { recursive: true });

console.log('→ esbuild bundle MCP → extension/media/mcp/dist/index.js (single file) …');
run(
  'npx',
  [
    'esbuild',
    distSrc,
    '--bundle',
    '--platform=node',
    '--format=esm',
    `--outfile=${mcpBundleOut}`,
    '--log-level=warning',
  ],
  repoRoot,
);

if (!fs.existsSync(mcpBundleOut)) {
  console.error('sync-mcp-bundle: esbuild failed — missing', mcpBundleOut);
  process.exit(1);
}

try {
  fs.chmodSync(mcpBundleOut, 0o755);
} catch {
  /* windows */
}

const extPkg = JSON.parse(fs.readFileSync(path.join(extRoot, 'package.json'), 'utf8'));
const mcpPkg = JSON.parse(fs.readFileSync(path.join(mcpSrc, 'package.json'), 'utf8'));
const mcpDistSha256 = crypto.createHash('sha256').update(fs.readFileSync(mcpBundleOut)).digest('hex');

fs.writeFileSync(
  path.join(mcpDest, 'manifest.json'),
  `${JSON.stringify(
    {
      horsewhipExtensionVersion: extPkg.version,
      mcpPackageVersion: mcpPkg.version,
      mcpDistSha256,
      bundle: 'esbuild-single-file',
      bundledAt: new Date().toISOString(),
    },
    null,
    2,
  )}\n`,
);

fs.rmSync(skillDest, { recursive: true, force: true });
fs.cpSync(skillSrc, skillDest, { recursive: true });

const skillLockSrc = path.join(repoRoot, 'agent', 'skills', 'horsewhip-lock');
const skillLockDest = path.join(extRoot, 'media', 'skills', 'horsewhip-lock');
if (fs.existsSync(skillLockSrc)) {
  fs.rmSync(skillLockDest, { recursive: true, force: true });
  fs.cpSync(skillLockSrc, skillLockDest, { recursive: true });
  console.log('synced agent/skills/horsewhip-lock → extension/media/skills/horsewhip-lock');
}

const commandSrc = path.join(repoRoot, 'agent', 'commands', 'horsewhip.md');
const commandLockSrc = path.join(repoRoot, 'agent', 'commands', 'horsewhip-lock.md');
const commandDestDir = path.join(extRoot, 'media', 'commands');

const skillLockAutoSrc = path.join(repoRoot, 'agent', 'skills', 'horsewhip-lock-auto');
const skillLockAutoDest = path.join(extRoot, 'media', 'skills', 'horsewhip-lock-auto');
const skillLkbackSrc = path.join(repoRoot, 'agent', 'skills', 'horsewhip-lkback');
const skillLkbackDest = path.join(extRoot, 'media', 'skills', 'horsewhip-lkback');
const skillUnlockSrc = path.join(repoRoot, 'agent', 'skills', 'horsewhip-unlock');
const skillUnlockDest = path.join(extRoot, 'media', 'skills', 'horsewhip-unlock');
if (fs.existsSync(skillLockAutoSrc)) {
  fs.rmSync(skillLockAutoDest, { recursive: true, force: true });
  fs.cpSync(skillLockAutoSrc, skillLockAutoDest, { recursive: true });
  console.log('synced agent/skills/horsewhip-lock-auto → extension/media/skills/horsewhip-lock-auto');
}
if (fs.existsSync(skillLkbackSrc)) {
  fs.rmSync(skillLkbackDest, { recursive: true, force: true });
  fs.cpSync(skillLkbackSrc, skillLkbackDest, { recursive: true });
  console.log('synced agent/skills/horsewhip-lkback → extension/media/skills/horsewhip-lkback');
}
if (fs.existsSync(skillUnlockSrc)) {
  fs.rmSync(skillUnlockDest, { recursive: true, force: true });
  fs.cpSync(skillUnlockSrc, skillUnlockDest, { recursive: true });
  console.log('synced agent/skills/horsewhip-unlock → extension/media/skills/horsewhip-unlock');
}
if (fs.existsSync(skillAutoSrc)) {
  fs.rmSync(skillAutoDest, { recursive: true, force: true });
  fs.cpSync(skillAutoSrc, skillAutoDest, { recursive: true });
  console.log('synced agent/skills/horsewhip-auto → extension/media/skills/horsewhip-auto');
}

const commandLockAutoSrc = path.join(repoRoot, 'agent', 'commands', 'horsewhip-lock-auto.md');
const commandAutoSrc = path.join(repoRoot, 'agent', 'commands', 'horsewhip-auto.md');
const commandLkbackSrc = path.join(repoRoot, 'agent', 'commands', 'horsewhip-lkback.md');
const commandUnlockSrc = path.join(repoRoot, 'agent', 'commands', 'horsewhip-unlock.md');
if (fs.existsSync(commandLockAutoSrc)) {
  fs.mkdirSync(commandDestDir, { recursive: true });
  fs.copyFileSync(commandLockAutoSrc, path.join(commandDestDir, 'horsewhip-lock-auto.md'));
  console.log('synced agent/commands/horsewhip-lock-auto.md → extension/media/commands/horsewhip-lock-auto.md');
}
if (fs.existsSync(commandAutoSrc)) {
  fs.mkdirSync(commandDestDir, { recursive: true });
  fs.copyFileSync(commandAutoSrc, path.join(commandDestDir, 'horsewhip-auto.md'));
  console.log('synced agent/commands/horsewhip-auto.md → extension/media/commands/horsewhip-auto.md');
}
if (fs.existsSync(commandLkbackSrc)) {
  fs.mkdirSync(commandDestDir, { recursive: true });
  fs.copyFileSync(commandLkbackSrc, path.join(commandDestDir, 'horsewhip-lkback.md'));
  console.log('synced agent/commands/horsewhip-lkback.md → extension/media/commands/horsewhip-lkback.md');
}
if (fs.existsSync(commandUnlockSrc)) {
  fs.mkdirSync(commandDestDir, { recursive: true });
  fs.copyFileSync(commandUnlockSrc, path.join(commandDestDir, 'horsewhip-unlock.md'));
  console.log('synced agent/commands/horsewhip-unlock.md → extension/media/commands/horsewhip-unlock.md');
}
if (fs.existsSync(commandSrc)) {
  fs.mkdirSync(commandDestDir, { recursive: true });
  fs.copyFileSync(commandSrc, path.join(commandDestDir, 'horsewhip.md'));
  console.log('synced agent/commands/horsewhip.md → extension/media/commands/horsewhip.md');
}
if (fs.existsSync(commandLockSrc)) {
  fs.mkdirSync(commandDestDir, { recursive: true });
  fs.copyFileSync(commandLockSrc, path.join(commandDestDir, 'horsewhip-lock.md'));
  console.log('synced agent/commands/horsewhip-lock.md → extension/media/commands/horsewhip-lock.md');
}

const bundleKb = Math.round(fs.statSync(mcpBundleOut).size / 1024);

try {
  fs.chmodSync(path.join(extRoot, 'media', 'setup-agent-from-bundle.mjs'), 0o755);
} catch {
  /* windows */
}

fs.writeFileSync(
  path.join(extRoot, 'media', 'agent-bundle.json'),
  `${JSON.stringify(
    {
      horsewhipExtensionVersion: extPkg.version,
      mcpEntry: 'media/mcp/dist/index.js',
      skillDir: 'media/skills/horsewhip',
      skillAutoDir: 'media/skills/horsewhip-auto',
      skillLockDir: 'media/skills/horsewhip-lock',
      slashCommand: 'media/commands/horsewhip.md',
      slashCommandAuto: 'media/commands/horsewhip-auto.md',
      slashCommandLock: 'media/commands/horsewhip-lock.md',
      onboardingDoc: 'media/agent-onboarding.md',
      note: 'Plugin writes .git/horsewhip + .mcp.json (Chitu); use npm run setup:agent for .cursor skills',
      bundledAt: new Date().toISOString(),
    },
    null,
    2,
  )}\n`,
);

console.log(`synced agent-bundle.json + setup-agent-from-bundle.mjs`);
console.log(`synced MCP bundle (${bundleKb} KB, 1 file) → extension/media/mcp/dist/index.js`);
console.log('synced agent/skills/horsewhip → extension/media/skills/horsewhip');
