// Hosted-only qualification of the declared synthetic Chain E/D/F and hub paths.
// The original E workflow filename is retained for its pinned history.
// No package installation, solver acquisition, or external runtime is involved.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const cohort = process.env.COHORT ?? 'E';
const profiles = {
  E: { path: 'solver-pipeline/hosted-chain-e/profile.json', scope: 'first-party-chain-e-native-geometry', test: 'tests/chain-e-native.test.mjs', files: 13 },
  D: { path: 'solver-pipeline/hosted-chain-d/profile.json', scope: 'first-party-chain-d-native-gnm', test: 'tests/chain-d-native.test.mjs', files: 12 },
  HUB: { path: 'solver-pipeline/hosted-research-hub/profile.json', scope: 'first-party-research-hub-native-staging', test: 'tests/research-hub.test.mjs', files: 27, assets: 32 },
  F: { path: 'solver-pipeline/hosted-chain-f/profile.json', scope: 'first-party-chain-f-native-conditional-cost', test: 'tests/chain-f-native.test.mjs', files: 38, assets: 8 },
  FUI: { path: 'solver-pipeline/hosted-f-hub/profile.json', scope: 'first-party-chain-f-hub-controller', test: 'tests/chain-f-controller.test.mjs',
    tests: ['tests/chain-f-controller.test.mjs', 'tests/research-hub.test.mjs'], files: 60, assets: 42, expectedTests: 6 },
  ASEL: { path: 'solver-pipeline/hosted-a-selected/profile.json', scope: 'first-party-chain-a-selected-cohort',
    test: 'tests/chain-a-selected-cohort.test.mjs', files: 22, assets: 0 }
};
if (!Object.hasOwn(profiles, cohort)) throw new Error('Unknown hosted cohort');
const selected = profiles[cohort];
const profile = JSON.parse(readFileSync(selected.path, 'utf8'));
const expected = process.env.EXPECTED_SHA ?? '';
const probeId = process.env.PROBE_ID ?? '';
if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_REPOSITORY !== 'wowo515151/crystal-developer' ||
    !/^[0-9a-f]{40}$/.test(expected) || process.env.GITHUB_SHA !== expected ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probeId) ||
    process.env.GITHUB_RUN_ATTEMPT !== '1' || !/^[0-9]+$/.test(process.env.GITHUB_RUN_ID ?? '') ||
    process.versions.node !== profile.node || profile.version !== 1 ||
    profile.scope !== selected.scope || profile.test !== selected.test) {
  throw new Error('Hosted qualification identity mismatch');
}
if (!Array.isArray(profile.files) || profile.files.length !== selected.files) throw new Error('Unexpected source inventory');
if (selected.tests && JSON.stringify(profile.tests) !== JSON.stringify(selected.tests)) throw new Error('Unexpected test bundle');
const paths = new Set();
if (selected.assets !== undefined && (!Array.isArray(profile.assets) || profile.assets.length !== selected.assets)) {
  throw new Error('Unexpected fixed-route asset inventory');
}
for (const file of [...profile.files, ...(selected.assets === undefined ? [] : profile.assets)]) {
  if (!/^[A-Za-z0-9_./-]+$/.test(file.path) || file.path.startsWith('/') ||
      file.path.split('/').includes('..') || paths.has(file.path) ||
      !/^[0-9a-f]{40}$/.test(file.gitBlob) || !/^[0-9a-f]{64}$/.test(file.sha256) ||
      sha256(readFileSync(file.path)) !== file.sha256) throw new Error('Source inventory mismatch');
  paths.add(file.path);
}
if (!profile.files.some(file => file.path === profile.test)) throw new Error('Test absent from inventory');
const result = spawnSync(process.execPath, ['--experimental-strip-types', '--test', '--test-concurrency=1', '--test-reporter=tap',
  ...(selected.tests ?? [profile.test])], {
  encoding: 'utf8', timeout: 60000, maxBuffer: 1024 * 1024,
  // Do not inherit optional artifact destinations or runtime injection options.
  env: { PATH: process.env.PATH ?? '' }
});
const stdout = result.stdout ?? '';
const count = key => {
  const match = stdout.match(new RegExp('^# ' + key + ' ([0-9]+)\\s*$', 'm'));
  return match ? Number(match[1]) : null;
};
const counts = Object.fromEntries(['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'].map(key => [key, count(key)]));
const report = {
  scope: profile.scope, probeId, sourceCommit: expected, sourceBase: profile.sourceBase,
  runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
  node: process.versions.node, profileSHA256: sha256(readFileSync(selected.path)),
  sourceFiles: profile.files.length, ...(selected.assets === undefined ? {} : { assetFiles: selected.assets }),
  counts, exitCode: result.status, signal: result.signal,
  timedOutOrSpawnFailed: Boolean(result.error),
  qualification: cohort === 'E'
    ? 'synthetic mathematical native geometry only; no physical or browser qualification'
    : cohort === 'D' ? 'synthetic unweighted GNM relative modes only; no physical dynamics or browser qualification'
    : cohort === 'HUB' ? 'synthetic loopback hub staging and fixed-route module delivery only; no browser or provider qualification'
    : cohort === 'F' ? 'declared synthetic route, flow and conditional cost only; no physical or market qualification'
    : cohort === 'FUI' ? 'synthetic Chain F controller and loopback hub integration only; no browser or market qualification'
    : 'authored synthetic selected-cohort capture and inert evidence only; no live provider or chemical qualification'
};
console.log('HOSTED_CHAIN_' + cohort + '_RESULT=' + JSON.stringify(report));
const expectedTests = selected.expectedTests ?? 4;
if (result.error || result.status !== 0 || counts.tests !== expectedTests || counts.pass !== expectedTests ||
    counts.fail !== 0 || counts.cancelled !== 0 || counts.skipped !== 0 || counts.todo !== 0) process.exitCode = 1;
