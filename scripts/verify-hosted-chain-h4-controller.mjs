// Hosted native controller settlement only. The preinstalled Node runner executes
// one authored first-party test; no browser, provider or external runtime is used.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1', 'IDENTITY');
const profilePath = 'solver-pipeline/hosted-chain-h4-controller-native/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
check(profile.version === 1 && profile.scope === 'first-party-chain-h4-controller-settlement' &&
  /^[0-9a-f]{40}$/.test(profile.sourceBase) && profile.test === 'tests/chain-campaign-native.test.mjs' &&
  profile.files.length === 22 && profile.assets.length === 2, 'PROFILE');
const seen = new Set();
for (const item of [...profile.files, ...profile.assets]) {
  check(typeof item.path === 'string' && !item.path.includes('..') && !seen.has(item.path) &&
    /^[0-9a-f]{40}$/.test(item.gitBlob) && /^[0-9a-f]{64}$/.test(item.sha256) &&
    sha(readFileSync(item.path)) === item.sha256, 'SOURCE_PIN');
  seen.add(item.path);
}
check(profile.files.some(item => item.path === profile.test) &&
  ['packages/chains/src/chain-campaign-controller.ts','packages/chains/src/chain-campaign-coverage.ts']
    .every(path => profile.files.some(item => item.path === path)) &&
  profile.files.some(item => item.path === 'scripts/verify-hosted-chain-h4-controller.mjs'), 'CLOSURE');
const result = spawnSync(process.execPath, ['--experimental-strip-types', '--test', '--test-concurrency=1', '--test-reporter=tap', profile.test], {
  encoding: 'utf8', timeout: 60000, maxBuffer: 1024 * 1024, env: { PATH: process.env.PATH ?? '' }
});
const stdout = result.stdout ?? '';
const count = key => {
  const match = stdout.match(new RegExp('^# ' + key + ' ([0-9]+)\\s*$', 'm'));
  return match ? Number(match[1]) : null;
};
const counts = Object.fromEntries(['tests','pass','fail','cancelled','skipped','todo'].map(key => [key, count(key)]));
const report = { scope: profile.scope, sourceCommit: expected, probeId: probe, runId: process.env.GITHUB_RUN_ID,
  attempt: process.env.GITHUB_RUN_ATTEMPT, node: process.versions.node, profileSHA256: sha(readFileSync(profilePath)),
  sourceFiles: profile.files.length, assetFiles: profile.assets.length, counts, exitCode: result.status,
  timedOutOrSpawnFailed: Boolean(result.error),
  qualification: 'Native CampaignController settlement snapshots for authored synthetic rows across cancellation and local resume only; no browser, UI, acquired data or scientific qualification.' };
console.log('HOSTED_H4PC_RESULT=' + JSON.stringify(report));
if (result.error || result.status !== 0 || counts.tests !== 7 || counts.pass !== 7 || counts.fail !== 0 ||
    counts.cancelled !== 0 || counts.skipped !== 0 || counts.todo !== 0) process.exitCode = 1;
