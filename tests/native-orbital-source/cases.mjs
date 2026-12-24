import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { parseCube } from '../../dataviewer/orbitals/volume.mjs';
import { listNativeOrbitalSources, inspectNativeOrbitalSource } from '../../packages/sdk/src/orbital-source-native.mjs';
import { dispatchOrbitalSourceAgent } from '../../packages/sdk/src/orbital-source-agent.mjs';
import { inspectNativeOrbitalSource as inspectHeadlessOrbitalSource } from '../../apps/headless/src/native-orbital-source-host.mjs';
import { executePlannedChain } from '../../packages/chains/src/chain-executor.ts';

const water = 'water-b3lyp-631gstar';
const methane = 'methane-b3lyp-631gstar';
const indices = [0, 1, 262143];
const request = (datasetId = water, fieldId = 'mo4') => ({ datasetId, fieldId, indices });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const code = expected => error => error?.code === expected;
const command = (method, args) => JSON.stringify({ protocolVersion: 1, requestId: 'cohort-1', method, arguments: args });
const assets = [
  [water, 'mo4', 'data/water-b3lyp-631gstar/mo4.cube.gz', '1c1056c0101c441f56e8fd3afc6bd651351baeeb12a661b798324c789a6bf9c9'],
  [water, 'density', 'data/water-b3lyp-631gstar/density.cube.gz', 'cf5050f81a84ad220efff0b578848bb44439d453ffe7e56771b24da29a75c82a'],
  [methane, 'mo4', 'data/methane-b3lyp-631gstar/mo4.cube.gz', '7f6e03fbfb22d441daeabb4a4f80b1ad0c8b548bf2b957315b06ae33f36ea6fd']
];
export async function runNativeOrbitalSourceCases(run) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => { throw Error('Network access is forbidden in this cohort.'); };
  try {
    await run('installed manifest selection', async () => {
      const list = await listNativeOrbitalSources();
      assert.equal(list.length, 8);
      assert.ok(list.some(d => d.datasetId === methane && d.fields.some(f => f.fieldId === 'mo4')));
      assert.ok(list.some(d => d.datasetId === 'diamond-lda-gth-szv'));
      assert.ok(list.some(d => d.datasetId === 'materials-cloud-al-neutral'
        && d.fields.some(f => f.fieldId === 'neutral-electron-density')));
      assert.ok(Object.isFrozen(list));
      const reply = JSON.parse(await dispatchOrbitalSourceAgent(command('orbitals.source.list', [])));
      assert.equal(reply.ok, true);
      assert.deepEqual(reply.value, list);
    });
    for (const [datasetId, fieldId, file, hash] of assets) {
      await run(datasetId + '/' + fieldId, async () => {
        const compressed = await readFile('electronic-pipeline/fixtures/baseline-728871/' + file);
        assert.equal(sha(compressed), hash);
        const decoded = gunzipSync(compressed);
        const grid = parseCube(decoded.toString('utf8'));
        const result = await inspectNativeOrbitalSource(request(datasetId, fieldId));
        assert.equal(result.field.compressedSHA256, hash);
        assert.equal(result.field.textSHA256, sha(decoded));
        assert.equal(result.grid.voxelCount, grid.voxelCount);
        assert.deepEqual(result.samples, indices.map(index => ({ linearIndex: index, value: grid.values[index] })));
        assert.equal(result.representation, 'source-cube-parsed-float32');
        assert.equal(result.limits.wavefunction, 'not-reconstructed');
        assert.equal(result.limits.atomMapping, 'not-validated');
        assert.equal(result.limits.physicalAccuracy, 'not-qualified');
        assert.ok(Object.isFrozen(result.grid.atoms));
        const reply = JSON.parse(await dispatchOrbitalSourceAgent(command('orbitals.source.inspect', [request(datasetId, fieldId)])));
        assert.equal(reply.ok, true);
        const { observedAt: sdkTime, ...sdk } = result;
        const { observedAt: agentTime, ...agent } = reply.value;
        assert.ok(Number.isFinite(Date.parse(sdkTime)) && Number.isFinite(Date.parse(agentTime)));
        assert.deepEqual(agent, sdk);
      });
    }
    await run('32-sample real water output remains within shared bounds', async () => {
      const indices32 = Array.from({ length: 32 }, (_, index) => index);
      const result = await inspectNativeOrbitalSource({ datasetId: water, fieldId: 'density', indices: indices32 });
      assert.equal(result.samples.length, 32);
      assert.deepEqual(result.samples.map(sample => sample.linearIndex), indices32);
      assert.equal(result.operator, 'orbital-source.inspect@1');
    });
    await run('closed selection and bounds', async () => {
      await assert.rejects(inspectNativeOrbitalSource({ ...request(), url: 'https://example.invalid/' }), code('VALIDATION_FAILED'));
      await assert.rejects(inspectNativeOrbitalSource(request('unknown')), code('COVERAGE_UNAVAILABLE'));
      await assert.rejects(inspectNativeOrbitalSource(request(water, 'unknown')), code('COVERAGE_UNAVAILABLE'));
      await assert.rejects(inspectNativeOrbitalSource({ ...request(), indices: [262144] }), code('VALIDATION_FAILED'));
      await assert.rejects(inspectNativeOrbitalSource({ ...request(), indices: [1, 1] }), code('VALIDATION_FAILED'));
      await assert.rejects(inspectNativeOrbitalSource({ ...request(), indices: Array(33).fill(0) }), code('RESOURCE_LIMIT'));
      const reply = JSON.parse(await dispatchOrbitalSourceAgent(command('orbitals.source.inspect', [{ ...request(), provider: 'other' }])));
      assert.equal(reply.ok, false);
      assert.equal(reply.error.code, 'VALIDATION_FAILED');
      const forged = JSON.parse(await dispatchOrbitalSourceAgent('{"protocolVersion":1,"requestId":"x","method":"orbitals.source.inspect","arguments":[{"__proto__":{}}]}'));
      assert.equal(forged.ok, false);
    });
    await run('pre-aborted native and agent', async () => {
      const controller = new AbortController(); controller.abort();
      await assert.rejects(inspectNativeOrbitalSource(request(), controller.signal), code('CANCELLED'));
      const reply = JSON.parse(await dispatchOrbitalSourceAgent(command('orbitals.source.inspect', [request()]), controller.signal));
      assert.equal(reply.error.code, 'CANCELLED');
    });
    await run('headless host preflight rejects before clone and dispatch', async () => {
      let getterRead = false;
      const accessorSelection = { fieldId: 'mo4', indices: [0] };
      Object.defineProperty(accessorSelection, 'datasetId', { enumerable: true, get() { getterRead = true; return water; } });
      await assert.rejects(inspectHeadlessOrbitalSource(accessorSelection), code('SERIALIZATION_INVALID'));
      assert.equal(getterRead, false);
      await assert.rejects(inspectHeadlessOrbitalSource({ ...request(), indices: Array(33).fill(0) }), code('RESOURCE_LIMIT'));
      const valid = await inspectHeadlessOrbitalSource(request());
      assert.equal(valid.operator, 'orbital-source.inspect@1');
      assert.equal(valid.executionKind, 'native');
      assert.deepEqual(valid.samples.map(sample => sample.linearIndex), indices);
      const controller = new AbortController(); controller.abort();
      await assert.rejects(inspectHeadlessOrbitalSource(request(), controller.signal), code('CANCELLED'));
    });
    await run('shared output preflight rejects representative synthetic excess', async () => {
      const node = { id: 'inspect', operator: 'orbital-source.inspect@1', parameters: {}, binding: { input: 'selection' } };
      const plan = { definition: { schemaVersion: 1, id: 'orbital-output-bound-case', nodes: [node], outputs: ['inspect'],
        limits: { maxNodes: 1, concurrency: 1, timeoutMs: 1000, runTimeoutMs: 2000 } }, inputs: { selection: request() },
        order: ['inspect'], definitionSHA256: '0'.repeat(64), inputsSHA256: '1'.repeat(64) };
      const result = await executePlannedChain(plan, async () => ({ value: { synthetic: 'x'.repeat(131073) }, receipt: {} }),
        undefined, undefined, { maxArtifactBytes: 131072, maxTotalArtifactBytes: 131072, maxArtifactDepth: 12 });
      assert.equal(result.outputs[0].status, 'failed');
      assert.equal(result.outputs[0].code, 'RESOURCE_LIMIT');
      assert.equal(result.outputs[0].artifact, undefined);
    });
  } finally { globalThis.fetch = originalFetch; }
}
