import { buildIntentPartition, resolveTouchPatterns } from './globResolve.js';

export const MAX_INTENT_RESOLVED_FILES = 64;

export type IntentLockInput = {
  task: string;
  touch: string[];
  core?: string[];
  edge?: string[];
  auto?: boolean;
  preview?: boolean;
};

export type IntentLockResult =
  | {
      ok: true;
      preview: boolean;
      locked: boolean;
      partition: ReturnType<typeof buildIntentPartition>;
      autoMode: boolean;
    }
  | { ok: false; code: string; message: string; hints: string[] };

export function validateIntentLock(
  root: string,
  input: IntentLockInput,
): IntentLockResult {
  const task = String(input.task || '').trim();
  if (!task) {
    return {
      ok: false,
      code: 'missing_task',
      message: 'intent lock 需要 task 描述',
      hints: ['例：{ task: "加 batch query 缓存中间件", touch: ["packages/server/src/middleware/"] }'],
    };
  }
  const touch = (input.touch ?? []).filter(Boolean);
  if (!touch.length) {
    return {
      ok: false,
      code: 'missing_touch',
      message: 'intent lock 需要 touch（glob / 目录 / 文件）',
      hints: ['touch 由系统解析为实际文件，AI 不必逐个猜文件名'],
    };
  }

  const partition = buildIntentPartition(root, task, touch, input.core ?? [], input.edge ?? []);
  if (!partition.resolved.length) {
    return {
      ok: false,
      code: 'no_files_resolved',
      message: 'touch 未解析到任何文件',
      hints: [
        '检查路径是否相对仓库根目录',
        '目录需以 / 结尾，如 packages/server/src/middleware/',
        '或用 glob：packages/server/src/**/*.ts',
      ],
    };
  }
  if (partition.resolved.length > MAX_INTENT_RESOLVED_FILES) {
    return {
      ok: false,
      code: 'too_many_files',
      message: `解析到 ${partition.resolved.length} 个文件，超过上限 ${MAX_INTENT_RESOLVED_FILES}`,
      hints: ['缩小 touch 范围，或拆成多个子任务'],
    };
  }

  return {
    ok: true,
    preview: Boolean(input.preview),
    locked: !input.preview,
    partition,
    autoMode: Boolean(input.auto),
  };
}

/** Expand a single path or glob into concrete files for inline expand. */
export function resolveExpandPaths(root: string, paths: string[]): string[] {
  return resolveTouchPatterns(root, paths);
}
