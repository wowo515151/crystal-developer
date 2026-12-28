import assert from 'node:assert/strict';
import { listNativeCafesDerivedFields, inspectNativeCafesDerivedField } from '../packages/sdk/src/cafes-derived-native.mjs';
import { dispatchCafesDerivedAgent } from '../packages/sdk/src/cafes-derived-agent.mjs';
const selections = listNativeCafesDerivedFields();
assert.equal(selections.length, 2);
const results = [];
for (const { sampleId, kind } of selections) {
  const selection = { sampleId, field: kind, indices: [0, 1] };
  const result = await inspectNativeCafesDerivedField(selection);
  assert.match(result.derivedCubeSHA256, /^[a-f0-9]{64}$/);
  assert.ok(result.voxelCount >= 2 && result.voxelCount <= 35000);
  assert.ok(result.samples.every(s => Number.isFinite(s.value)));
  assert.equal(result.source.license, 'CC BY 4.0');
  assert.equal(result.sourceSpin, 0);
  assert.match(result.spinSemantics, /source spin=0/u);
  assert.equal(result.sourceOrbitalOccupation, kind === 'rhf-mo' ? 2 : null);
  assert.match(result.fieldSemantics, kind === 'rhf-mo' ? /source RHF spatial/u : /spin-summed unrelaxed CCSD/u);
  assert.equal(result.solverRun, false);
  const reply = JSON.parse(await dispatchCafesDerivedAgent(JSON.stringify({ protocolVersion: 1,
    requestId: 'cafes-derived-check', method: 'cafes.derived.inspect', arguments: [selection] })));
  assert.equal(reply.ok, true); assert.deepEqual(reply.value, result);
  results.push(result);
}
assert.notEqual(results[0].source.compressedPayloadSHA256, results[1].source.compressedPayloadSHA256);
assert.notEqual(results[0].derivedCubeSHA256, results[1].derivedCubeSHA256);
const code = expected => error => error?.code === expected;
await assert.rejects(inspectNativeCafesDerivedField({ sampleId: 'qm9_999999:frame-999999', field: 'rhf-mo', indices: [] }), code('COVERAGE_UNAVAILABLE'));
await assert.rejects(inspectNativeCafesDerivedField({ sampleId: selections[0].sampleId, field: selections[0].kind, indices: [0, 0] }), code('VALIDATION_FAILED'));
await assert.rejects(inspectNativeCafesDerivedField({ sampleId: selections[0].sampleId, field: selections[0].kind, indices: [] }, AbortSignal.abort()), code('CANCELLED'));
console.log('CAFES derived field checks passed', JSON.stringify(results.map(r => ({ sampleId: r.sampleId, field: r.field,
  derivedCubeSHA256: r.derivedCubeSHA256, voxelCount: r.voxelCount, source: r.source, gridPolicy: r.gridPolicy }))));
