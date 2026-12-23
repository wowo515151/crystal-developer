import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isPublicProfileVerification, isPublicPagesProfileCheck } from './public-profile-verification-identity.mjs';
import { projectPublicSolverCatalogue } from './project-public-solver-catalogue.mjs';

export const WITHHELD_IDS = Object.freeze(['molstar-tmalign', 'webgpu-q-cpu-h2']);
export const OMITTED_CHECKS = Object.freeze([
  'published-webgpu-q-manifest-binds-cpu-bundle-and-original-notices',
  'webgpu-q-cpu-h2-reference-decomposition-script-parity-changed-geometry-and-scope-error',
  'webgpu-q-worker-cancellation-and-clear',
  'molstar-tmalign-exact-assets-present-on-same-origin',
  'molstar-tmalign-1crn-known-rigid-motion-human-script-numeric-and-ca-overlay',
  'molstar-tmalign-explicitly-synthetic-four-point-self-control',
]);

export function usePublicSolverProfile(env) {
  if (env.DATAVIEWER_PUBLIC_RIGHTS_PROFILE === undefined) return false;
  assert.equal(env.DATAVIEWER_PUBLIC_RIGHTS_PROFILE, 'al-only-v1');
  assert.ok(isPublicProfileVerification(env) || isPublicPagesProfileCheck(env), 'exact hosted profile identity required');
  return true;
}

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

// Compare the actual emitted catalogue with the source projection and bind the
// availability module and runtime closure to the same release inventory.
export function assertPublicSolverRelease({ releaseBytes, catalogueBytes, availabilityBytes, inventory, sourceCommit, root = process.cwd() }) {
  const release = JSON.parse(releaseBytes.toString('utf8'));
  assert.equal(release.source?.commit, sourceCommit);
  assert.equal(inventory.source?.commit, sourceCommit);
  assert.equal(inventory.release, 'site-release.json');
  const source = JSON.parse(readFileSync(new URL('../dataviewer/solvers/catalogue.json', import.meta.url), 'utf8'));
  const { catalogue, withheld } = projectPublicSolverCatalogue(source, root);
  assert.deepEqual(withheld.map(item => item.id), WITHHELD_IDS);
  assert.ok(catalogueBytes.equals(Buffer.from(JSON.stringify(catalogue, null, 2) + '\n')), 'emitted catalogue differs from the exact source projection');
  const availability = `export const WITHHELD_PUBLIC_SOLVERS = Object.freeze(${JSON.stringify(WITHHELD_IDS)});\n`;
  assert.ok(availabilityBytes.equals(Buffer.from(availability)), 'emitted availability module differs from the exact withheld IDs');
  assert.equal(release.solverCatalogue?.path, 'dataviewer/solvers/catalogue.json');
  assert.equal(release.solverCatalogue.sha256, hash(catalogueBytes));
  assert.deepEqual([release.solverCatalogue.candidateCount, release.solverCatalogue.implementedCount,
    release.solverCatalogue.researchOnlyCount, release.solverCatalogue.skippedCount], [30, 19, 0, 11]);
  assert.equal(release.browserSolverPackages?.publicSolverRuntimes?.sourceCommit, sourceCommit);
  const runtimes = release.browserSolverPackages.publicSolverRuntimes;
  assert.deepEqual(runtimes.engines, ['nmajs', 'openmm', 'lammps']);
  assert.ok(Array.isArray(runtimes.files) && runtimes.files.length > 0);
  assert.ok(runtimes.files.every(file => runtimes.engines.includes(file.engine)));
  assert.ok(Array.isArray(inventory.files));
  for (const [path, bytes] of [['site-release.json', releaseBytes], ['dataviewer/solvers/catalogue.json', catalogueBytes],
    ['dataviewer/solvers/public-runtime-availability.mjs', availabilityBytes]]) {
    const records = inventory.files.filter(file => file.path === path);
    assert.equal(records.length, 1);
    assert.equal(records[0].bytes, bytes.length);
    assert.equal(records[0].sha256, hash(bytes));
  }
  for (const file of runtimes.files) {
    const records = inventory.files.filter(item => item.path === file.path);
    assert.equal(records.length, 1, file.path);
    assert.equal(records[0].bytes, file.bytes, file.path);
    assert.equal(records[0].sha256, file.sha256, file.path);
  }
  for (const item of withheld) {
    assert.ok(!inventory.files.some(file => file.path === item.directory || file.path.startsWith(item.directory + '/')),
      `${item.id} runtime must be absent`);
  }
  return { profile: catalogue.publicRightsProfile, active: 19,
    activeIds: catalogue.candidates.filter(item => item.implementationStatus === 'implemented').map(item => item.id),
    withheld: withheld.map(item => ({ ...item })),
    catalogueSHA256: hash(catalogueBytes) };
}
