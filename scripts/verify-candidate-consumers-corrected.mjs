// Hosted only. Compare the maintained native SDK with the emitted CLI and agent.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual as equal } from 'node:util';

const check = (value, code) => { if (!value) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1', 'HOST_IDENTITY');
const profileBytes = readFileSync('solver-pipeline/hosted-candidate-consumers-corrected-v1/profile.json');
const profile = JSON.parse(profileBytes);
for (const item of [...profile.files, ...profile.assets]) check(sha(readFileSync(item.path)) === item.sha256, 'SOURCE_PIN');
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'candidate-consumers-'));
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
  check(equal(binding, JSON.parse(readFileSync(join(output, 'candidate-native-build.json'), 'utf8'))) &&
    binding.profileSHA256 === sha(readFileSync('scripts/candidate-native-build-profile.json')), 'BUILD_BINDING');
  for (const [path, hash] of Object.entries(binding.emitted))
    check(sha(readFileSync(join(output, path))) === hash, 'EMITTED_PIN');
  check(sha(readFileSync(join(output, 'workbench-build.json'))) === binding.baseManifestSHA256, 'BASE_PIN');
  const command = join(output, 'apps/headless/commands/candidate-proposals.mjs');
  const sdk = await import(pathToFileURL(join(output, 'packages/sdk/src/candidate-proposals.js')).href);
  const agent = await import(pathToFileURL(join(output, 'packages/sdk/src/candidate-proposal-agent.mjs')).href);
  function invoke(mode, input) {
    const run = child([command, mode], JSON.stringify(input));
    check(run.status === 0 && !run.error && !run.stderr, 'COMMAND_' + mode);
    const value = JSON.parse(run.stdout);
    check(value.mode === mode && value.trust === 'native-produced' &&
      value.fetchAttempts === 0 && value.fetchPolicy === 'deny-all-fetch', 'COMMAND_BINDING');
    return value;
  }
  const results = [];
  for (const [parentId, policyId, maxSiteVisits] of [
    ['JVASP-8555','policy:JVASP-8555-Na-K',4], ['JVASP-5','policy:JVASP-5-Ti-Zr',12]
  ]) {
    const request = { parentId, policyId, runId: 'run:qualification', seed: 'seed:qualification',
      budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits } };
    const proposal = await sdk.runDeclaredCandidateProposal(request);
    const screen = await sdk.runDeclaredCandidateScreen(request);
    for (const [mode, method, direct] of [
      ['generate','candidates.generate',proposal], ['screen','candidates.screen',screen]
    ]) {
      const envelope = { protocolVersion: 1, requestId: 'request:qualification', method, arguments: [request] };
      const cli = invoke(mode, request), serialized = invoke('agent', envelope);
      check(equal(cli.result, direct) && serialized.result.ok && serialized.result.method === method &&
        serialized.result.requestId === envelope.requestId && equal(serialized.result.value, direct) &&
        equal(cli.build, serialized.build), 'PARITY_' + mode);
    }
    const batch = proposal.batch, decision = screen.screening.decisions[0], candidate = batch.candidates[0];
    check(equal(batch, screen.screening.batch) && batch.candidates.length === 1 &&
      batch.accounting.retained === 1 && batch.accounting.unchangedSource === 1 &&
      candidate.geometryStatus === 'hypothetical_unrelaxed' && candidate.inheritedProperties.length === 0 &&
      equal(candidate.structure.lattice, batch.parentPrototype.structure.lattice) &&
      equal(candidate.structure.sites.map(s => s.fractional), batch.parentPrototype.structure.sites.map(s => s.fractional)) &&
      proposal.scientificQualification === false && screen.scientificQualification === false, 'LINEAGE');
    check(screen.screening.decisions.length === 1 && decision.geometry === 'clear-in-supported-screen' &&
      decision.charge.status === 'balanced' && decision.charge.netOrderedCellCharge === 0 &&
      decision.charge.heuristicOnly && decision.charge.policyKind === 'native-reviewed-oxidation-states' &&
      decision.referenceComparison.status === 'not-found-in-searched-reference-scope' &&
      decision.referenceComparison.completeEquivalence === 'unknown' && decision.modelApplicability.status === 'not-evaluated' &&
      decision.evaluationDisposition === 'abstained' && decision.inheritedProperties.length === 0, 'SCREEN_SCOPE');
    results.push({ parentId, policyId, proposalSHA256: sha(JSON.stringify(proposal)),
      screenSHA256: sha(JSON.stringify(screen)), geometry: decision.geometry, charge: decision.charge.status,
      heuristicOnly: true, reference: decision.referenceComparison.status, model: decision.modelApplicability.status,
      disposition: decision.evaluationDisposition });
    const limited = await sdk.runDeclaredCandidateScreen({ ...request, budget: { ...request.budget, maxSiteVisits: 1 } });
    check(limited.screening.decisions.length === 0 && limited.screening.batch.accounting.stop === 'site-budget', 'BUDGET');
    const bad = child([command, 'generate'], JSON.stringify({ ...request, policyId: 'unknown' }));
    check(bad.status !== 0 && bad.stderr.includes('VALIDATION_FAILED') && !bad.stdout, 'INVALID_CLI');
    const envelope = { protocolVersion: 1, requestId: 'request:qualification', method: 'candidates.screen',
      arguments: [{ ...request, policyId: 'unknown' }] };
    const rejected = invoke('agent', envelope);
    check(!rejected.result.ok && rejected.result.error.code === 'VALIDATION_FAILED', 'INVALID_AGENT');
    const controller = new AbortController(); controller.abort();
    const cancelled = JSON.parse(await agent.dispatchCandidateAgent(JSON.stringify({ ...envelope, arguments: [request] }), controller.signal));
    check(!cancelled.ok && cancelled.error.code === 'CANCELLED', 'CANCELLED_AGENT');
    try { await sdk.runDeclaredCandidateProposal(request, controller.signal); throw Error('CANCEL_NOT_REJECTED'); }
    catch (error) { check(error.code === 'CANCELLED', 'CANCELLED_SDK'); }
  }
  report = { sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID, profileSHA256: sha(profileBytes),
    binding, results, sdk: true, cliProcess: true, serializedAgentProcess: true, negativeAndCancellation: true,
    fetchAttempts: 0, scientificQualification: false, scope: 'two declared parent policies only' };
} catch (error) { failure = error; }
finally {
  const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
  check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'candidate-consumers-')), 'TEMP_CONTAINMENT');
  rmSync(actual, { recursive: true, force: true }); removed = true;
}
if (failure) { console.error('CANDIDATE_CONSUMERS_FAILED=' + String(failure.message).slice(0, 100)); process.exitCode = 1; }
else console.log('CANDIDATE_CONSUMERS_PASSED=' + JSON.stringify({ ...report, tempRemoved: removed }));
