// Test-only loopback bridge for a genuine retained workbench capture. No provider emulation.
import assert from 'node:assert/strict';
import { runNativeCapturedChainB, inspectCapturedChainBProject, capturedChainBNativeSnapshot,
  selectCapturedChainBCandidate } from '../packages/sdk/src/chain-b-native.mjs';
import { dispatchCapturedChainBAgent } from '../packages/sdk/src/chain-b-agent.mjs';

const command = (method, argument) => JSON.stringify({protocolVersion:1,requestId:'hosted-parity',method,arguments:[argument]});
const dispatch = async (method, argument, signal) => JSON.parse(await dispatchCapturedChainBAgent(command(method, argument), signal));
function summary(inspected) {
  const artifact = inspected.evidence.result.outputs[0].artifact, v = artifact.value;
  return {captureSHA256:v.captureSHA256, graphSHA256:v.graphSHA256, ensembleSHA256:artifact.sha256,
    selectedSeed:v.selectedSeed, parameters:v.parameters};
}
export async function compareCapturedChainBInterfaces(request) {
  let stage = 'INPUT';
  try {
  assert.equal(request.version, 1);
  assert.equal(request.capture.cid, '180');
  assert.deepEqual(request.options, {forceFieldTable:'MMFF94',maxIterations:1000,conformerCount:2});
  stage = 'CONTROLS';
  const before = capturedChainBNativeSnapshot();
  const nativeTask = runNativeCapturedChainB(request);
  const agentTask = dispatch('studies.runCapturedChainB', request);
  const cancelled = new AbortController(); cancelled.abort();
  const cancelledResult = await dispatch('studies.runCapturedChainB', request, cancelled.signal);
  assert.equal(cancelledResult.ok, false); assert.equal(cancelledResult.error.code, 'CANCELLED');
  const invalid = JSON.parse(await dispatchCapturedChainBAgent('{"protocolVersion":2}'));
  assert.equal(invalid.ok, false); assert.equal(invalid.error.code, 'VALIDATION_FAILED');
  stage = 'RUN';
  const [native, agent] = await Promise.all([nativeTask, agentTask]);
  stage = 'SUMMARY';
  assert.equal(agent.ok, true);
  assert.equal(native.trust, 'native-produced'); assert.equal(agent.value.trust, 'native-produced');
  assert.equal(native.scientificQualification, false); assert.equal(agent.value.scientificQualification, false);
  const x = summary(native), y = summary(agent.value);
  assert.deepEqual(x, y); assert.deepEqual(x.parameters, request.options);
  assert.equal(x.captureSHA256, request.capture.sha256); assert.ok(Number.isSafeInteger(x.selectedSeed));
  stage = 'SELECT';
  const startedBeforeInspect = capturedChainBNativeSnapshot().workersStarted;
  const selected = await selectCapturedChainBCandidate(native.project, x.selectedSeed);
  const selectedAgent = await selectCapturedChainBCandidate(agent.value.project, y.selectedSeed);
  assert.equal(selected.trust, 'integrity-checked-untrusted');
  assert.deepEqual(selected, selectedAgent);
  stage = 'INSPECT';
  const agentSelection = await dispatch('studies.selectCapturedChainBCandidate', {project:native.project,seed:x.selectedSeed});
  assert.equal(agentSelection.ok, true); assert.deepEqual(agentSelection.value, selected);
  const invalidSelection = await dispatch('studies.selectCapturedChainBCandidate', {project:native.project,seed:5});
  assert.equal(invalidSelection.ok, false); assert.equal(invalidSelection.error.code, 'VALIDATION_FAILED');
  const inspected = await inspectCapturedChainBProject(native.project);
  const agentInspect = await dispatch('studies.inspectCapturedChainBProject', {project:native.project});
  assert.equal(agentInspect.ok, true);
  for (const value of [inspected, agentInspect.value]) {
    assert.equal(value.trust, 'integrity-checked-untrusted');
    assert.equal(value.scientificQualification, false); assert.deepEqual(summary(value), x);
  }
  stage = 'LIFECYCLE';
  const after = capturedChainBNativeSnapshot();
  assert.equal(after.workersStarted, startedBeforeInspect);
  assert.equal(after.workersStarted - before.workersStarted, 2);
  assert.equal(after.workersExited - before.workersExited, 2);
  assert.equal(after.running, 0); assert.equal(after.queued, 0);
  return {captureSHA256:x.captureSHA256,graphSHA256:x.graphSHA256,ensembleSHA256:x.ensembleSHA256,
    selectedSeed:x.selectedSeed,parameters:x.parameters,candidateSHA256:selected.candidate.candidateSHA256};
  } catch { throw Error('SDK_BRIDGE_' + stage); }
}
