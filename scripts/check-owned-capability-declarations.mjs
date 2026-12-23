// Read-only source and manifest consistency check. No solver imports or execution.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFileSync(resolve(root, path), 'utf8').replace(/\r\n/g, '\n');
const sha = text => createHash('sha256').update(text).digest('hex');
const manifest = JSON.parse(read('scripts/owned-workbench-manifest.json'));
assert.equal(manifest.version, 1);
const modules = new Map(manifest.modules.map(item => [item.path, item.sha256]));
const workers = new Map(manifest.browserWorkers.map(item => [item.path, item.sha256]));
assert.equal(modules.size, manifest.modules.length);
assert.equal(workers.size, manifest.browserWorkers.length);

const required = [
  'apps/web/owned-workbench/pubchem-mmff94-view.mjs',
  'packages/chains/src/pubchem-mmff94-selection.ts',
  'packages/chains/src/pubchem-mmff94-study.ts',
  'packages/chains/src/pubchem-mmff94-geometry-chain.ts',
  'dataviewer/solvers/pubchem-profiles.mjs',
  'dataviewer/solvers/adapters/openchemlib-adapter.mjs',
  'dataviewer/solvers/adapters/openchemlib-single.mjs',
  'packages/data/src/orbital-source-capture.mjs',
  'apps/web/orbital-source/view.mjs',
];
for (const path of required) assert.equal(modules.get(path), sha(read(path)), path);
const worker = 'dataviewer/solvers/adapters/openchemlib-worker.mjs';
assert.equal(workers.get(worker), sha(read(worker)), worker);
for (const path of ['dataviewer/solvers/registry.mjs',
  'dataviewer/solvers/adapters/nmajs-adapter.mjs',
  'packages/chains/src/pubchem-generated-geometry-methods.ts']) {
  assert.ok(!modules.has(path), path);
}
assert.match(read('dataviewer/solvers/registry.mjs'), /id: 'nmajs-gnm'/);
assert.match(read('dataviewer/solvers/pubchem-profiles.mjs'), /id: 'openchemlib-mmff94'/);
const generated = read('packages/chains/src/pubchem-generated-geometry-methods.ts');
assert.match(generated, /id: 'relative-gnm@1', eligible: false/);
assert.match(generated, /status: 'experimental-unavailable'/);
const builder = read('scripts/build-owned-workbench.mjs');
for (const marker of ['Optional, already provisioned OCL assets', 'openchemlib.js',
  'resources.json', 'openchemlib-LICENSE.txt', 'materials-cloud-al-neutral/neutral-density.cube.gz']) {
  assert.ok(builder.includes(marker), marker);
}
console.log(JSON.stringify({ scope: 'source declarations only', pinnedModules: required.length,
  pinnedWorkers: 1, generatedGNM: 'unavailable', nmajsOwned: 'not-emitted',
  openChemLibRuntime: 'requires-provisioned-assets', alDensity: 'builder-pinned' }));
