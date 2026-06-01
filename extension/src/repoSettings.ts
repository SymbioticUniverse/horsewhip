import * as fs from 'fs';
import * as path from 'path';

const SETTINGS_DIR = path.join('.git', 'horsewhip');
const SETTINGS_FILE = 'repo-settings.json';

export type RepoSettings = {
  remoteSshUrl?: string;
  updatedAt?: string;
};

function settingsPath(workspaceRoot: string): string {
  return path.join(workspaceRoot, SETTINGS_DIR, SETTINGS_FILE);
}

export async function readRepoSettings(workspaceRoot: string): Promise<RepoSettings> {
  try {
    const raw = await fs.promises.readFile(settingsPath(workspaceRoot), 'utf8');
    const parsed = JSON.parse(raw) as RepoSettings;
    return {
      remoteSshUrl: typeof parsed.remoteSshUrl === 'string' ? parsed.remoteSshUrl.trim() : undefined,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : undefined,
    };
  } catch {
    return {};
  }
}

export async function writeRepoSettings(
  workspaceRoot: string,
  patch: Partial<RepoSettings>,
): Promise<RepoSettings> {
  const prev = await readRepoSettings(workspaceRoot);
  const next: RepoSettings = {
    ...prev,
    ...patch,
    remoteSshUrl: typeof patch.remoteSshUrl === 'string'
      ? patch.remoteSshUrl.trim() || undefined
      : prev.remoteSshUrl,
    updatedAt: new Date().toISOString(),
  };
  const file = settingsPath(workspaceRoot);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await fs.promises.writeFile(file, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return next;
}
