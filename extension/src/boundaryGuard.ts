/** Phase 3 — compare git working-tree changes against session allowlist. */

import { boundaryNotesHintForPrompt } from './boundaryNotes';

export const ROOT_BUCKET = '__root__';

export type LockMode = 'pasture' | 'full' | 'denyback';

export type BoundaryGuardResult = {
  hasBoundary: boolean;
  allowed: string[];
  actual: string[];
  overreach: string[];
  ok: boolean;
  lockMode?: LockMode;
};

export type BoundaryGuardRecord = {
  allowed?: string[];
  denied?: string[];
  locked?: boolean;
  lockMode?: LockMode;
  mode?: 'pasture' | 'append-only';
};

export function isDenybackLock(rec: BoundaryGuardRecord | null | undefined): boolean {
  return Boolean(rec?.locked) && rec?.lockMode === 'denyback';
}

export function isDecoupleFullLock(rec: BoundaryGuardRecord | null | undefined): boolean {
  return Boolean(rec?.locked) && rec?.lockMode === 'full';
}

export function isAppendOnlyLock(rec: BoundaryGuardRecord | null | undefined): boolean {
  return Boolean(rec?.locked) && (rec as { mode?: string })?.mode === 'append-only';
}

export function isFullWorkspaceLock(rec: BoundaryGuardRecord | null | undefined): boolean {
  return isDecoupleFullLock(rec) || isAppendOnlyLock(rec);
}

export function isAllowlistArmed(rec: BoundaryGuardRecord | null | undefined): boolean {
  if (!rec?.locked) return false;
  if (isDenybackLock(rec)) return (rec.denied?.length ?? 0) > 0;
  if (isDecoupleFullLock(rec)) return true;
  return (rec.allowed?.length ?? 0) > 0;
}

export function normalizeRelPath(raw: string): string {
  return String(raw || '').replace(/\\/g, '/').replace(/^\.\/+/, '').trim();
}

const ARTIFACT_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.next',
  '.nuxt',
  '.svelte-kit',
  'target',
  '.dart_tool',
  '.gradle',
  '.idea',
  '.venv',
  'venv',
  '__pycache__',
  'vendor',
  'bin',
  'obj',
  '.build',
  'DerivedData',
  'Pods',
  '.bundle',
  '.bsp',
  '.metals',
  '.scala-build',
]);

const LOCKFILES = new Set([
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lock',
  'bun.lockb',
  'Cargo.lock',
  'go.sum',
  'composer.lock',
  'Gemfile.lock',
  'Package.resolved',
  'pubspec.lock',
  'gradle.lockfile',
]);

export function isDependencyOrBuildArtifact(file: string): boolean {
  const f = normalizeRelPath(file);
  if (!f) return true;
  const parts = f.split('/');
  if (parts.some((part) => ARTIFACT_DIRS.has(part))) return true;
  return LOCKFILES.has(parts[parts.length - 1] ?? '');
}

/** Paths managed by Horsewhip itself — never count as user overreach. */
export function isGuardIgnoredPath(file: string): boolean {
  const f = normalizeRelPath(file);
  return f.startsWith('.horsewhip/') || f.startsWith('.git/') || isDependencyOrBuildArtifact(f);
}

export function isFolderAllowPath(path: string): boolean {
  return path === ROOT_BUCKET || path.endsWith('/');
}

export function formatAllowLabel(path: string): string {
  if (path === ROOT_BUCKET) return '仓库根目录/';
  return path;
}

/** Whether a changed file is covered by one allowlist entry (file or folder prefix). */
export function pathIsUnderAllowlist(file: string, allowlist: string[]): boolean {
  const f = normalizeRelPath(file);
  if (!f) return false;
  for (const raw of allowlist) {
    const a = normalizeRelPath(raw);
    if (!a) continue;
    if (isFolderAllowPath(a)) {
      if (a === ROOT_BUCKET) {
        if (!f.includes('/')) return true;
        continue;
      }
      const prefix = a.endsWith('/') ? a : `${a}/`;
      if (f === prefix.slice(0, -1) || f.startsWith(prefix)) return true;
      continue;
    }
    if (f === a) return true;
  }
  return false;
}

export function computeBoundaryGuard(allowlist: string[], actual: string[]): BoundaryGuardResult {
  const allowed = [...new Set(allowlist.map(normalizeRelPath).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b),
  );
  const changed = [...new Set(actual.map(normalizeRelPath).filter(Boolean))]
    .filter((f) => !isGuardIgnoredPath(f))
    .sort((a, b) => a.localeCompare(b));
  const hasBoundary = allowed.length > 0;
  const overreach = hasBoundary
    ? changed.filter((f) => !pathIsUnderAllowlist(f, allowed))
    : [];
  return {
    hasBoundary,
    allowed,
    actual: changed,
    overreach,
    ok: !hasBoundary || overreach.length === 0,
    lockMode: 'pasture',
  };
}

/** lkback 反向锁: only paths in `denied` are overreach when changed. */
export function computeDenybackGuard(
  denied: string[],
  actual: string[],
): BoundaryGuardResult {
  const blocked = [...new Set(denied.map(normalizeRelPath).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b),
  );
  const changed = [...new Set(actual.map(normalizeRelPath).filter(Boolean))]
    .filter((f) => !isGuardIgnoredPath(f))
    .sort((a, b) => a.localeCompare(b));
  const overreach = blocked.length
    ? changed.filter((f) => pathIsUnderAllowlist(f, blocked))
    : [];
  return {
    hasBoundary: blocked.length > 0,
    allowed: blocked,
    actual: changed,
    overreach,
    ok: overreach.length === 0,
    lockMode: 'denyback',
  };
}

