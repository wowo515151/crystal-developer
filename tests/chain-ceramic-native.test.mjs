import test from 'node:test';
import assert from 'node:assert/strict';
import { createSyntheticCeramicCase, runSyntheticCeramic } from '../packages/chains/src/chain-ceramic.ts';
import { canonical } from '../packages/imports/src/json.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';

test('synthetic native density to elastic reference preserves identity and lineage', async () => {
  const run = await runSyntheticCeramic(createSyntheticCeramicCase('reference'));
  const [density, elastic] = run.outputs;
  assert.equal(density.status, 'succeeded'); assert.equal(elastic.status, 'succeeded');
  const d = density.artifact.value, e = elastic.artifact.value, bundle = run.inputs.bundle;
  // Independent hand reference: 5e-26 / 10 * 1e30 = 5000; E = 150 GPa.
  const close = (actual, expected) => assert.ok(Math.abs(actual / expected - 1) <= 1e-12);
  close(d.values.density.value, 5000);
  close(e.values.youngModulus.value, 150e9);
  close(e.values.poissonRatio.value, 0.25);
  close(e.values.specificStiffness.value, 30e6);
  assert.equal(bundle.specimen.phaseId, bundle.phase.id);
  assert.equal(bundle.bulk.context.subject.id, bundle.specimen.id);
  assert.equal(bundle.bulk.context.form, bundle.specimen.form);
  assert.equal(d.inputSHA256, await sha256Text(canonical(d.input)));
  assert.equal(e.input.density.provenance.sourceSHA256, d.outputSHA256);
  assert.equal(elastic.receipt.parentSHA256, density.artifact.sha256);
  assert.equal(elastic.receipt.outputSHA256, elastic.artifact.sha256);
  assert.equal(e.qualifications.strength, false);
  assert.equal(e.qualifications.scientificAdmission, false);
  assert.equal(e.experimentalUncertainty, null);
});

test('unrelaxed volume and mismatched shear preserve independent partial results', async () => {
  const unrelaxed = await runSyntheticCeramic(createSyntheticCeramicCase('unrelaxed-volume'));
  const [d, e] = unrelaxed.outputs;
  assert.equal(d.status, 'succeeded'); assert.equal(e.status, 'succeeded');
  assert.equal(d.artifact.value.values.density.status, 'unknown');
  assert.deepEqual(d.artifact.value.values.density.reasons, ['EXPLICIT_EQUILIBRIUM_VOLUME_REQUIRED']);
  assert.equal(e.artifact.value.values.youngModulus.status, 'known');
  assert.equal(e.artifact.value.values.specificStiffness.status, 'unknown');
  const mismatch = await runSyntheticCeramic(createSyntheticCeramicCase('shear-context-mismatch'));
  assert.equal(mismatch.outputs[0].artifact.value.values.density.status, 'known');
  assert.equal(mismatch.outputs[1].artifact.value.values.youngModulus.status, 'unknown');
  assert.deepEqual(mismatch.outputs[1].artifact.value.values.youngModulus.reasons, ['DECLARED_CONTEXT_MISMATCH']);
});

test('invalid identity units and serialized tokens cannot authorize native results', async () => {
  await assert.rejects(runSyntheticCeramic(createSyntheticCeramicCase('phase-mismatch')), { code: 'PHASE_MISMATCH' });
  const invalid = await runSyntheticCeramic(createSyntheticCeramicCase('invalid-unit'));
  assert.equal(invalid.outputs[0].status, 'succeeded');
  assert.equal(invalid.outputs[1].status, 'failed');
  assert.equal(invalid.outputs[1].code, 'UNSUPPORTED_CAPABILITY');
  const token = createSyntheticCeramicCase();
  await assert.rejects(runSyntheticCeramic(JSON.parse(JSON.stringify(token))), { code: 'HANDLE_INVALID' });
});
