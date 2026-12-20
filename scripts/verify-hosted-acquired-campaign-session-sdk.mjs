// GitHub-only bounded first-party native SDK/agent cohort.
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-acquired-campaign-session-sdk/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
function check(value, reason) { if (!value) throw Error('Hosted acquired campaign session SDK: ' + reason); }
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && /^[0-9]+$/.test(process.env.GITHUB_RUN_ID ?? '') &&
  process.versions.node === '24.22.3' && profile.version === 1 &&
  profile.scope === 'first-party-acquired-campaign-session-native-sdk-agent', 'identity');
const pins = new Map();
for (const file of [...profile.files, ...profile.assets]) {
  check(/^[A-Za-z0-9_./-]+$/.test(file.path) && !file.path.startsWith('/') &&
    !file.path.split('/').includes('..') && !pins.has(file.path) && /^[0-9a-f]{40}$/.test(file.gitBlob) &&
    /^[0-9a-f]{64}$/.test(file.sha256) && sha(readFileSync(file.path)) === file.sha256, 'source pin');
  pins.set(file.path, file.sha256);
}
check(profile.test === 'tests/native-acquired-campaign-session-sdk-agent.test.mjs' && pins.has(profile.test) &&
  pins.has('scripts/verify-hosted-acquired-campaign-session-sdk.mjs'), 'test pin');
const directory = mkdtempSync(join(tmpdir(), 'crystal-acquired-campaign-session-sdk-receipt-')), receipt = join(directory, 'evidence.json');
const run = spawnSync(process.execPath, ['--experimental-strip-types', '--test', '--test-concurrency=1',
  '--test-reporter=tap', profile.test], { encoding: 'utf8', timeout: 60000, maxBuffer: 1048576,
  env: { PATH: process.env.PATH ?? '', CRYSTAL_ACQUIRED_SESSION_SDK_EVIDENCE_PATH: receipt } });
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
    check(['packages/chains/src/chain-acquired-campaign-session.ts','packages/chains/src/chain-acquired-campaign-sdk-service.ts','packages/chains/src/chain-campaign.ts',
      'packages/chains/src/chain-a-study.ts','apps/headless/src/r1-native.ts',
      'apps/headless/src/workbench-automation.ts','packages/runner/src/bridge.ts']
      .every(file => Object.hasOwn(data.graph, file)), 'required graph');
    check(data.scope === 'authored-native-campaign-session' && data.scientificQualification === 0 &&
      data.sourceCaptureTrust === 'caller-supplied-unverified' && data.networkCalls === 0 &&
      data.requested === 4 && JSON.stringify(data.partialStatuses) === JSON.stringify(['succeeded','skipped','ineligible','unavailable']) &&
      JSON.stringify(data.resumedStatuses) === JSON.stringify(['succeeded','succeeded','ineligible','unavailable']) &&
      data.baselineEvidenceSHA256 === data.resumedEvidenceSHA256 &&
      /^[0-9a-f]{64}$/.test(data.partialEvidenceSHA256) && data.sameOwnerRequired === true &&
      data.activeTokenPublished === false && data.lateCancelledReplyRejected === true &&
      data.closeWaitedForSettlement === true && data.ownerReusableAfterClose === true &&
      /^[0-9a-f]{64}$/.test(data.generatedValidatorSHA256) && /^[0-9a-f]{64}$/.test(data.generatedSDKDeclarationSHA256), 'result');
    evidence = data;
  }
} catch (error) { evidenceFailure = String(error.message).slice(0,160); }
finally { try { unlinkSync(receipt); } catch {} rmdirSync(directory); }
const success = run.status === 0 && counts.tests === 1 && counts.pass === 1 &&
  ['fail','cancelled','skipped','todo'].every(key => counts[key] === 0) && !!evidence;
const diagnostics = success ? [] : stdout.split('\n').flatMap(line => {
  if (line.includes('ACQUIRED_SESSION_SDK_PHASE ')) return [line.slice(0,160)];
  const frame = line.match(/tests\/native-acquired-campaign-session-sdk-agent\.test\.mjs:[0-9]+:[0-9]+/);
  if (frame) return [frame[0]];
  if (/^(not ok |  (?:code|failureType|name|location): )/.test(line)) return [line.replaceAll(process.cwd(), '<repo>').slice(0,160)];
  const error = line.match(/^    ([A-Za-z][A-Za-z0-9]*(?:Error|Fault)):/);
  return error ? [error[1]] : [];
}).slice(0,12);
console.log('CRYSTAL_ACQUIRED_SESSION_SDK_RESULT=' + JSON.stringify({ sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID,
  profileSHA256: sha(readFileSync(profilePath)), files: pins.size, counts, success, processStatus: run.status,
  evidenceFailure, diagnostics, evidence, limitation: 'Authored caller capture only; no provider access, serialized resume authority, or production guest qualification.' }));
console.log('CRYSTAL_ACQUIRED_SESSION_SDK_CLEANUP=' + JSON.stringify({ sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID, removed: true }));
if (!success) process.exitCode = 1;
