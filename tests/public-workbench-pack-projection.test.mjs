import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { projectPublicWorkbenchPacks } from '../scripts/public-workbench-pack-projection.mjs';

test('public workbench packs contain only exact indexed, rights-bound files', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'crystal-public-packs-'));
  try {
    const files = projectPublicWorkbenchPacks(path.resolve('apps/web/public/data-packs'), root);
    assert.equal(files.length, 24);
    assert.equal(readdirSync(path.join(root, 'packs')).length, 2);
    assert.ok(files.every(file => !file.path.includes('4554ea09') && !file.path.includes('36016a52')));
    assert.ok(files.every(file => file.bytes > 0 && /^[a-f0-9]{64}$/u.test(file.sha256)));
  } finally {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('crystal-public-packs-'));
    rmSync(root, { recursive: true, force: true });
  }
});
