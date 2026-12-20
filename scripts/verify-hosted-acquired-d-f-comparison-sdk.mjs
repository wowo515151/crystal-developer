// GitHub-only bounded first-party native SDK/agent cohort.
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-acquired-d-f-comparison-sdk/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
function check(value, reason) { if (!value) throw Error('Hosted comparison SDK: ' + reason); }
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && /^[0-9]+$/.test(process.env.GITHUB_RUN_ID ?? '') &&
  process.versions.node === '24.22.3' && profile.version === 1 &&
  profile.scope === 'first-party-acquired-d-f-comparison-native-sdk-agent', 'identity');
const pins = new Map();
for (const file of [...profile.files, ...profile.assets]) {
  check(/^[A-Za-z0-9_./-]+$/.test(file.path) && !file.path.startsWith('/') &&
    !file.path.split('/').includes('..') && !pins.has(file.path) && /^[0-9a-f]{40}$/.test(file.gitBlob) &&
    /^[0-9a-f]{64}$/.test(file.sha256) && sha(readFileSync(file.path)) === file.sha256, 'source pin');
  pins.set(file.path, file.sha256);
}
check(profile.test === 'tests/native-acquired-d-f-comparison-sdk-agent.test.mjs' &&
  pins.has(profile.test) && pins.has('scripts/verify-hosted-acquired-d-f-comparison-sdk.mjs'), 'test pin');
const directory = mkdtempSync(join(tmpdir(), 'crystal-comparison-sdk-receipt-'));
const receipt = join(directory, 'evidence.json');
const run = spawnSync(process.execPath, ['--experimental-strip-types', '--test', '--test-concurrency=1',
  '--test-reporter=tap', profile.test], { encoding: 'utf8', timeout: 60000, maxBuffer: 1048576,
  env: { PATH: process.env.PATH ?? '', CRYSTAL_COMPARISON_SDK_EVIDENCE_PATH: receipt } });
const stdout = run.stdout ?? '';
const counts = Object.fromEntries(['tests','pass','fail','cancelled','skipped','todo'].map(key => {
  const match = stdout.match(new RegExp('^# ' + key + ' ([0-9]+)\\s*$', 'm'));
  return [key, match ? Number(match[1]) : null];
}));
let evidence = null, evidenceFailure = null;
try {
  if (run.status === 0) {
    const data = JSON.parse(readFileSync(receipt, 'utf8')), graph = Object.entries(data.graph);
    check(graph.length >= 90 && graph.every(([file, hash]) => pins.get(file) === hash), 'loaded graph');
    check(['packages/chains/src/chain-comparison-sdk-service.ts','packages/chains/src/chain-d-acquired.ts',
      'packages/chains/src/chain-a-study.ts','packages/chains/src/chain-f-comparison.ts','packages/chains/src/chain-f.ts',
      'apps/headless/src/r1-native.ts','apps/headless/src/workbench-automation.ts','packages/runner/src/bridge.ts']
      .every(file => Object.hasOwn(data.graph, file)), 'required graph');
    check(data.scope === 'isolated-first-party-native-opt-in' && data.scientificAdmission === false &&
      data.networkCalls === 0 && data.f.scores.join(',') === '0.65,0.6' &&
      data.f.counts.requested === 2 && data.f.counts.comparable === 2 &&
      /^[0-9a-f]{64}$/.test(data.generatedValidatorSHA256) && /^[0-9a-f]{64}$/.test(data.generatedSDKDeclarationSHA256), 'result');
    evidence = data;
  }
} catch (error) { evidenceFailure = String(error.message).slice(0,160); }
finally { try { unlinkSync(receipt); } catch {} rmdirSync(directory); }
const success = run.status === 0 && counts.tests === 1 && counts.pass === 1 &&
  ['fail','cancelled','skipped','todo'].every(key => counts[key] === 0) && !!evidence;
const diagnostics = success ? [] : stdout.split('\n').flatMap(line => {
  if (line.includes('COMPARISON_SDK_PHASE ')) return [line.slice(0,160)];
  const frame = line.match(/tests\/native-acquired-d-f-comparison-sdk-agent\.test\.mjs:[0-9]+:[0-9]+/);
  if (frame) return [frame[0]];
  if (/^(not ok |  (?:code|failureType|name|location): )/.test(line)) return [line.replaceAll(process.cwd(), '<repo>').slice(0,160)];
  const error = line.match(/^    ([A-Za-z][A-Za-z0-9]*(?:Error|Fault)):/);
  return error ? [error[1]] : [];
}).slice(0,12);
console.log('CRYSTAL_ACQUIRED_D_F_SDK_RESULT ' + JSON.stringify({ expected, probe, run: process.env.GITHUB_RUN_ID,
  profileSHA256: sha(readFileSync(profilePath)), files: pins.size, counts, success, processStatus: run.status,
  evidenceFailure, diagnostics, evidence, limitation: 'Isolated native opt-in only; no production guest or physical qualification.' }));
if (!success) process.exitCode = 1;
