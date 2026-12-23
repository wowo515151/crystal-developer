import assert from 'node:assert/strict';
import { listNativeOrbitalSources, inspectNativeOrbitalSource } from '../../packages/sdk/src/orbital-source-native.mjs';
import { dispatchOrbitalSourceAgent } from '../../packages/sdk/src/orbital-source-agent.mjs';

export async function runDensityCases(step) {
  const selection = { datasetId: 'materials-cloud-al-neutral', fieldId: 'neutral-electron-density', indices: [0, 1] };
  let observed;
  await step('reviewed density listing', async () => {
    const list = await listNativeOrbitalSources();
    assert.equal(list.filter(d => d.datasetId === selection.datasetId).length, 1);
    assert.equal(list.some(d => d.datasetId === 'materialscloud-nio-down-projectors'), false);
  });
  await step('stored aluminum density', async () => {
    observed = await inspectNativeOrbitalSource(selection);
    assert.equal(observed.host, 'fixed-materials-cloud-density@1');
    assert.equal(observed.field.quantity, 'electron-density'); assert.equal(observed.field.units, 'electron/bohr^3');
    assert.equal(observed.field.compressedSHA256, 'c4f4607b232ea1e03cd3124e03a733aafddbeb3f96143b5a0f42f53dc244e0a8');
    assert.equal(observed.dataset.source.doi, '10.24435/materialscloud:1p-1m');
    assert.equal(observed.dataset.source.license, 'CC BY 4.0');
    assert.ok(observed.dataset.source.creators.length > 0 && observed.dataset.provenance.changes);
    assert.deepEqual(observed.samples.map(s => s.linearIndex), [0, 1]);
    assert.ok(observed.samples.every(s => Number.isFinite(s.value)));
  });
  await step('serialized selected density', async () => {
    const command = { protocolVersion: 1, requestId: 'density-proof', method: 'orbitals.source.inspect', arguments: [selection] };
    const response = JSON.parse(await dispatchOrbitalSourceAgent(JSON.stringify(command)));
    assert.equal(response.ok, true); assert.equal(response.value.field.textSHA256, observed.field.textSHA256);
    assert.deepEqual(response.value.samples, observed.samples);
  });
  await step('held source and invalid index', async () => {
    await assert.rejects(inspectNativeOrbitalSource({ datasetId: 'materialscloud-nio-down-projectors', fieldId: 'nio-dn-00001', indices: [0] }), e => e.code === 'COVERAGE_UNAVAILABLE');
    await assert.rejects(inspectNativeOrbitalSource({ ...selection, indices: [-1] }), e => e.code === 'VALIDATION_FAILED');
    const abort = new AbortController(); abort.abort();
    await assert.rejects(inspectNativeOrbitalSource(selection, abort.signal), e => e.code === 'CANCELLED');
  });
}
