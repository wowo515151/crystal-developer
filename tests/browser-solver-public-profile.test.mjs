import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assertPublicSolverRelease, OMITTED_CHECKS, usePublicSolverProfile, WITHHELD_IDS } from '../scripts/browser-solver-public-profile.mjs';
import { projectPublicSolverCatalogue } from '../scripts/project-public-solver-catalogue.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const sha = 'a'.repeat(40);
const env = { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Linux',
  GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REPOSITORY: 'wowo515151/crystal-developer',
  GITHUB_REF: 'refs/heads/main', GITHUB_WORKFLOW_REF: 'wowo515151/crystal-developer/.github/workflows/dataviewer-public-full-verify.yml@refs/heads/main',
  PUBLIC_PROFILE_VERIFY: 'true', DATAVIEWER_PUBLIC_RIGHTS_PROFILE: 'al-only-v1',
  HOSTED_EXECUTION_AUTHORIZED: 'true', GITHUB_SHA: sha, EXPECTED_SOURCE_COMMIT: sha };

test('public solver qualification requires the exact hosted profile identity', () => {
  assert.equal(usePublicSolverProfile({}), false);
  assert.equal(usePublicSolverProfile(env), true);
  for (const change of [{ DATAVIEWER_PUBLIC_RIGHTS_PROFILE: 'other' }, { RUNNER_ENVIRONMENT: 'self-hosted' },
    { EXPECTED_SOURCE_COMMIT: 'b'.repeat(40) }, { CAMPAIGN_DEPLOYMENT_HOLD: 'true' }, { PUBLIC_PROFILE_VERIFY: 'false' }]) {
    assert.throws(() => usePublicSolverProfile({ ...env, ...change }));
  }
});

test('public solver qualification binds the actual projected catalogue, runtime closure and availability', () => {
  const source = JSON.parse(readFileSync('dataviewer/solvers/catalogue.json', 'utf8'));
  const { catalogue } = projectPublicSolverCatalogue(source);
  const catalogueBytes = Buffer.from(JSON.stringify(catalogue, null, 2) + '\n');
  const availabilityBytes = Buffer.from(`export const WITHHELD_PUBLIC_SOLVERS = Object.freeze(${JSON.stringify(WITHHELD_IDS)});\n`);
  const runtimeBytes = Buffer.from('synthetic runtime inventory fixture');
  const runtimeFile = { engine: 'nmajs', path: 'assets/solvers/nmajs/example', bytes: runtimeBytes.length, sha256: hash(runtimeBytes) };
  const release = { source: { commit: sha },
    solverCatalogue: { path: 'dataviewer/solvers/catalogue.json', sha256: hash(catalogueBytes),
      candidateCount: 30, implementedCount: 19, researchOnlyCount: 0, skippedCount: 11 },
    browserSolverPackages: { publicSolverRuntimes: { sourceCommit: sha, engines: ['nmajs', 'openmm', 'lammps'],
      files: [runtimeFile] } } };
  const releaseBytes = Buffer.from(JSON.stringify(release));
  const inventory = { source: { commit: sha }, release: 'site-release.json', files: [
    ['site-release.json', releaseBytes], ['dataviewer/solvers/catalogue.json', catalogueBytes],
    ['dataviewer/solvers/public-runtime-availability.mjs', availabilityBytes],
  ].map(([path, bytes]) => ({ path, bytes: bytes.length, sha256: hash(bytes) })).concat(runtimeFile) };
  const input = { releaseBytes, catalogueBytes, availabilityBytes, inventory, sourceCommit: sha };
  assert.equal(assertPublicSolverRelease(input).active, 19);
  assert.throws(() => assertPublicSolverRelease({ ...input, catalogueBytes: Buffer.from('{}') }));
  assert.throws(() => assertPublicSolverRelease({ ...input, availabilityBytes: Buffer.from('') }));
  const polluted = structuredClone(inventory);
  polluted.files.push({ path: 'assets/solvers/molstar-5.13.0/runtime.js' });
  assert.throws(() => assertPublicSolverRelease({ ...input, inventory: polluted }));
  const wrongRelease = structuredClone(release);
  wrongRelease.browserSolverPackages.publicSolverRuntimes.engines.push('webgpuQ');
  assert.throws(() => assertPublicSolverRelease({ ...input, releaseBytes: Buffer.from(JSON.stringify(wrongRelease)) }));
  assert.equal(OMITTED_CHECKS.length, 6);
  assert.equal(new Set(OMITTED_CHECKS).size, 6);
});

test('published numerical qualification follows the bound Pages release', () => {
  const workflow = readFileSync(new URL('../.github/workflows/dataviewer-pages.yml', import.meta.url), 'utf8');
  const deployed = workflow.slice(workflow.indexOf('  verify-deployed:'));
  assert.ok(deployed.indexOf('PAGES_URL: https://wowo515151.github.io/crystal-developer/') >= 0);
  assert.match(deployed, /EXPECTED_SITE_RELEASE_SHA256: \$\{\{ needs\.build-and-test\.outputs\.site_release_sha256 \}\}/u);
  assert.match(deployed, /EXPECTED_SITE_INVENTORY_SHA256: \$\{\{ needs\.build-and-test\.outputs\.site_inventory_sha256 \}\}/u);
  assert.match(deployed, /Qualify admitted solver routes on the published site\s+run: node scripts\/check-browser-solvers\.mjs/u);
  assert.match(deployed, /dataviewer-evidence\/solver-browser\.json/u);
  const checker = readFileSync(new URL('../scripts/check-browser-solvers.mjs', import.meta.url), 'utf8');
  assert.match(checker, /if \(BASE\) assert\.ok\(isPublicPagesProfileCheck\(process\.env\)/u);
  assert.match(checker, /EXPECTED_SITE_RELEASE_SHA256/u);
  assert.match(checker, /EXPECTED_SITE_INVENTORY_SHA256/u);
  assert.match(checker, /sha256\(bytes\), expectedDigest/u);
});
