import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { checkPublicSolverInventory } from '../scripts/check-public-solver-inventory.mjs';
import { checkPublicSiteRightsPreflight } from '../scripts/check-public-site-rights-preflight.mjs';

test('public full-site acquisition remains held when exact Molstar rights are unresolved', () => {
  assert.throws(() => checkPublicSiteRightsPreflight(), /Molstar 5[.]13[.]0 exact-module license applicability remains unreviewed/u);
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
