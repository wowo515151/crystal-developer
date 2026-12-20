// Hosted-only first-party SDK and agent handoff for closed typed Chain A graph fixtures.
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-chain-a-worker-sdk/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
function check(value, reason) { if (!value) throw new Error('Hosted native worker Chain A graph SDK: ' + reason); }
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && /^[0-9]+$/.test(process.env.GITHUB_RUN_ID ?? '') &&
  process.versions.node === '24.22.3' && process.env.ImageVersion === '20261129.29.1' && profile.version === 1 &&
  profile.scope === 'first-party-chain-a-worker-sdk-agent' && profile.files.length === 361 &&
  profile.assets.length === 1, 'identity');
const pins = new Map();
for (const file of [...profile.files, ...profile.assets]) {
  check(/^[A-Za-z0-9_./-]+$/.test(file.path) && !file.path.startsWith('/') &&
    !file.path.split('/').includes('..') && !pins.has(file.path) && /^[0-9a-f]{40}$/.test(file.gitBlob) &&
    /^[0-9a-f]{64}$/.test(file.sha256) && sha(readFileSync(file.path)) === file.sha256, 'source pin');
  pins.set(file.path, file.sha256);
}
const schemaDirectory = 'packages/contracts/schemas/v1';
const schemas = readdirSync(schemaDirectory).sort().map(name => schemaDirectory + '/' + name);
check(schemas.length === 234 && schemas.every(file => pins.has(file)) &&
  [...pins.keys()].filter(file => file.startsWith(schemaDirectory + '/')).length === schemas.length, 'schema inventory');
check(profile.test === 'tests/native-chain-a-worker-sdk-agent.test.mjs' &&
  pins.has(profile.test) && pins.has('scripts/verify-hosted-chain-a-worker-sdk.mjs'), 'test pin');
const directory = mkdtempSync(join(tmpdir(), 'crystal-chain-a-worker-sdk-receipt-'));
const receipt = join(directory, 'evidence.json');
const run = spawnSync(process.execPath, ['--experimental-strip-types', '--test', '--test-concurrency=1',
  '--test-reporter=tap', profile.test], { encoding: 'utf8', timeout: 60000, maxBuffer: 1048576,
  env: { PATH: process.env.PATH ?? '', CRYSTAL_CHAIN_A_GRAPH_SDK_EVIDENCE_PATH: receipt } });
const stdout = run.stdout ?? '';
const counts = Object.fromEntries(['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'].map(key => {
  const match = stdout.match(new RegExp('^# ' + key + ' ([0-9]+)\\s*$', 'm'));
  return [key, match ? Number(match[1]) : null];
}));
let evidence = null, evidenceFailure = null;
try {
  if (run.status === 0) {
    const data = JSON.parse(readFileSync(receipt, 'utf8'));
    const graph = Object.entries(data.graph);
    check(graph.length >= 68 && graph.every(([file, hash]) => pins.get(file) === hash), 'loaded graph');
    check(['packages/chains/src/chain-a-graph.ts', 'packages/chains/src/chain-a-graph-service.ts',
      'packages/chains/src/chain-a-graph-controller.ts', 'apps/headless/src/r1-native.ts',
      'apps/headless/src/native-chain-a-worker.mjs', 'packages/runner/src/native-histogram-host.mjs',
      'apps/headless/src/workbench-automation.ts', 'packages/runner/src/bridge.ts'].every(file =>
      Object.hasOwn(data.graph, file)), 'required graph');
    check(data.scope === 'synthetic-fixture-only' && data.scientificAdmission === false && data.networkCalls === 0 &&
      /^[0-9a-f]{64}$/.test(data.generatedValidatorSHA256) && /^[0-9a-f]{64}$/.test(data.generatedSDKDeclarationSHA256) &&
      data.schemaCount === 234 && data.methodCount === 127 && data.summaries.length === 2 &&
      data.summaries[0].statuses.every(s => s === 'succeeded') &&
      JSON.stringify(data.summaries[1].statuses) === JSON.stringify(['succeeded','succeeded','failed','skipped','skipped']) &&
      data.workerCancellation.cancellations === 2 && data.workerCancellation.startedAndExited >= 4 &&
      data.workerCancellation.sdkAndAgentSurvivors === true && data.summaries.every(item => [item.definitionSHA256,item.inputsSHA256,item.projectSHA256].every(hash => /^[0-9a-f]{64}$/.test(hash))), 'bounded result');
    evidence = { graph: data.graph, generatedValidatorSHA256: data.generatedValidatorSHA256,
      generatedSDKDeclarationSHA256: data.generatedSDKDeclarationSHA256, summaries: data.summaries,
      schemaCount: data.schemaCount, methodCount: data.methodCount, workerCancellation: data.workerCancellation, scope: data.scope, scientificAdmission: data.scientificAdmission, networkCalls: data.networkCalls };
  }
} catch (error) { evidenceFailure = String(error.message).slice(0, 160); }
finally {
  try { unlinkSync(receipt); } catch {}
  rmdirSync(directory);
}
const success = run.status === 0 && counts.tests === 1 && counts.pass === 1 &&
  ['fail', 'cancelled', 'skipped', 'todo'].every(key => counts[key] === 0) && !!evidence;
const diagnostics = success ? [] : stdout.split('\n').flatMap(line => {
  const frame = line.match(/tests\/native-chain-a-graph-sdk-agent\.test\.mjs:[0-9]+:[0-9]+/);
  if (frame) return [frame[0]];
  if (/^(not ok |  (?:code|failureType|name|location): )/.test(line)) return [line.replaceAll(process.cwd(), '<repo>').slice(0, 160)];
  const error = line.match(/^    ([A-Za-z][A-Za-z0-9]*(?:Error|Fault)):/);
  return error ? [error[1]] : [];
}).slice(0, 12);
console.log('CRYSTAL_CHAIN_A_WORKER_SDK_RESULT ' + JSON.stringify({ expected, probe, run: process.env.GITHUB_RUN_ID,
  profileSHA256: sha(readFileSync(profilePath)), files: pins.size, counts, success, processStatus: run.status,
  evidenceFailure, diagnostics, evidence, limitation: 'Fixed native workers through isolated synthetic SDK/agent; no production VM, browser hard-stop, or scientific admission.' }));
if (!success) process.exitCode = 1;
