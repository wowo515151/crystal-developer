import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const check = (value, code) => { if (!value) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-chain-worker-integrity/profile.json';
const bytes = readFileSync(profilePath), profile = JSON.parse(bytes);
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1' && profile.version === 1 &&
  sha(bytes) === process.env.PROFILE_SHA256, 'IDENTITY');
check(Array.isArray(profile.files) && profile.files.length > 0 && profile.files.length <= 32, 'PROFILE');
const seen = new Set();
for (const file of profile.files) {
  check(/^(packages|dataviewer|scripts|tests)\/[A-Za-z0-9_./-]+$/.test(file.path) &&
    file.path.split('/').every(part => part && part !== '.' && part !== '..') && !seen.has(file.path) &&
    /^[0-9a-f]{64}$/.test(file.sha256) && sha(readFileSync(file.path)) === file.sha256, 'SOURCE_PIN');
  seen.add(file.path);
}
const child = spawnSync(process.execPath, ['--experimental-strip-types', '--test', '--test-reporter=tap',
  'tests/chain-worker-integrity.test.mjs'], { encoding: 'utf8', timeout: 60000, maxBuffer: 1024 * 1024 });
process.stdout.write(child.stdout ?? ''); process.stderr.write(child.stderr ?? '');
check(!child.error && !child.signal && child.status === 0, 'TEST_PROCESS');
const tap = child.stdout ?? '';
const count = label => Number(new RegExp('^# ' + label + ' (\\d+)$', 'm').exec(tap)?.[1] ?? -1);
check(count('tests') === 2 && count('pass') === 2 && count('fail') === 0 && count('cancelled') === 0 &&
  count('skipped') === 0 && count('todo') === 0, 'TEST_COUNTS');
const markers = [...tap.matchAll(/^# CHAIN_WORKER_INTEGRITY_RESULT=(.+)$/gm)];
check(markers.length === 1, 'RESULT_MARKER');
const result = JSON.parse(markers[0][1]);
const sharedMarkers = [...tap.matchAll(/^# CHAIN_SHARED_STOP_RESULT=(.+)$/gm)];
check(sharedMarkers.length === 1, 'SHARED_MARKER');
const shared = JSON.parse(sharedMarkers[0][1]);
check(shared.retainedAtCancellation && shared.runningBefore > 0 && shared.runningAfter === shared.runningBefore &&
  shared.independentSibling && shared.listenersRemoved && shared.exited, 'SHARED_RESULT');
check(result.peak === 2 && result.spawned === result.exited && result.dispatched > 0 &&
  result.healthyParity && result.independentFailure && result.cancelledArtifactsAbsent && result.subsequentParity, 'RESULT');
console.log('CHAIN_WORKER_INTEGRITY_HOSTED=' + JSON.stringify({ sourceCommit: expected, probeId: probe,
  runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT, node: process.versions.node,
  imageVersion: process.env.ImageVersion, profileSHA256: sha(bytes), files: profile.files.length,
  tests: 2, pass: 2, tapSHA256: sha(tap), result, shared,
  scope: 'Native worker exit acknowledgment and bounded concurrent synthetic graph; no browser hard-stop or full HS-04 qualification.' }));
