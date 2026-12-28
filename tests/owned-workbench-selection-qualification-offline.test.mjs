import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { createSelectionFixtureReceipt, createSelectionFixtureSlice, fixtureSelection } from '../apps/web/owned-workbench/selection-qualification-data.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const buildDir = process.env.OWNED_WORKBENCH_EMITTED_BUILD;
const activeManifestSHA256 = 'bf8456fc30e5230231eeb3049656c8be62a498ea95bacf6d34a1eeec8230cac6';
const emittedClosure = new Map([
  ['packages/sdk/src/materials-project-bands.mjs', ['0241c7c2379bac29c73f6de1314d7b67deb9787b99f979e7b7ba99ba782ee3d1', 14490]],
  ['packages/contracts/src/json.js', ['5d599dd4a2b1e0007736cb9950fc5c8fb85b045ff3e1509d546f83791334bc7e', 6092]],
  ['packages/imports/src/json.js', ['04d87d5521f74db68000336a8b3e1da45c683af6290fcd29114ee7c1ec8a7c24', 6336]],
  ['packages/chains/src/sha256.js', ['ccd2ba827e130a32bb2eaa2c441b1a8de8590668224b7866b520dec43f636783', 566]]
]);

function checkedEmittedBuild() {
  const root = realpathSync(resolve(buildDir));
  const runtimeRoots = [resolve(process.cwd(), '.runtime'), resolve(process.cwd(), '..', '.runtime')]
    .filter(path => existsSync(path) && statSync(path).isDirectory()).map(path => realpathSync(path));
  assert.ok(runtimeRoots.some(runtimeRoot => {
    const buildRelative = relative(runtimeRoot, root);
    return buildRelative && buildRelative !== '..' && !buildRelative.startsWith(`..${sep}`) && !isAbsolute(buildRelative);
  }), 'emitted build must be contained in workspace .runtime');
  const manifestPath = resolve(root, 'workbench-build.json');
  const manifestStat = lstatSync(manifestPath);
  assert.ok(manifestStat.isFile() && !manifestStat.isSymbolicLink(), 'emitted manifest must be a regular non-symlink file');
  assert.equal(realpathSync(manifestPath), manifestPath, 'emitted manifest must remain in the build directory');
  const manifestBytes = readFileSync(manifestPath);
  assert.equal(sha256(manifestBytes), activeManifestSHA256, 'only the reviewed current no-OCL build is executable');
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  assert.ok(Array.isArray(manifest.files));
  assert.equal(manifest.files.length, 451, 'current emitted manifest inventory must be exact');
  const entries = new Map(manifest.files.map(item => [item.path, item]));
  assert.equal(entries.size, manifest.files.length, 'manifest paths must be unique');
  for (const [path, [expectedSHA, expectedBytes]] of emittedClosure) {
    const entry = entries.get(path);
    assert.ok(entry, `missing emitted module ${path}`);
    assert.equal(entry.sha256, expectedSHA, `reviewed manifest digest ${path}`);
    assert.equal(entry.bytes, expectedBytes, `reviewed manifest size ${path}`);
    const filePath = resolve(root, path);
    const realFilePath = realpathSync(filePath);
    const rel = relative(root, realFilePath);
    assert.ok(rel && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel), `module escapes build root: ${path}`);
    assert.equal(statSync(realFilePath).isFile(), true, `module must be a regular file: ${path}`);
    const bytes = readFileSync(realFilePath);
    assert.equal(bytes.byteLength, expectedBytes, `emitted size ${path}`);
    assert.equal(sha256(bytes), expectedSHA, `emitted digest ${path}`);
  }
  for (const path of ['solver-pipeline/hosted-owned-serving/profile.json', 'solver-pipeline/hosted-owned-boot/profile.json']) {
    const profile = JSON.parse(readFileSync(resolve(process.cwd(), path), 'utf8'));
    assert.deepEqual(profile.activeBuildVariants, ['withoutOpenChemLib']);
    assert.deepEqual(Object.keys(profile.buildManifestSHA256), ['withoutOpenChemLib']);
    assert.equal(profile.buildManifestSHA256.withoutOpenChemLib, activeManifestSHA256);
    assert.equal(profile.optionalOclMetadataProjection.profileProjectionSHA256,
      '22e0c83546f9465f312fb4709998e0d8af4914b7a7b46c9ee41cb5fb48ded6e2');
    assert.ok(!Object.values(profile.buildManifestSHA256).includes('95c820f0644b167dd810face4392b891c13e43b19b1129d3d6ecfacacaa8133b'));
    assert.ok(!Object.values(profile.buildManifestSHA256).includes('2ab337c355460baba25346ca07b591f31b86eeaeab03516a46b74827febbc525'));
  }
  return root;
}

test('committed emitted workbench bytes contain the exact selection controls and pinned inspector', t => {
  if (!buildDir) return t.skip('Set OWNED_WORKBENCH_EMITTED_BUILD to a retained emitted build directory.');
  const root = checkedEmittedBuild();
  const manifestBytes = readFileSync(resolve(root, 'workbench-build.json'));
  assert.equal(sha256(manifestBytes), activeManifestSHA256);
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
  // This complete manifest and dependency closure gate runs before any emitted module import.
  const root = checkedEmittedBuild();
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
