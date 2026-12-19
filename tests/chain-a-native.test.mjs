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
      histogram('badHistogram', 'badProject')],
    outputs: ['histogram'], limits: { maxNodes: 8, concurrency: 2, timeoutMs: 1000, runTimeoutMs: 5000 } } };
}
test('typed projection and maintained histogram retain source, mapping and immutable output', async () => {
  const { inputs, definition } = fixture();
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
  const baseline = fixture();
  assert.equal(planChain(baseline.definition, baseline.inputs).order.length, 4);
  const changes = [
    [f => { f.definition.nodes[0].binding = { node: 'histogram', port: 'result' }; }, /cycle/],
    [f => { f.definition.nodes[1].binding.node = 'missing'; }, /missing node/],
    [f => { f.definition.nodes[1].binding = { input: 'geometry' }; }, /input port/],
    [f => { f.inputs.geometry.source.dimensionality = '2d'; f.inputs.geometry.source.sha256 = geometryContentHash(f.inputs.geometry, '2d'); }, /finite 3D required/],
    [f => { f.inputs.geometry.coordinatesAngstrom[0][0] = 1; }, /source binding/],
    [f => { f.definition.limits.maxNodes = 1; }, /definition or limits/],
    [f => { f.definition.nodes[0].parameters.callback = 'https://example.invalid'; }, /fields/],
    [f => { f.definition.nodes[1].binding.node = 'badHistogram'; }, /incompatible ports/],
    [f => { f.definition.limits.runTimeoutMs = 0; }, /definition or limits/]
  ];
  for (const [change, reason] of changes) { const f = fixture(); change(f); assert.throws(() => planChain(f.definition, f.inputs), reason); }
});
test('chain cancellation withholds in-flight results and retains completed independent artifacts', async () => {
  let release, started;
  const gate = new Promise(resolve => { release = resolve; });
  const ready = new Promise(resolve => { started = resolve; });
  class DelayedScheduler extends NativeScheduler {
    count = 0;
    schedule(task, options) {
      const delay = ++this.count === 2;
      return super.schedule(async signal => {
        const result = await task(signal);
        if (delay) { started(); await gate; }
        return result;
      }, options);
    }
  }
  const scheduler = new DelayedScheduler({ concurrency: 4 });
  const f = fixture(), controller = new AbortController();
  f.definition.nodes[2].parameters.indices = [0, 1];
  const pending = executeChain(f.definition, f.inputs, controller.signal, scheduler);
  await ready;
  await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  const result = await pending;
  assert.equal(result.results.find(r => r.id === 'project').status, 'succeeded');
  assert.equal(result.results.find(r => r.id === 'histogram').status, 'succeeded');
  assert.equal(result.results.find(r => r.id === 'badProject').status, 'cancelled');
  assert.equal(result.results.find(r => r.id === 'badProject').artifact, undefined);
  assert.equal(scheduler.snapshot().running, 1);
  release(); await scheduler.drained(); scheduler.close();
  assert.equal(result.results.find(r => r.id === 'badProject').artifact, undefined);
});
test('caller cancellation removes queued chain work', async () => {
  const scheduler = new NativeScheduler({ concurrency: 1 });
  let finish;
  const occupied = scheduler.schedule(() => new Promise(resolve => { finish = resolve; }), { runId: 'occupied' });
  await Promise.resolve();
  const f = fixture(), controller = new AbortController();
  const pending = executeChain(f.definition, f.inputs, controller.signal, scheduler);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(scheduler.snapshot().queued > 0);
  controller.abort();
  const result = await pending;
  assert.ok(result.results.every(r => r.status === 'cancelled' && !r.artifact));
  assert.equal(scheduler.snapshot().queued, 0);
  finish(); await occupied; await scheduler.drained(); scheduler.close();
});
test('whole-run deadline cancels queued chain work before the per-node deadline', async () => {
  const scheduler = new NativeScheduler({ concurrency: 1 });
  let finish;
  const task = scheduler.schedule(() => new Promise(resolve => { finish = resolve; }), { runId: 'occupied' });
  await Promise.resolve();
  const f = fixture(); f.definition.limits.runTimeoutMs = 20;
  try {
    const result = await executeChain(f.definition, f.inputs, undefined, scheduler);
    assert.ok(result.results.every(r => r.status === 'timed-out' && !r.artifact));
    assert.equal(scheduler.snapshot().running, 1);
    assert.equal(scheduler.snapshot().queued, 0);
  } finally { finish('done'); await task; await scheduler.drained(); scheduler.close(); }
});
test('per-node timeout skips dependents while the whole-run budget remains available', async () => {
  const scheduler = new NativeScheduler({ concurrency: 1 });
  let finish;
  const task = scheduler.schedule(() => new Promise(resolve => { finish = resolve; }), { runId: 'occupied' });
  await Promise.resolve();
  const f = fixture(); f.definition.limits.timeoutMs = 20;
  try {
    const result = await executeChain(f.definition, f.inputs, undefined, scheduler);
    assert.equal(result.results.find(r => r.id === 'project').status, 'timed-out');
    assert.equal(result.results.find(r => r.id === 'histogram').status, 'skipped');
    assert.equal(scheduler.snapshot().queued, 0);
  } finally { finish('done'); await task; await scheduler.drained(); scheduler.close(); }
});
