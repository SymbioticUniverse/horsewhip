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
        fs.mkdirSync(path.join(root, '.git'));
        fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n');
        const files = resolveTouchPatterns(root, ['pkg/src/']);
        assert.deepEqual(files, ['pkg/src/a.ts', 'pkg/src/b.ts']);
        const part = buildIntentPartition(root, 'test task', ['pkg/src/'], ['pkg/src/a.ts'], ['pkg/src/b.ts']);
        assert.equal(part.strict.length, 1);
        assert.equal(part.warn.length, 1);
        fs.rmSync(root, { recursive: true, force: true });
    });
});
