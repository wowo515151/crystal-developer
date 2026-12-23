import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { projectPublicWorkbenchPacks } from './public-workbench-pack-projection.mjs';
import { assertPublicElectronicInventory } from './public-electronic-rights-projection.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

// Checks the actual pre-metadata site inventory. Other builder-specific
// staging and rights checks remain necessary for the generated runtime assets.
export function checkPublicSiteInventory({ root, files, sourceRoot = process.cwd() }) {
  const byPath = new Map(files.map(file => [file.path, file]));
  assert.equal(byPath.size, files.length);
  for (const file of files) {
    assert.ok(!/(?:^|\/)(?:\.env[^/]*|private|secrets|node_modules|[^/]*\.(?:pem|key))$/iu.test(file.path));
    assert.ok(!/gansu[^/]*\.(?:wasm|zip|gz)$|\/gansu-runtime\//iu.test(file.path), 'held GANSU runtime is forbidden');
  }
  const readJson = relative => JSON.parse(readFileSync(path.join(root, ...relative.split('/')), 'utf8'));
  const packs = projectPublicWorkbenchPacks(path.join(sourceRoot, 'apps/web/public/data-packs'));
  const actualPacks = files.filter(file => file.path.startsWith('data-packs/'));
  assert.equal(actualPacks.length, packs.length);
  for (const pack of packs) {
    const actual = byPath.get(`data-packs/${pack.path}`);
    assert.ok(actual); assert.equal(actual.bytes, pack.bytes); assert.equal(actual.sha256, pack.sha256);
  }
  const manifest = readJson('dataviewer/orbitals/library.json');
  assertPublicElectronicInventory(manifest);
  assert.equal(manifest.datasets.length, 101);
  assert.equal(manifest.datasets.reduce((sum, dataset) => sum + dataset.fields.length, 0), 9338);
  const historical = JSON.parse(readFileSync(path.join(sourceRoot, 'electronic-pipeline/fixtures/baseline-728871/library.json'), 'utf8'));
  const heldHashes = new Set(historical.datasets.filter(dataset => dataset.id !== 'materials-cloud-al-neutral')
    .flatMap(dataset => dataset.fields.map(field => field.sha256)));
  assert.ok(files.every(file => !heldHashes.has(file.sha256)), 'held electronic payload found in site');
  const original = readJson('asset-inventory.json');
  for (const entry of original.files) {
    const actual = byPath.get(entry.path === 'index.html' ? 'workbench.html' : entry.path);
    assert.ok(actual, `missing original workbench file ${entry.path}`);
    assert.equal(actual.bytes, entry.bytes); assert.equal(actual.sha256, entry.sha256);
  }
  const notices = readJson('third-party/notices.json');
  for (const component of notices.components.filter(item => item.role === 'observed-browser-bundle')) {
    assert.ok(component.licenses.length, `missing browser license text for ${component.name}`);
    for (const license of component.licenses) {
      const actual = byPath.get(license.path);
      assert.ok(actual, `missing license ${license.path}`);
      assert.equal(actual.bytes, license.bytes); assert.equal(actual.sha256, license.sha256);
    }
  }
  return { files: files.length, bytes: files.reduce((sum, file) => sum + file.bytes, 0),
    packFiles: packs.length, electronicDatasets: 101, electronicFields: 9338,
    scope: 'pack closure, electronic withholding, workbench inventory and bundled license linkage',
    inventorySHA256: sha(JSON.stringify(files)) };
}
