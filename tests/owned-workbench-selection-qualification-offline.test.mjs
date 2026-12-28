import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { createSelectionFixtureReceipt, createSelectionFixtureSlice, fixtureSelection } from '../apps/web/owned-workbench/selection-qualification-data.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const buildDir = process.env.OWNED_WORKBENCH_EMITTED_BUILD;

test('committed emitted workbench bytes contain the exact selection controls and pinned inspector', t => {
  if (!buildDir) return t.skip('Set OWNED_WORKBENCH_EMITTED_BUILD to a retained emitted build directory.');
  const root = realpathSync(resolve(buildDir));
  const manifestBytes = readFileSync(resolve(root, 'workbench-build.json'));
  const manifestHash = sha256(manifestBytes);
  assert.ok([
    '95c820f0644b167dd810face4392b891c13e43b19b1129d3d6ecfacacaa8133b',
    '2ab337c355460baba25346ca07b591f31b86eeaeab03516a46b74827febbc525',
    'bf8456fc30e5230231eeb3049656c8be62a498ea95bacf6d34a1eeec8230cac6'
  ].includes(manifestHash));
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const entries = new Map(manifest.files.map(item => [item.path, item]));
  for (const path of [
    'index.html', 'apps/web/owned-workbench/band-slice-view.mjs',
    'apps/web/owned-workbench/workbench.css', 'packages/sdk/src/materials-project-bands.mjs',
    'packages/imports/src/json.js'
  ]) {
    const entry = entries.get(path);
    assert.ok(entry, `missing emitted member ${path}`);
    const bytes = readFileSync(resolve(root, path));
    assert.equal(bytes.byteLength, entry.bytes, `emitted size ${path}`);
    assert.equal(sha256(bytes), entry.sha256, `emitted digest ${path}`);
  }
  const html = readFileSync(resolve(root, 'index.html'), 'utf8');
  for (const name of ['slice', 'receipt', 'load', 'clear', 'spin', 'band', 'point', 'site', 'orbital', 'save', 'trace', 'result'])
    assert.match(html, new RegExp('data-band="' + name + '"'));
  const component = readFileSync(resolve(root, 'apps/web/owned-workbench/band-slice-view.mjs'), 'utf8');
  assert.match(component, /read\('save'\)\.href = savedURL/);
  assert.match(component, /for \(const name of axes\) read\(name\)\.addEventListener\('change',/);
  assert.match(component, /read\('trace'\)\.textContent = JSON\.stringify/);
  assert.doesNotMatch(component, /https?:\/\//);
});

test('the emitted read-only SDK inspects this fixture, reopens it, and rejects a stale repeated occurrence', async t => {
  if (!buildDir) return t.skip('Set OWNED_WORKBENCH_EMITTED_BUILD to a retained emitted build directory.');
  const root = realpathSync(resolve(buildDir));
  const modulePath = resolve(root, 'packages/sdk/src/materials-project-bands.mjs');
  const { inspectMaterialsProjectBands } = await import(pathToFileURL(modulePath).href);
  const slice = createSelectionFixtureSlice();
  const sourceText = JSON.stringify(slice);
  const receipt = createSelectionFixtureReceipt(slice, sha256(sourceText));
  const inspected = await inspectMaterialsProjectBands({ ...receipt, sourceText });
  assert.deepEqual(inspected.selection, fixtureSelection);
  assert.equal(inspected.energyEV, 9);
  assert.equal(inspected.projection.rawValue, 0.45);
  assert.equal(inspected.sourcePosition.spin, 'down');
  assert.equal(inspected.sourcePosition.bandIndex, 21);
  assert.equal(inspected.sourcePosition.kIndex, 95);
  assert.equal(inspected.sourcePosition.siteIndex, 7);
  assert.equal(inspected.sourcePosition.orbitalIndex, 3);

  const saved = { expected: { ...receipt.expected, inspectionSHA256: inspected.inspectionSHA256 },
    selection: { ...inspected.selection } };
  const reopened = await inspectMaterialsProjectBands({ ...saved, sourceText });
  assert.deepEqual(reopened.selection, saved.selection);
  assert.equal(reopened.projection.rawValue, 0.45);
  assert.equal(reopened.inspectionSHA256, inspected.inspectionSHA256);
  for (const kIndex of [0, 1]) await assert.rejects(() => inspectMaterialsProjectBands({ ...saved,
    selection: { ...saved.selection, kIndex }, sourceText }), error => error?.code === 'STALE_SELECTION');
});
