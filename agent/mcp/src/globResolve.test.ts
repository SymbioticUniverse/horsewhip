import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { buildIntentPartition, resolveTouchPatterns } from './globResolve.js';

describe('globResolve', () => {
  it('resolves directory touch to files', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hw-glob-'));
    const dir = path.join(root, 'pkg', 'src');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'a.ts'), 'export const a = 1;\n');
    fs.writeFileSync(path.join(dir, 'b.ts'), 'export const b = 2;\n');
    fs.mkdirSync(path.join(root, 'pkg', 'dist'), { recursive: true });
    fs.writeFileSync(path.join(root, 'pkg', 'dist', 'a.js'), 'export const a = 1;\n');
    fs.mkdirSync(path.join(root, 'pkg', 'node_modules', 'typescript'), { recursive: true });
    fs.writeFileSync(path.join(root, 'pkg', 'node_modules', 'typescript', 'package.json'), '{}\n');
    fs.writeFileSync(path.join(root, 'pkg', 'package-lock.json'), '{}\n');
    fs.mkdirSync(path.join(root, 'pkg', '.dart_tool'), { recursive: true });
    fs.writeFileSync(path.join(root, 'pkg', '.dart_tool', 'generated.dart'), 'void generated() {}\n');
    fs.mkdirSync(path.join(root, 'pkg', 'vendor'), { recursive: true });
    fs.writeFileSync(path.join(root, 'pkg', 'vendor', 'generated.php'), '<?php\n');
    fs.mkdirSync(path.join(root, '.git'));
    fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n');

    const files = resolveTouchPatterns(root, ['pkg/']);
    assert.deepEqual(files, ['pkg/src/a.ts', 'pkg/src/b.ts']);

    const part = buildIntentPartition(root, 'test task', ['pkg/src/'], ['pkg/src/a.ts'], ['pkg/src/b.ts']);
    assert.equal(part.strict.length, 1);
    assert.equal(part.warn.length, 1);
    fs.rmSync(root, { recursive: true, force: true });
  });
});
