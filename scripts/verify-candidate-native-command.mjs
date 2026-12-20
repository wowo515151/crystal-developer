// Hosted only. Exercise emitted command processes and serialized native dispatch.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const check = (value, code) => { if (!value) throw Error(code); };
const sha = value => createHash('sha256').update(value).digest('hex');
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f-]{36}$/.test(probe) && process.env.GITHUB_RUN_ATTEMPT === '1' &&
  process.versions.node === '24.22.3' && process.env.ImageVersion === '20261129.29.1', 'HOST_IDENTITY');
const profilePath = 'solver-pipeline/hosted-candidate-command/profile.json';
const profileBytes = readFileSync(profilePath), profile = JSON.parse(profileBytes);
for (const entry of [...profile.files, ...profile.assets]) check(sha(readFileSync(entry.path)) === entry.sha256, 'SOURCE_PIN');
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'candidate-command-'));
let report, failure, removed = false;
function child(args, input) {
  return spawnSync(process.execPath, args, { input, encoding: 'utf8', timeout: 60000, maxBuffer: 1100000,
    env: { PATH: process.env.PATH ?? '' } });
}
try {
  const output = join(temp, 'build');
  const build = child(['scripts/build-candidate-native.mjs', output]);
  if (build.status !== 0 || build.error) {
    const code = (build.stderr ?? '').match(/\b(ENOENT|EACCES|SOURCE_PIN|USAGE|MODULE_NOT_FOUND)\b/)?.[0] ?? 'UNCLASSIFIED';
    throw Error('BUILD_FAILED_' + code);
  }
  const binding = JSON.parse(build.stdout);
  const saved = JSON.parse(readFileSync(join(output, 'candidate-native-build.json'), 'utf8'));
  check(JSON.stringify(binding) === JSON.stringify(saved) &&
    binding.profileSHA256 === sha(readFileSync('scripts/candidate-native-build-profile.json')), 'BUILD_BINDING');
  for (const [path, hash] of Object.entries(binding.emitted))
    check(sha(readFileSync(join(output, path))) === hash, 'EMITTED_PIN');
  check(sha(readFileSync(join(output, 'workbench-build.json'))) === binding.baseManifestSHA256, 'BASE_PIN');
  const command = join(output, 'apps/headless/commands/candidate-proposals.mjs');
  const request = { parentId: 'JVASP-8555', policyId: 'policy:JVASP-8555-Na-K',
    runId: 'run:qualification', seed: 'seed:qualification',
    budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } };
  const envelope = { protocolVersion: 1, requestId: 'request:qualification',
    method: 'candidates.generate', arguments: [request] };
  function invoke(mode, input) {
    const run = child([command, mode], JSON.stringify(input));
    check(run.status === 0 && !run.error && !run.stderr, 'COMMAND_FAILED');
    const result = JSON.parse(run.stdout);
    check(result.mode === mode && result.trust === 'native-produced' && result.fetchAttempts === 0 &&
      result.fetchPolicy === 'deny-all-fetch', 'COMMAND_BINDING');
    return result;
  }
  const direct = invoke('generate', request), agent = invoke('agent', envelope);
  check(agent.result.ok && agent.result.requestId === envelope.requestId &&
    agent.result.method === envelope.method && JSON.stringify(agent.result.value) === JSON.stringify(direct.result) &&
    JSON.stringify(agent.build) === JSON.stringify(direct.build), 'AGENT_PARITY');
  const prior = JSON.parse(readFileSync('docs/verification/candidate-proposals-native-20261220.json', 'utf8'));
  check(sha(JSON.stringify(direct.result)) === prior.result.resultSHA256 &&
    direct.result.batch.accounting.retained === 1 && direct.result.batch.accounting.unchangedSource === 1 &&
    direct.result.scientificQualification === false, 'QUALIFIED_RESULT');
  const candidate = direct.result.batch.candidates[0], parent = direct.result.batch.parentPrototype;
  check(candidate.geometryStatus === 'hypothetical_unrelaxed' && candidate.inheritedProperties.length === 0 &&
    JSON.stringify(candidate.structure.lattice) === JSON.stringify(parent.structure.lattice) &&
    JSON.stringify(candidate.structure.sites.map(s => s.fractional)) ===
      JSON.stringify(parent.structure.sites.map(s => s.fractional)), 'LINEAGE');
  const bad = child([command, 'generate'], JSON.stringify({ ...request, parentId: 'unknown' }));
  check(bad.status !== 0 && bad.stderr.includes('VALIDATION_FAILED') && !bad.stdout, 'UNKNOWN_PARENT');
  const rejected = invoke('agent', { ...envelope, method: 'models.load' });
  check(!rejected.result.ok && rejected.result.error.code === 'VALIDATION_FAILED', 'UNKNOWN_METHOD');
  const forged = invoke('agent', { ...envelope, arguments: [{ ...request, policyId: 'unknown' }] });
  check(!forged.result.ok && forged.result.error.code === 'VALIDATION_FAILED', 'UNKNOWN_POLICY');
  const agentModule = await import(pathToFileURL(join(output, 'packages/sdk/src/candidate-proposal-agent.mjs')).href);
  const controller = new AbortController(); controller.abort();
  const cancelled = JSON.parse(await agentModule.dispatchCandidateAgent(JSON.stringify(envelope), controller.signal));
  check(!cancelled.ok && cancelled.error.code === 'CANCELLED', 'CANCELLED');
  report = { sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID, profileSHA256: sha(profileBytes),
    build: binding, resultSHA256: sha(JSON.stringify(direct.result)), retained: 1, unchanged: 1,
    cliProcess: true, serializedAgentProcess: true, parity: true, negatives: true, fetchAttempts: 0,
    scientificQualification: false };
} catch (error) { failure = error; }
finally {
  const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
  check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'candidate-command-')), 'TEMP_CONTAINMENT');
  rmSync(actual, { recursive: true, force: true }); removed = true;
}
if (failure) { console.error('CANDIDATE_COMMAND_FAILED=' + String(failure.message).slice(0, 100)); process.exitCode = 1; }
else console.log('CANDIDATE_COMMAND_RESULT=' + JSON.stringify({ ...report, tempRemoved: removed }));
