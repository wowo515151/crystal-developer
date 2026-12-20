import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const check = (value, code) => { if (!value) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-chain-campaign-cache/profile.json';
const profileBytes = readFileSync(profilePath), profile = JSON.parse(profileBytes);
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1' && profile.version === 1, 'IDENTITY');
check(Array.isArray(profile.files) && profile.files.length === 21, 'PROFILE');
for (const file of profile.files) {
  check(/^(packages|dataviewer|scripts|tests)\/[A-Za-z0-9_./-]+$/.test(file.path) &&
    file.path.split('/').every(part => part && part !== '.' && part !== '..') &&
    /^[0-9a-f]{64}$/.test(file.sha256) && sha(readFileSync(file.path)) === file.sha256, 'SOURCE_PIN');
}
const child = spawnSync(process.execPath, ['--experimental-strip-types', '--test', '--test-reporter=tap',
  'tests/native-chain-campaign-cache.test.mjs'], { encoding: 'utf8', timeout: 60000, maxBuffer: 1024 * 1024 });
process.stdout.write(child.stdout ?? ''); process.stderr.write(child.stderr ?? '');
check(!child.error && !child.signal && child.status === 0, 'TEST_PROCESS');
const tap = child.stdout ?? '';
const count = label => Number(new RegExp('^# ' + label + ' (\\d+)$', 'm').exec(tap)?.[1] ?? -1);
check(count('tests') === 4 && count('pass') === 4 && count('fail') === 0 && count('cancelled') === 0 &&
  count('skipped') === 0 && count('todo') === 0, 'TEST_COUNTS');
console.log('CHAIN_CAMPAIGN_CACHE_RESULT=' + JSON.stringify({ sourceCommit: expected, probeId: probe,
  runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT, node: process.versions.node,
  imageVersion: process.env.ImageVersion, profileSHA256: sha(profileBytes), files: profile.files.length,
  tests: count('tests'), pass: count('pass'), fail: count('fail'), cancelled: count('cancelled'),
  skipped: count('skipped'), todo: count('todo'), tapSHA256: sha(tap),
  scope: 'Opt-in process-local campaign cache, fixed first-party finite-point fixtures and inert project reopen. Cancellation observed between entries; no CPU preemption, browser, provider, scientific or full HS qualification.' }));
