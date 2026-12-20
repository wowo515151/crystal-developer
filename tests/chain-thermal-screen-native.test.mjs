import test from 'node:test';
import assert from 'node:assert/strict';
import { createSyntheticThermalCase, runSyntheticThermal } from '../packages/chains/src/chain-thermal-screen.ts';
import { canonical } from '../packages/imports/src/json.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';

const runCase = name => runSyntheticThermal(createSyntheticThermalCase(name));
const hash = value => sha256Text(canonical(value));

test('fixed conditional reference retains source, conditions and bounded lineage', async () => {
  const run = await runCase('reference');
  const node = run.outputs[0], bundle = run.inputs.bundle;
  assert.equal(node.status, 'succeeded');
  const result = node.artifact.value;
  assert.equal(result.status, 'pass');
  assert.equal(result.thermal.status, 'pass');
  assert.equal(result.insulation.status, 'pass');
  // Independent nominal reference: 0.02 m / (20 W/(m K) * 0.02 m2).
  assert.ok(Math.abs(result.resistance.value - 0.05) < 1e-14);
  assert.equal(result.resistance.unit, 'K/W');
  assert.equal(result.resistance.uncertainty, 'not-propagated');
  assert.equal(bundle.specimen.phaseId, bundle.phase.id);
  assert.equal(result.input.subject.id, bundle.specimen.id);
  assert.equal(result.input.conditions.form, bundle.specimen.form);
  assert.equal(result.input.thermal.evidence.provenance.sources[0].snapshotHash, bundle.sourceSHA256);
  assert.equal(bundle.sourceSHA256, await hash(bundle.source));
  assert.equal(node.receipt.inputSHA256, run.inputsSHA256);
  assert.equal(node.receipt.outputSHA256, await hash(result));
  assert.equal(node.artifact.sha256, await hash(result));
  assert.equal(node.receipt.scientificAdmission, false);
  assert.ok(Object.values(result.qualifications).every(value => value === false));
});

test('strength remains unknown even with favorable thermal and insulation', async () => {
  const node = (await runCase('strength-required')).outputs[0];
  assert.equal(node.status, 'succeeded');
  const result = node.artifact.value;
  assert.equal(result.status, 'unknown');
  assert.equal(result.thermal.status, 'pass');
  assert.deepEqual(result.additional, [{ kind: 'strength', status: 'unknown', reasons: ['NO_SUPPORTED_EVIDENCE_PATH'] }]);
  assert.equal(result.resistance.status, 'known');
});

test('wrong property, wrong form and missing evidence cannot supply conductivity', async () => {
  for (const name of ['elastic-not-thermal', 'wrong-form', 'missing-thermal']) {
    const node = (await runCase(name)).outputs[0];
    assert.equal(node.status, 'succeeded');
    const result = node.artifact.value;
    assert.equal(result.status, 'unknown', name);
    assert.equal(result.thermal.status, 'unknown', name);
    assert.equal(result.insulation.status, 'pass', name);
    assert.equal(result.resistance.status, 'unknown', name);
    assert.equal(result.resistance.value, null, name);
  }
});

test('required bounds stay unknown and serialized tokens cannot run', async () => {
  const result = (await runCase('bounds-required')).outputs[0].artifact.value;
  assert.equal(result.status, 'unknown');
  assert.equal(result.thermal.status, 'unknown');
  assert.deepEqual(result.thermal.reasons, ['UNCERTAINTY_BOUNDS_MISSING']);
  assert.equal(result.insulation.status, 'unknown');
  assert.equal(result.resistance.status, 'known');
  const token = createSyntheticThermalCase();
  await assert.rejects(runSyntheticThermal(JSON.parse(JSON.stringify(token))), { code: 'HANDLE_INVALID' });
  const controller = new AbortController(); controller.abort();
  const cancelled = await runSyntheticThermal(token, controller.signal);
  assert.equal(cancelled.outputs[0].status, 'cancelled');
  assert.equal(cancelled.outputs[0].artifact, undefined);
});
