// Hosted-only fixed first-party synthetic ZT cohort. No installs or external services.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const profile = JSON.parse(readFileSync('solver-pipeline/hosted-chain-ceramic/profile.json', 'utf8'));
const expected = process.env.EXPECTED_SHA ?? '';
const probe = process.env.PROBE_ID ?? '';
function requireCheck(value) { if (!value) throw new Error('Hosted ceramic identity or inventory mismatch'); }
requireCheck(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[a-f0-9]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[a-f0-9-]{36}$/.test(probe) && process.env.GITHUB_RUN_ATTEMPT === '1' &&
  /^[0-9]+$/.test(process.env.GITHUB_RUN_ID ?? '') && process.versions.node === '24.22.3' &&
  profile.version === 1 && profile.scope === 'first-party-synthetic-ceramic-handoff' && profile.files.length === 12);
const paths = new Set();
for (const file of profile.files) {
  requireCheck(/^(packages|tests|scripts)\/[A-Za-z0-9_./-]+$/.test(file.path) && !file.path.includes('..') &&
    !paths.has(file.path) && /^[a-f0-9]{40}$/.test(file.gitBlob) && /^[a-f0-9]{64}$/.test(file.sha256) &&
    hash(readFileSync(file.path)) === file.sha256);
  paths.add(file.path);
}
requireCheck(paths.has('tests/chain-ceramic-native.test.mjs') && paths.has('scripts/verify-hosted-chain-ceramic.mjs'));
const result = spawnSync(process.execPath, ['--experimental-strip-types', '--test', '--test-concurrency=1',
  '--test-reporter=tap', 'tests/chain-ceramic-native.test.mjs'], {
  encoding: 'utf8', timeout: 60000, maxBuffer: 1024 * 1024, env: { PATH: process.env.PATH ?? '' },
});
const counts = Object.fromEntries(['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'].map(key => {
  const match = (result.stdout ?? '').match(new RegExp('^# ' + key + ' ([0-9]+)\\s*$', 'm'));
  return [key, match ? Number(match[1]) : null];
}));
const success = result.status === 0 && counts.tests === 3 && counts.pass === 3 &&
  ['fail', 'cancelled', 'skipped', 'todo'].every(key => counts[key] === 0);
// Keep diagnostics bounded without emitting inputs, source excerpts or arbitrary stderr.
const failures = success ? [] : (result.stdout ?? '').split('\n')
  .filter(line => /^(not ok |  (?:code|failureType|name): )/.test(line)).slice(0, 12).map(line => line.slice(0, 160));
console.log('CRYSTAL_CERAMIC_RESULT ' + JSON.stringify({ expected, probe, run: process.env.GITHUB_RUN_ID,
  scope: profile.scope, profileSHA256: hash(readFileSync('solver-pipeline/hosted-chain-ceramic/profile.json')),
  files: paths.size, counts, success, failures, processStatus: result.status,
  scopeLimit: 'synthetic declared-input algebra only; no model, strength or material qualification' }));
if (!success) process.exitCode = 1;
