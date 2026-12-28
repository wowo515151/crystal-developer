import assert from 'node:assert/strict';
import { listNativeCafesCatalogueFields, inspectNativeCafesCatalogueField } from '../packages/sdk/src/cafes-catalogue-derived.mjs';
import { dispatchCafesCatalogueDerivedAgent } from '../packages/sdk/src/cafes-catalogue-derived-agent.mjs';
const catalogue = await listNativeCafesCatalogueFields();
assert.equal(catalogue.length, 100);
const selections = [
  { sampleId: 'qm9_000001:frame-000217', field: 'rhf-mo', index: 1, indices: [0, 1] },
  { sampleId: 'qm9_000002:frame-000226', field: 'ccsd-density', indices: [0, 1] },
  { sampleId: 'qm9_000003:frame-000322', field: 'rhf-mo', index: 24, indices: [0, 1] }
];
const results = [];
for (const selection of selections) {
  const result = await inspectNativeCafesCatalogueField(selection);
  assert.equal(result.sourceOrbitalIndex, selection.index ?? null);
  assert.equal(selection.field === 'rhf-mo' ? Number.isFinite(result.sourceOrbitalOccupation)
    : result.sourceOrbitalOccupation === null, true);
  assert.equal(result.sourceSpin, 0);
  assert.equal(typeof result.spinSemantics, 'string');
  assert.equal(typeof result.fieldSemantics, 'string');
  assert.ok(result.voxelCount >= 2 && result.voxelCount <= 35000);
  assert.match(result.derivedCubeSHA256, /^[a-f0-9]{64}$/);
  assert.ok(result.samples.every(s => Number.isFinite(s.value)));
  const reply = JSON.parse(await dispatchCafesCatalogueDerivedAgent(JSON.stringify({ protocolVersion: 1,
    requestId: 'cafes-catalogue-check', method: 'cafes.catalogue.derived.inspect', arguments: [selection] })));
  assert.equal(reply.ok, true); assert.deepEqual(reply.value, result); results.push(result);
}
assert.equal(new Set(results.map(r => r.derivedCubeSHA256)).size, 3);
const code = expected => error => error?.code === expected;
await assert.rejects(inspectNativeCafesCatalogueField({ ...selections[0], index: 35 }), code('COVERAGE_UNAVAILABLE'));
await assert.rejects(inspectNativeCafesCatalogueField({ ...selections[0], sampleId: 'qm9_999999:frame-999999' }), code('COVERAGE_UNAVAILABLE'));
await assert.rejects(inspectNativeCafesCatalogueField(selections[0], AbortSignal.abort()), code('CANCELLED'));
console.log('CAFES catalogue derived checks passed', JSON.stringify(results.map(r => ({ sampleId: r.sampleId,
  field: r.field, sourceOrbitalIndex: r.sourceOrbitalIndex, derivedCubeSHA256: r.derivedCubeSHA256, voxelCount: r.voxelCount }))));
