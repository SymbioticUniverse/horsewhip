import { isMcpAgentPanelReadOnly, readAllowlistRecord } from './boundaryPersist';

export async function isMcpAgentPanelLock(workspaceRoot: string): Promise<boolean> {
  const rec = await readAllowlistRecord(workspaceRoot);
  return isMcpAgentPanelReadOnly(rec);
}

function normalizePaths(files: string[]): string[] {
  return [...new Set(
    files
      .map((f) => String(f || '').replace(/\\/g, '/').replace(/^\.\/+/, '').trim())
      .filter(Boolean),
  )].sort((a, b) => a.localeCompare(b));
}

export function sameAllowlistPaths(a: string[], b: string[]): boolean {
  const left = normalizePaths(a);
  const right = normalizePaths(b);
  if (left.length !== right.length) return false;
  return left.every((p, i) => p === right[i]);
}

export async function shouldBlockWebviewBoundaryChange(
  workspaceRoot: string,
  incoming: { locked: boolean; files: string[] },
): Promise<{ block: boolean; currentFiles: string[] }> {
  const active = await isMcpAgentPanelLock(workspaceRoot);
  if (!active) return { block: false, currentFiles: [] };
  const rec = await readAllowlistRecord(workspaceRoot);
  const currentFiles = rec?.allowed ?? [];
  if (!incoming.locked) return { block: false, currentFiles };
  if (!sameAllowlistPaths(incoming.files, currentFiles)) {
    return { block: true, currentFiles };
  }
  return { block: false, currentFiles };
}

export const MCP_PANEL_READONLY_MSG =
  'Agent 圈定中：不可改选或重圈边界。Agent 收工（task_complete）后可操作；也可点「解锁」强制接管。';
