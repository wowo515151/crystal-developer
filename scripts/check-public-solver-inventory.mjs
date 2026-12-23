import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

// Staging receipts originate in the existing pinned, licensed acquisition
// paths. Require exact closure, including notices, rather than trusting an
// extension or merely excluding known held engines.
export function publicSolverReceipts(stages) {
  return [
    ...stages.selectedSolverAssets.gpuJs.files,
    ...stages.highsLPAssets.files.map(file => ({ ...file, path: 'dataviewer/solvers/adapters/highs-runtime/' + file.name })),
    ...stages.webgpuMdAssets.publishedFiles,
    ...stages.solverPackages.packages.flatMap(pkg => pkg.files.map(file => ({ ...file, path: file.publishedPath }))),
    { path: 'assets/solvers/packages.json', bytes: Buffer.byteLength(JSON.stringify(stages.solverPackages, null, 2) + '\n'),
      sha256: sha(JSON.stringify(stages.solverPackages, null, 2) + '\n') },
    ...stages.qftRuntime.modules, stages.qftRuntime.license, stages.qftRuntime.manifest,
    ...stages.publicSolverRuntimes.files,
  ];
}
export function checkPublicSolverInventory(files, stages) {
  const expected = publicSolverReceipts(stages);
  const actual = files.filter(file => file.path.startsWith('assets/solvers/')
    || file.path.startsWith('dataviewer/solvers/adapters/gpujs-runtime/')
    || file.path.startsWith('dataviewer/solvers/adapters/highs-runtime/'));
  const actualByPath = new Map(actual.map(file => [file.path, file]));
  assert.equal(actualByPath.size, actual.length);
  assert.equal(new Set(expected.map(file => file.path)).size, expected.length);
  assert.equal(actual.length, expected.length, 'unclassified or missing staged solver asset');
  for (const file of expected) {
    const emitted = actualByPath.get(file.path);
    assert.ok(emitted, `missing staged asset ${file.path}`);
    assert.equal(emitted.bytes, file.bytes);
    assert.equal(emitted.sha256, file.sha256);
  }
  return { files: actual.length, bytes: actual.reduce((sum, file) => sum + file.bytes, 0),
    scope: 'Exact staged solver receipts, including their retained notices and source packets' };
}
