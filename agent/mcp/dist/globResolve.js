import * as fs from 'node:fs';
import * as path from 'node:path';
import { isDependencyOrBuildArtifact, looksLikeFilePath, normalizeScopePath } from './scopePolicy.js';
const SKIP_DIRS = new Set([
    '.git',
    'node_modules',
    'dist',
    'build',
    '.next',
    'coverage',
    'out',
    '.turbo',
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
function walkDir(root, relDir, out) {
    const abs = path.join(root, relDir);
    let entries;
    try {
        entries = fs.readdirSync(abs, { withFileTypes: true });
    }
    catch {
        return;
    }
    for (const ent of entries) {
        if (ent.name.startsWith('.') && ent.name !== '.env' && !ent.name.startsWith('.github')) {
            if (ent.isDirectory())
                continue;
        }
        const rel = relDir ? `${relDir.replace(/\/$/, '')}/${ent.name}` : ent.name;
        if (ent.isDirectory()) {
            if (SKIP_DIRS.has(ent.name))
                continue;
            walkDir(root, `${rel}/`, out);
            continue;
        }
        if (looksLikeFilePath(rel) && !isDependencyOrBuildArtifact(rel))
            out.push(rel);
    }
}
function globStarMatch(text, pattern) {
    const escaped = pattern
        .split('*')
        .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
        .join('.*');
    return new RegExp(`^${escaped}$`).test(text);
}
export function resolveOnePattern(root, raw) {
    const pattern = normalizeScopePath(raw);
    if (!pattern)
        return [];
    if (pattern.endsWith('/')) {
        const files = [];
        walkDir(root, pattern, files);
        return [...new Set(files)].sort((a, b) => a.localeCompare(b));
    }
    if (pattern.includes('*')) {
        const slash = pattern.lastIndexOf('/');
        const dir = slash >= 0 ? pattern.slice(0, slash + 1) : '';
        const globPart = slash >= 0 ? pattern.slice(slash + 1) : pattern;
        const files = [];
        walkDir(root, dir, files);
        return files
            .filter((f) => globStarMatch(f.split('/').pop() ?? f, globPart))
            .sort((a, b) => a.localeCompare(b));
    }
    const abs = path.join(root, pattern);
    if (isDependencyOrBuildArtifact(pattern))
        return [];
    if (fs.existsSync(abs) && fs.statSync(abs).isFile())
        return [pattern];
    if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
        const files = [];
        walkDir(root, `${pattern}/`, files);
        return files;
    }
    return [];
}
/** Resolve touch globs / dirs / files to workspace-relative paths. */
export function resolveTouchPatterns(root, patterns) {
    const merged = new Set();
    for (const p of patterns) {
        for (const f of resolveOnePattern(root, p))
            merged.add(f);
    }
    return [...merged].sort((a, b) => a.localeCompare(b));
}
function matchesPatterns(root, file, patterns) {
    if (!patterns.length)
        return false;
    return patterns.some((p) => resolveOnePattern(root, p).includes(file));
}
export function classifyWithRoot(root, resolved, corePatterns, edgePatterns) {
    if (!resolved.length)
        return { strict: [], warn: [] };
    if (!corePatterns.length && !edgePatterns.length) {
        return { strict: [...resolved], warn: [] };
    }
    const strict = [];
    const warn = [];
    for (const f of resolved) {
        const isCore = matchesPatterns(root, f, corePatterns);
        const isEdge = matchesPatterns(root, f, edgePatterns);
        if (isEdge && !isCore)
            warn.push(f);
        else
            strict.push(f);
    }
    return {
        strict: strict.sort((a, b) => a.localeCompare(b)),
        warn: warn.sort((a, b) => a.localeCompare(b)),
    };
}
export function buildIntentPartition(root, task, touch, core, edge) {
    const resolved = resolveTouchPatterns(root, touch);
    const { strict, warn } = classifyWithRoot(root, resolved, core, edge);
    const summary = resolved.length === 0
        ? '未解析到任何文件，请检查 touch 路径'
        : `已解析 ${resolved.length} 个文件：核心 ${strict.length} 个，边缘 ${warn.length} 个`;
    return { task, touch, resolved, strict, warn, summary };
}
