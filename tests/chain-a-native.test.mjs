import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { executeChain, geometryContentHash, planChain } from '../packages/chains/src/chain-a.ts';
import { NativeScheduler } from '../packages/runner/src/scheduler.ts';

test('selected inventory fingerprints match the local source text', () => {
  const inventory = JSON.parse(readFileSync(new URL('../docs/chain-a-inventory.json', import.meta.url), 'utf8'));
  assert.equal(inventory.schemaVersion, 1);
  assert.equal(inventory.entries.length, 15);
  for (const entry of inventory.entries) {
    const source = readFileSync(new URL('../' + entry.path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    assert.equal(createHash('sha256').update(source).digest('hex'), entry.sha256LF, entry.path);
  }
});

function fixture() {
  const geometry = { coordinatesAngstrom: [[0,0,0],[3,0,0],[0,4,0],[201,0,0]], siteLabels: ['A','B','C','D'] };
  geometry.source = { id: 'synthetic', representation: 'hand-authored finite points', dimensionality: 'finite-3d',
    sha256: geometryContentHash(geometry, 'finite-3d') };
  const project = (id, indices) => ({ id, operator: 'project-finite-points@1',
    parameters: { indices, name: id, binEdgesAngstrom: [0, 3, 4, 5] }, binding: { input: 'geometry' } });
  const histogram = (id, node) => ({ id, operator: 'pair-distance-histogram@1', parameters: {}, binding: { node, port: 'result' } });
  return { inputs: { geometry }, definition: { schemaVersion: 1, id: 'chainA',
    nodes: [project('project', [0,1,2]), histogram('histogram', 'project'), project('badProject', [0,3]),
      histogram('badHistogram', 'badProject'), histogram('dependent', 'badHistogram')],
    outputs: ['histogram'], limits: { maxNodes: 8, concurrency: 2, timeoutMs: 1000 } } };
}
test('typed projection and maintained histogram retain source, mapping and immutable output', async () => {
  const { inputs, definition } = fixture(); definition.nodes.pop();
  const pending = executeChain(definition, inputs);
  inputs.geometry.coordinatesAngstrom[1][0] = 99;
  const result = await pending;
  assert.equal(result.executionKind, 'native');
  assert.equal(result.outputs[0].status, 'succeeded');
  const projection = result.results.find(r => r.id === 'project');
  assert.deepEqual(projection.receipt.siteIndices, [0,1,2]);
  assert.equal(projection.receipt.source.id, 'synthetic');
  assert.equal(result.outputs[0].artifact.value.pairMeasurement.distanceAngstrom, 5);
  assert.equal(result.outputs[0].receipt.inputSHA256, projection.artifact.sha256);
  assert.ok(Object.isFrozen(result.outputs[0].artifact.value.metrics));
  assert.equal(result.results.find(r => r.id === 'badProject').status, 'failed');
  assert.equal(result.results.find(r => r.id === 'badHistogram').status, 'skipped');
});
test('failed branch skips its dependent while independent output survives', async () => {
  const { inputs, definition } = fixture();
  definition.nodes.pop();
  // A downstream node cannot consume a histogram result as a histogram input.
  definition.nodes.push({ id: 'badAgain', operator: 'pair-distance-histogram@1', parameters: {}, binding: { node: 'badHistogram', port: 'result' } });
  assert.throws(() => planChain(definition, inputs), /incompatible ports/);
  definition.nodes.pop();
  // A second consumer of the valid projection completes alongside the failed branch.
  const result = await executeChain(definition, inputs);
  assert.equal(result.results.find(r => r.id === 'badProject').status, 'failed');
  assert.equal(result.results.find(r => r.id === 'badHistogram').status, 'skipped');
  assert.equal(result.results.find(r => r.id === 'histogram').status, 'succeeded');
});
test('preflight rejects cycles, missing ports, incompatible edges, 2D, tampering and limits', () => {
  const changes = [
    f => { f.definition.nodes[0].binding = { node: 'histogram', port: 'result' }; },
    f => { f.definition.nodes[1].binding.node = 'missing'; },
    f => { f.definition.nodes[1].binding = { input: 'geometry' }; },
    f => { f.inputs.geometry.source.dimensionality = '2d'; f.inputs.geometry.source.sha256 = geometryContentHash(f.inputs.geometry, '2d'); },
    f => { f.inputs.geometry.coordinatesAngstrom[0][0] = 1; },
    f => { f.definition.limits.maxNodes = 1; },
    f => { f.definition.nodes[0].parameters.callback = 'https://example.invalid'; }
  ];
  for (const change of changes) { const f = fixture(); change(f); assert.throws(() => planChain(f.definition, f.inputs)); }
});
test('cancellation rejects queued work and retains scheduler slot until late settlement', async () => {
  const f = fixture(), controller = new AbortController(); controller.abort();
  f.definition.nodes.pop();
  const result = await executeChain(f.definition, f.inputs, controller.signal);
  assert.ok(result.results.every(r => r.status === 'cancelled' && !r.artifact));
  const scheduler = new NativeScheduler({ concurrency: 1 });
  let finish;
  const stop = new AbortController();
  const task = scheduler.schedule(() => new Promise(resolve => { finish = resolve; }), { runId: 'late', signal: stop.signal });
  await Promise.resolve(); stop.abort();
  await assert.rejects(task, { code: 'CANCELLED' });
  assert.equal(scheduler.snapshot().running, 1);
  finish('late'); await scheduler.drained();
  assert.equal(scheduler.snapshot().running, 0); scheduler.close();
});
