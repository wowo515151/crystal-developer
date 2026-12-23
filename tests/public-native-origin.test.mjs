import test from 'node:test';
import assert from 'node:assert/strict';
import { nativePublicOriginPath, assertNativePackReceipts } from '../scripts/check-public-site-inventory.mjs';
import { projectPublicWorkbenchPacks } from '../scripts/public-workbench-pack-projection.mjs';

test('native inventory leaves projected packs to their exact separate receipts', () => {
  assert.equal(nativePublicOriginPath('data-packs/index.json'), null);
  assert.equal(nativePublicOriginPath('data-packs/packs/version/manifest.json'), null);
  assert.equal(nativePublicOriginPath('index.html'), 'workbench.html');
  assert.equal(nativePublicOriginPath('assets/main.js'), 'assets/main.js');
});

test('native pack overlap requires exact independent path, size and hash receipts', () => {
  const packs = [{ path: 'index.json', bytes: 12, sha256: 'a'.repeat(64) }];
  const native = [{ path: 'data-packs/index.json', bytes: 12, sha256: 'a'.repeat(64) }];
  assert.doesNotThrow(() => assertNativePackReceipts(native, packs));
  assert.throws(() => assertNativePackReceipts([], packs));
  assert.throws(() => assertNativePackReceipts([{ ...native[0], sha256: 'b'.repeat(64) }], packs));
  assert.throws(() => assertNativePackReceipts([{ ...native[0], path: 'data-packs/unknown.json' }], packs));
  assert.throws(() => assertNativePackReceipts([...native, ...native], packs));
});

test('current projected pack receipts can be cross-checked against native inventory paths', () => {
  const packs = projectPublicWorkbenchPacks('apps/web/public/data-packs');
  const native = packs.map(pack => ({ ...pack, path: `data-packs/${pack.path}` }));
  assert.doesNotThrow(() => assertNativePackReceipts(native, packs));
  assert.throws(() => assertNativePackReceipts([...native, { ...native[0], path: 'data-packs/unreviewed.json' }], packs));
});
