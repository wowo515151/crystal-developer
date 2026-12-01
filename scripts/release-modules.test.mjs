import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { describeModuleChunk, verifyWrittenModuleChunk, productionModuleInventory } from './release-modules.mjs';

const root = '/approved/workspace';
const lock = { packages: { '': {}, 'node_modules/decimal.js': {}, 'node_modules/@jitl/quickjs': {} } };
const chunk = { type: 'chunk', fileName: 'assets/native.js', code: 'FIRST_PARTY_TEST_LITERAL', isEntry: true, imports: [], dynamicImports: [],
  modules: { '/approved/workspace/apps/headless/src/native.ts': { renderedLength: 20, code: 'WITHHELD_MODULE_BODY' },
    '/approved/workspace/node_modules/decimal.js/decimal.mjs': { renderedLength: 30, code: 'WITHHELD_DEPENDENCY_BODY' } } };
test('actual module identities/packages are retained without any module/chunk source body', () => {
  const receipt = describeModuleChunk(chunk, { lane: 'main', root, lock });
  assert.equal(receipt.modules.length, 2);
  assert.equal(receipt.modules[1].packageName, 'decimal.js');
  assert.equal(receipt.modules[0].path, 'apps/headless/src/native.ts');
  assert.ok(!JSON.stringify(receipt).includes('WITHHELD') && !JSON.stringify(receipt).includes(chunk.code));
});
test('unreviewed dependencies cannot be labeled as accepted bundle members', () => {
  const unreviewed = { ...chunk, modules: { '/approved/workspace/node_modules/unreviewed/index.js': { renderedLength: 1 } } };
  assert.throws(() => describeModuleChunk(unreviewed, { lane: 'main', root, lock }));
});
test('written byte identity rather than a similar filename binds final module proof', () => {
  const receipt = describeModuleChunk(chunk, { lane: 'worker', root, lock });
  const hash = createHash('sha256').update(chunk.code).digest('hex');
  const files = [{ path: 'assets/renamed-worker.js', sha256: hash, bytes: chunk.code.length }];
  const verified = verifyWrittenModuleChunk(receipt, files);
  assert.equal(verified.writtenFiles[0].path, 'assets/renamed-worker.js');
  assert.throws(() => verifyWrittenModuleChunk(receipt, [{ path: receipt.file, sha256: '0'.repeat(64), bytes: chunk.code.length }]));
  const document = productionModuleInventory({ source: { commit: 'a'.repeat(40) }, releaseId: 'test:modules', records: [receipt], writtenFiles: files });
  assert.equal(document.kind, 'production-release-module-inventory');
  assert.equal(document.chunks[0].writtenFiles[0].sha256, hash);
});
