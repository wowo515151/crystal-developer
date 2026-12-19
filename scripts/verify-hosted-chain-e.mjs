// Hosted-only qualification of the declared synthetic Chain E native path.
// No package installation, solver acquisition, or external runtime is involved.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const profile = JSON.parse(readFileSync('solver-pipeline/hosted-chain-e/profile.json', 'utf8'));
const expected = process.env.EXPECTED_SHA ?? '';
const probeId = process.env.PROBE_ID ?? '';
if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_REPOSITORY !== 'wowo515151/crystal-developer' ||
    !/^[0-9a-f]{40}$/.test(expected) || process.env.GITHUB_SHA !== expected ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probeId) ||
    process.env.GITHUB_RUN_ATTEMPT !== '1' || !/^[0-9]+$/.test(process.env.GITHUB_RUN_ID ?? '') ||
    process.versions.node !== profile.node || profile.version !== 1 ||
    profile.scope !== 'first-party-chain-e-native-geometry' || profile.test !== 'tests/chain-e-native.test.mjs') {
  throw new Error('Hosted qualification identity mismatch');
}
if (!Array.isArray(profile.files) || profile.files.length !== 13) throw new Error('Unexpected source inventory');
const paths = new Set();
for (const file of profile.files) {
  if (!/^[A-Za-z0-9_./-]+$/.test(file.path) || file.path.startsWith('/') ||
      file.path.split('/').includes('..') || paths.has(file.path) ||
      !/^[0-9a-f]{40}$/.test(file.gitBlob) || !/^[0-9a-f]{64}$/.test(file.sha256) ||
      sha256(readFileSync(file.path)) !== file.sha256) throw new Error('Source inventory mismatch');
  paths.add(file.path);
}
if (!paths.has(profile.test)) throw new Error('Test absent from inventory');
const result = spawnSync(process.execPath, ['--experimental-strip-types', '--test', '--test-reporter=tap', profile.test], {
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
  node: process.versions.node, profileSHA256: sha256(readFileSync('solver-pipeline/hosted-chain-e/profile.json')),
  sourceFiles: paths.size, counts, exitCode: result.status, signal: result.signal,
  timedOutOrSpawnFailed: Boolean(result.error),
  qualification: 'synthetic mathematical native geometry only; no physical or browser qualification'
};
console.log('HOSTED_CHAIN_E_RESULT=' + JSON.stringify(report));
if (result.error || result.status !== 0 || counts.tests !== 4 || counts.pass !== 4 ||
    counts.fail !== 0 || counts.cancelled !== 0 || counts.skipped !== 0 || counts.todo !== 0) process.exitCode = 1;
