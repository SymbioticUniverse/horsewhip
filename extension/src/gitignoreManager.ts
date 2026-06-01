import * as fs from 'fs';
import * as path from 'path';

export type GitignoreState = {
  selectedPaths: string[];
  allPatterns: string[];
};

function gitignorePath(workspaceRoot: string): string {
  return path.join(workspaceRoot, '.gitignore');
}

function normalizePattern(p: string): string {
  return p.trim().replace(/\\/g, '/');
}

function nonCommentLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => Boolean(l) && !l.startsWith('#'));
}

export async function readGitignoreState(workspaceRoot: string): Promise<GitignoreState> {
  let current = '';
  try {
    current = await fs.promises.readFile(gitignorePath(workspaceRoot), 'utf8');
  } catch {
    current = '';
  }
  const entries = [...new Set(nonCommentLines(current).map(normalizePattern))];
  return {
    selectedPaths: [...entries],
    allPatterns: [...entries].sort((a, b) => a.localeCompare(b)),
  };
}

export async function writeGitignoreState(
  workspaceRoot: string,
  payload: { selectedPaths?: string[]; enabledDefaults?: string[]; custom?: string[] },
): Promise<GitignoreState> {
  const fallback = [
    ...(payload.enabledDefaults ?? []),
    ...(payload.custom ?? []),
  ];
  const selectedPaths = [...new Set((payload.selectedPaths ?? fallback).map(normalizePattern))]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
  const content = selectedPaths.length ? `${selectedPaths.join('\n')}\n` : '';
  await fs.promises.writeFile(gitignorePath(workspaceRoot), content, 'utf8');
  return readGitignoreState(workspaceRoot);
}
