import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { checkPublicSolverInventory } from '../scripts/check-public-solver-inventory.mjs';
import { checkPublicSiteRightsPreflight } from '../scripts/check-public-site-rights-preflight.mjs';
import { projectPublicSolverCatalogue } from '../scripts/project-public-solver-catalogue.mjs';
import { readFileSync } from 'node:fs';

test('unresolved Molstar rights produce an exact public omission without changing historical evidence', () => {
  const withheld = checkPublicSiteRightsPreflight();
  assert.deepEqual([withheld.id, withheld.engine, withheld.directory],
    ['molstar-tmalign', 'molstar', 'assets/solvers/molstar-5.13.0']);
  const source = JSON.parse(readFileSync('dataviewer/solvers/catalogue.json', 'utf8'));
  const original = structuredClone(source);
  const { catalogue } = projectPublicSolverCatalogue(source);
  assert.deepEqual(source, original);
  assert.deepEqual(catalogue.withheldPublicSolvers, ['molstar-tmalign', 'webgpu-q-cpu-h2']);
  assert.equal(catalogue.candidates.filter(item => item.implementationStatus === 'implemented').length, 19);
  assert.equal(catalogue.candidates.filter(item => item.implementationStatus === 'skipped').length, 11);
  const changed = catalogue.candidates.find(item => item.id === withheld.id);
  assert.equal(changed.implementationStatus, 'skipped');
  assert.match(changed.reason, /license applicability remains unreviewed.*No replacement/u);
  assert.equal(catalogue.candidates.find(item => item.id === 'webgpu-q-cpu-h2').implementationStatus, 'skipped');
  assert.deepEqual(catalogue.candidates.filter(item => !catalogue.withheldPublicSolvers.includes(item.id)),
    source.candidates.filter(item => !catalogue.withheldPublicSolvers.includes(item.id)));
  assert.deepEqual(catalogue.archivedCandidates, source.archivedCandidates);
  const missing = structuredClone(source);
  missing.candidates = missing.candidates.filter(item => item.id !== withheld.id);
  assert.throws(() => projectPublicSolverCatalogue(missing));
});

test('staged solver closure rejects extra, missing and changed files', () => {
  const hash = value => createHash('sha256').update(value).digest('hex');
  const entry = path => ({ path, bytes: 1, sha256: hash('x') });
  const gpu = entry('dataviewer/solvers/adapters/gpujs-runtime/gpu-browser.min.js');
  const highs = entry('dataviewer/solvers/adapters/highs-runtime/LICENSE.txt');
  const qft = entry('assets/solvers/qft/module.js'), license = entry('assets/solvers/qft/LICENSE');
  const manifest = entry('assets/solvers/qft/runtime-manifest.json');
  const packages = { packages: [] };
  const encoded = JSON.stringify(packages, null, 2) + '\n';
  const packageIndex = { path: 'assets/solvers/packages.json', bytes: Buffer.byteLength(encoded), sha256: hash(encoded) };
  const stages = { selectedSolverAssets: { gpuJs: { files: [gpu] } },
    highsLPAssets: { files: [{ ...highs, name: 'LICENSE.txt' }] }, webgpuMdAssets: { publishedFiles: [] },
    solverPackages: packages, qftRuntime: { modules: [qft], license, manifest }, publicSolverRuntimes: { files: [] } };
  const files = [gpu, highs, qft, license, manifest, packageIndex];
  assert.equal(checkPublicSolverInventory(files, stages).files, 6);
  assert.throws(() => checkPublicSolverInventory([...files, entry('assets/solvers/unknown.js')], stages));
  assert.throws(() => checkPublicSolverInventory(files.slice(1), stages));
  assert.throws(() => checkPublicSolverInventory(files.map(file => file === qft ? { ...file, sha256: hash('y') } : file), stages));
});
