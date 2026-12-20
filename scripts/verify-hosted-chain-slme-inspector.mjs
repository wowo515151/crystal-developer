import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { selectSyntheticSLME, runSyntheticSLME, inspectSyntheticSLME } from '../packages/chains/src/chain-slme.ts';
import { canonical } from '../packages/imports/src/json.ts';

const hash = b => createHash('sha256').update(b).digest('hex');
const hashJson = value => hash(canonical(value));
// Recompute all affected links so rejection cannot be attributed to stale hashes.
function reseal(packet) {
  packet.inputsSHA256 = hashJson(packet.inputs);
  const node = packet.results[0];
  if (node.status === 'succeeded') {
    node.artifact.sha256 = hashJson(node.artifact.value);
    node.receipt.inputSHA256 = hashJson(packet.inputs.bundle);
    node.receipt.outputSHA256 = node.artifact.sha256;
  }
  packet.outputs = structuredClone(packet.results);
  return packet;
}
const json = p => JSON.parse(readFileSync(p,'utf8'));
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
assert.equal(process.env.RUNNER_OS,'Linux');
assert.equal(process.env.GITHUB_REPOSITORY,'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_REF,'refs/heads/main');
assert.equal(process.env.GITHUB_EVENT_NAME,'workflow_dispatch');
assert.equal(process.env.GITHUB_WORKFLOW_REF,'wowo515151/crystal-developer/.github/workflows/hosted-chain-slme-inspector.yml@refs/heads/main');
assert.equal(process.env.GITHUB_RUN_ATTEMPT,'1');
assert.equal(process.version,'v24.22.3');
assert.match(process.env.EXPECTED_SHA || '',/^[0-9a-f]{40}$/u);
assert.match(process.env.PROBE_ID || '',/^[0-9a-f-]{36}$/u);
assert.equal(process.env.GITHUB_SHA,process.env.EXPECTED_SHA);
const git = a => execFileSync('git',a,{encoding:'utf8'}).trim();
assert.equal(git(['rev-parse','HEAD']),process.env.EXPECTED_SHA);
const profile = json('solver-pipeline/hosted-chain-slme-inspector/profile.json');
assert.equal(profile.version,1);
assert.equal(profile.files.length,14);
assert.equal(new Set(profile.files.map(f => f.path)).size,14);
for (const f of profile.files) {
  assert.equal(hash(readFileSync(f.path)),f.sha256,f.path);
  assert.equal(git(['rev-parse',`HEAD:${f.path}`]),f.gitBlob,f.path);
}
const observed = [];
const near = (a,b,t=2e-7) => { assert.ok(Number.isFinite(a)); assert.ok(Math.abs(a-b) <= Math.abs(b)*t); };
try {
  const token = selectSyntheticSLME('complete');
  const run = await runSyntheticSLME(token);
  assert.equal(run.results[0].status,'succeeded');
  const v = run.results[0].artifact.value;
  assert.equal(v.status,'calculated-reference-screening');
  const hcnm = 6.62607015e-34 * 299792458 * 1e9, q = 1.602176634e-19;
  const lambda = hcnm/q, expectedJsc = q*(1-Math.exp(-1))*(lambda*lambda-115.5**2)/(2*hcnm);
  near(v.shortCircuitCurrentAPerM2,expectedJsc);
  near(v.finiteRadiativeCurrentAPerM2,Number(json('tests/solar/oracles.json').cases.constant.j0rad));
  near(v.efficiencyFractionFiniteEstimate,v.finiteMaximumPower.powerEstimateWPerM2/199884,1e-12);
  assert.equal(v.illumination.scope,'synthetic-fixture');
  assert.equal(v.scientificAdmission,false); assert.equal(v.achievedDeviceEfficiency,false);
  assert.equal(v.thermalOmission.conditionalEfficiencyRange.overallCertified,false);
  const inspected = await inspectSyntheticSLME(JSON.parse(JSON.stringify(run)));
  assert.equal(inspected.trust,'integrity-checked-untrusted');
  const bad = structuredClone(run); bad.results[0].artifact.value.efficiencyFractionFiniteEstimate = 1;
  await assert.rejects(inspectSyntheticSLME(bad));
  const clone = () => JSON.parse(JSON.stringify(run));
  const contradictions = [
    p => { p.inputs.bundle.preset = 'missing-coverage'; },
    p => { p.inputs.bundle.alpha.samples[0].y = 2e6;
      const {source,...content} = p.inputs.bundle.alpha; source.sha256 = hashJson(content);
      p.results[0].artifact.value.absorptionSource.sha256 = source.sha256; },
    p => { p.inputs.bundle.scenario.thicknessM = 1e-6;
      p.results[0].artifact.value.scenario.thicknessM = 1e-6; },
    p => { p.inputs.bundle.illumination.sourceSHA256 = '0'.repeat(64);
      p.results[0].artifact.value.illumination.sourceSHA256 = '0'.repeat(64); },
    p => { p.results[0].artifact.value.status = 'unknown'; },
    p => { p.results[0] = {id:'screen',status:'skipped',code:'DEPENDENCY_FAILED'}; },
    ...['CANCELLED','TIMED_OUT','DEPENDENCY_FAILED','bad code'].map(code =>
      p => { p.results[0] = {id:'screen',status:'failed',code}; }),
    p => { p.results[0] = {id:'screen',status:'cancelled',code:'TIMED_OUT'}; },
    p => { p.results[0] = {id:'screen',status:'timed-out',code:'CANCELLED'}; }
  ];
  for (const mutate of contradictions) {
    const packet = clone(); mutate(packet);
    await assert.rejects(inspectSyntheticSLME(reseal(packet)));
  }
  observed.push({preset:'complete',status:v.status,jsc:v.shortCircuitCurrentAPerM2,
    j0rad:v.finiteRadiativeCurrentAPerM2,efficiency:v.efficiencyFractionFiniteEstimate,
    inputSHA256:run.inputsSHA256,outputSHA256:run.results[0].artifact.sha256,illumination:v.illumination});
  for (const preset of ['missing-coverage','context-mismatch']) {
    const r = await runSyntheticSLME(selectSyntheticSLME(preset));
    assert.equal(r.results[0].status,'succeeded');
    const unknown = r.results[0].artifact.value;
    assert.equal(unknown.status,'unknown'); assert.equal(unknown.efficiencyFractionFiniteEstimate,null);
    assert.equal(r.inputs.bundle.preset,preset);
    assert.equal(r.inputs.bundle.alpha.samples[0].x,preset === 'missing-coverage' ? 1.1 : 1);
    assert.equal(r.inputs.bundle.alpha.context.temperatureK,preset === 'context-mismatch' ? 301 : 300);
    assert.deepEqual(r.inputs.bundle.scenario,run.inputs.bundle.scenario);
    assert.deepEqual(r.inputs.bundle.illumination,run.inputs.bundle.illumination);
    await inspectSyntheticSLME(JSON.parse(JSON.stringify(r)));
    observed.push({preset,status:unknown.status,reason:unknown.reason,component:unknown.component});
  }
  await assert.rejects(runSyntheticSLME({...token}));
  const abort = new AbortController(); abort.abort();
  const cancelled = await runSyntheticSLME(token,abort.signal);
  assert.equal(cancelled.results[0].status,'cancelled');
  assert.equal((await inspectSyntheticSLME(JSON.parse(JSON.stringify(cancelled)))).trust,'integrity-checked-untrusted');
  console.log('HOSTED_CHAIN_SLME_INSPECTOR_RESULT='+JSON.stringify({state:'passed',sourceCommit:process.env.GITHUB_SHA,
    runId:process.env.GITHUB_RUN_ID,probeId:process.env.PROBE_ID,node:process.version,observed,
    tamperRejected:true,forgedTokenRejected:true,cancelled:'cancelled',
    resealedContradictionsRejected:contradictions.length,nativeInputParity:true,scope:'synthetic-screening-only'}));
} catch (error) {
  console.log('HOSTED_CHAIN_SLME_INSPECTOR_RESULT='+JSON.stringify({state:'unavailable',sourceCommit:process.env.GITHUB_SHA,
    runId:process.env.GITHUB_RUN_ID,probeId:process.env.PROBE_ID,reason:String(error.message).slice(0,300),observed}));
  process.exitCode=1;
}
