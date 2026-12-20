// Hosted-only synthetic handoff checks. No source-reference or measured records are admitted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSyntheticZTCase, runSyntheticZT } from '../packages/chains/src/chain-zt.ts';
import { canonical } from '../packages/imports/src/json.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';

test('native synthetic reference retains exact bindings and nominal ZT', async () => {
  const run = await runSyntheticZT(createSyntheticZTCase());
  const node = run.outputs[0];
  assert.equal(node.status, 'succeeded');
  const result = node.artifact.value;
  assert.equal(result.status, 'known');
  assert.equal(result.record.value.kind, 'scalar');
  assert.equal(result.record.value.value.status, 'known');
  // Independent nominal arithmetic 200 uV/K, 100000 S/m, 500 K, 2 W/(m*K).
  assert.ok(Math.abs(result.record.value.value.value - 1) <= 1e-12);
  assert.equal(result.record.subject.id, run.inputs.bundle.specimen.id);
  assert.equal(run.inputs.bundle.specimen.phaseId, run.inputs.bundle.phase.id);
  assert.equal(result.record.uncertainty.kind, 'unknown');
  assert.equal(result.record.provenance.origin, 'synthetic_fixture');
  assert.equal(result.record.conditions.electricalBoundary, 'open-circuit');
  assert.equal(node.receipt.inputSHA256, run.inputsSHA256);
  assert.equal(node.receipt.outputSHA256, await sha256Text(canonical(result)));
  assert.equal(node.receipt.scientificAdmission, false);
});

test('native unknowns preserve boundary, phase and temperature failures', async () => {
  for (const [name, code] of [['thermal-boundary', 'OPEN_CIRCUIT_REQUIRED'],
    ['phase-mismatch', 'PHASE_MISMATCH'], ['temperature-mismatch', 'CONTEXT_MISMATCH']]) {
    const run = await runSyntheticZT(createSyntheticZTCase(name));
    const node = run.outputs[0];
    assert.equal(node.status, 'succeeded');
    assert.equal(node.artifact.value.status, 'unknown');
    assert.ok(node.artifact.value.reasons.some(reason => reason.code === code));
  }
});

test('serialized tokens and cancelled execution cannot produce a native result', async () => {
  const token = createSyntheticZTCase();
  await assert.rejects(runSyntheticZT(JSON.parse(JSON.stringify(token))), { code: 'HANDLE_INVALID' });
  const controller = new AbortController();
  controller.abort();
  const run = await runSyntheticZT(token, controller.signal);
  assert.equal(run.outputs[0].status, 'cancelled');
  assert.equal(run.outputs[0].artifact, undefined);
});
