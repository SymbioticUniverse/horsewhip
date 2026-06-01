import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

/** Debounced refresh when repo HEAD / refs change (commit, checkout, etc.). */
export function watchGitRepository(cwd: string, onChange: () => void): vscode.Disposable {
  const root = vscode.Uri.file(cwd);
  const patterns = [
    new vscode.RelativePattern(root, '.git/HEAD'),
    new vscode.RelativePattern(root, '.git/logs/HEAD'),
    new vscode.RelativePattern(root, '.git/index'),
    new vscode.RelativePattern(root, '.git/horsewhip/commit-blocked.json'),
  ];

  let timer: ReturnType<typeof setTimeout> | undefined;
  const fire = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => onChange(), 250);
  };

  const resolveGitDir = (): string => {
    const dotGit = path.join(cwd, '.git');
    try {
      const stat = fs.statSync(dotGit);
      if (stat.isDirectory()) return dotGit;
      if (!stat.isFile()) return dotGit;
      const text = fs.readFileSync(dotGit, 'utf8');
      const m = text.match(/gitdir:\s*(.+)\s*$/im);
      if (!m) return dotGit;
      const raw = m[1].trim();
      return path.isAbsolute(raw) ? raw : path.resolve(cwd, raw);
    } catch {
      return dotGit;
    }
  };

  const gitDir = resolveGitDir();
  const nodeWatchPaths = [
    path.join(gitDir, 'HEAD'),
    path.join(gitDir, 'logs', 'HEAD'),
    path.join(gitDir, 'index'),
    path.join(gitDir, 'packed-refs'),
    path.join(cwd, '.git', 'horsewhip', 'commit-blocked.json'),
  ];

  const nodeWatchers: fs.FSWatcher[] = [];
  for (const p of nodeWatchPaths) {
    try {
      if (fs.existsSync(p)) nodeWatchers.push(fs.watch(p, fire));
    } catch {
      /* non-fatal: polling below still works */
    }
  }
  try {
    if (fs.existsSync(path.join(gitDir, 'refs'))) {
      nodeWatchers.push(fs.watch(path.join(gitDir, 'refs'), { recursive: true }, fire));
    }
  } catch {
    /* non-fatal: recursive watch may be unsupported */
  }

  const stampOf = (p: string): string => {
    try {
      const s = fs.statSync(p);
      return `${Math.trunc(s.mtimeMs)}:${s.size}`;
    } catch {
      return '-';
    }
  };
  const fingerprint = (): string =>
    [
      stampOf(path.join(gitDir, 'HEAD')),
      stampOf(path.join(gitDir, 'logs', 'HEAD')),
      stampOf(path.join(gitDir, 'index')),
      stampOf(path.join(gitDir, 'packed-refs')),
      stampOf(path.join(cwd, '.git', 'horsewhip', 'commit-blocked.json')),
    ].join('|');
  let lastFingerprint = fingerprint();
  const pollTimer = setInterval(() => {
    const next = fingerprint();
    if (next !== lastFingerprint) {
      lastFingerprint = next;
      fire();
    }
  }, 1500);

  const watchers = patterns.map((pattern) => {
    const w = vscode.workspace.createFileSystemWatcher(pattern);
    w.onDidChange(fire);
    w.onDidCreate(fire);
    return w;
  });

  return vscode.Disposable.from(
    ...watchers,
    new vscode.Disposable(() => {
      if (timer) clearTimeout(timer);
      clearInterval(pollTimer);
      for (const w of nodeWatchers) {
        try {
          w.close();
        } catch {
          /* ignore */
        }
      }
    }),
  );
}