/** 解耦架构 full lock: tracked files read-only; untracked (new) files OK; `allowed` = unlocked exceptions. */
export async function computeBoundaryGuardForRecord(
  rec: BoundaryGuardRecord | null,
  actual: string[],
  isTracked: (rel: string) => Promise<boolean>,
): Promise<BoundaryGuardResult> {
  if (rec && isDenybackLock(rec)) {
    return computeDenybackGuard(rec.denied ?? [], actual);
  }
  if (!rec || !isFullWorkspaceLock(rec)) {
    return computeBoundaryGuard(rec?.allowed ?? [], actual);
  }
  const exceptions = [...new Set((rec.allowed ?? []).map(normalizeRelPath).filter(Boolean))].sort(
    (a, b) => a.localeCompare(b),
  );
  const changed = [...new Set(actual.map(normalizeRelPath).filter(Boolean))]
    .filter((f) => !isGuardIgnoredPath(f))
    .sort((a, b) => a.localeCompare(b));
  const overreach: string[] = [];
  for (const f of changed) {
    if (pathIsUnderAllowlist(f, exceptions)) continue;
    if (!(await isTracked(f))) continue;
    overreach.push(f);
  }
  return {
    hasBoundary: true,
    allowed: exceptions,
    actual: changed,
    overreach,
    ok: overreach.length === 0,
    lockMode: 'full',
  };
}

const BOUNDARY_RETRY_ROUNDS = 3;

export function buildCorrectionPrompt(allowed: string[], overreach: string[]): string {
  const allowText = allowed.map(formatAllowLabel).join(', ');
  const overText = overreach.join(', ');
  const revertHint = overreach.length === 1
    ? `请立即 revert ${overText} 的变更`
    : `请立即 revert ${overText} 的变更`;
  return `【horsewhip · 跑出圈】
挥鞭圈定（仅此范围可改）：${allowText}
检测到圈外改动：${overText}
${revertHint}，仅保留圈定范围内的修改。

全自动代理（默认）：不要问用户「要不要还原」——立即执行 git checkout HEAD -- 复原越界路径。

然后仅在边界内重新设计方案（不要继续改动越界文件），最多尝试 ${BOUNDARY_RETRY_ROUNDS} 轮不同思路。
若 ${BOUNDARY_RETRY_ROUNDS} 轮后仍无法完成用户目标，停止改代码，向用户说明：
- 已尝试的方向；
- 必须在 horsewhip 泳道扩大边界（选更大文件夹/节点）或用户明确授权后，才能改边界外路径。

禁止：保留越界改动、git commit --no-verify、未经用户扩边界仍改越界文件。`;
}

export function buildNoBoundaryHint(): string {
  return '未选中节点：当前可自由改码。在泳道点选节点后，仅圈内路径可修改与提交。';
}

export function buildEditBlockedPrompt(file: string, allowed: string[]): string {
  return buildWriteBlockedPrompt(file, allowed, !allowed.length ? 'no-pasture' : 'outside-pasture');
}

/** 写盘/编辑被拦时给 AI 的固定说明（已自动还原文件）。 */
export function buildWriteBlockedPrompt(
  file: string,
  allowed: string[],
  reason: 'no-pasture' | 'outside-pasture' | 'full-lock-tracked' | 'denied-path',
): string {
  if (reason === 'denied-path') {
    const denyText = allowed.map(formatAllowLabel).join(', ');
    return `【horsewhip · lkback 反向锁 · 写盘被拦 · 已自动还原】
路径：${file}
原因：该文件在 **禁止修改** 列表内（/horsewhip-lkback）。
禁止修改：${denyText}
其余文件可自由编辑。

若必须修改此文件，向用户确认后调用 horsewhip_remove_denied({ path: "${file}", grantedBy: "user" })，然后重写。

禁止：未经用户同意再次写入、git commit --no-verify。

${boundaryNotesHintForPrompt()}`;
  }
  if (reason === 'full-lock-tracked') {
    return `【horsewhip · 解耦架构 · 写盘被拦 · 已自动还原】
路径：${file}
原因：该路径已在 git 中跟踪；解耦架构默认 **全库老代码只读**。

新功能请 **新建文件** 并通过 import 调用已有模块。
若必须修改此老文件，向用户确认后调用 horsewhip_expand_boundary({ paths: ["${file}"], grantedBy: "user" }) 解锁。

禁止：未经 unlock 再次写入、git commit --no-verify。

${boundaryNotesHintForPrompt()}`;
  }
  if (reason === 'no-pasture') {
    return `【horsewhip · 写盘被拦 · 已自动还原】
路径：${file}
原因：尚未挥鞭圈定任何跑马范围，全库禁止修改。

你必须立即停止改代码，并询问用户：
1. 是否在马鞭泳道点选节点并挥鞭圈定允许改动的范围；或
2. 用户是否明确口头授权你修改该路径。

在用户确认并圈定之前，不要再次写入该文件，不要用终端绕过，不要 git commit --no-verify。

${boundaryNotesHintForPrompt()}`;
  }
  const allowText = allowed.map(formatAllowLabel).join(', ');
  return `【horsewhip · 写盘被拦 · 已自动还原】
路径：${file}
原因：不在当前挥鞭圈定范围内（未先 expand_boundary）。
仅此范围可改：${allowText}

你必须立即停止，并询问用户是否同意扩大边界；用户明确同意后调用 horsewhip_expand_boundary 将「${file}」或所在目录并入 allowlist。
在用户同意并 expand 之前不要再次写入。本次已记入守护记录与 .git/horsewhip/edit-blocked.json 复查链。

${boundaryNotesHintForPrompt()}`;
}
