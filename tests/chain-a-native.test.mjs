import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { executeChain, geometryContentHash, planChain } from '../packages/chains/src/chain-a.ts';
import { NativeScheduler } from '../packages/runner/src/scheduler.ts';

test('historical inventory and reviewed successor fingerprints match their declared sources', () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const digest = text => createHash('sha256').update(text).digest('hex');
  const base = read('docs/chain-a-inventory.json');
  const inventory = JSON.parse(base);
  const overlay = JSON.parse(read('docs/chain-a-inventory-successors.json'));
  assert.equal(inventory.schemaVersion, 1);
  assert.equal(inventory.entries.length, 15);
  assert.equal(overlay.schemaVersion, 1);
  assert.equal(digest(base), overlay.baseInventorySHA256LF);
  assert.equal(overlay.successors.length, 1);
  const successor = overlay.successors[0];
  assert.equal(successor.path, 'packages/runner/src/bridge.ts');
  assert.equal(successor.sourceCommit, '8e5545643965f5ef33b60771601af5056273f429');
  const current = JSON.parse(read('docs/chain-a-inventory-current.json'));
  assert.equal(current.schemaVersion, 1);
  assert.equal(current.baseInventorySHA256LF, digest(base));
  assert.equal(current.priorOverlaySHA256LF, digest(read('docs/chain-a-inventory-successors.json')));
  assert.equal(current.sourceCommit, 'd325f384ff9a8911543f1095c7ba173a980d1afc');
  assert.deepEqual(current.entries.map(e => e.path), inventory.entries.map(e => e.path));
  for (const entry of inventory.entries) {
    if (entry.path === successor.path) assert.equal(entry.sha256LF, successor.historicalSHA256LF);
    const pin = current.entries.find(e => e.path === entry.path);
    assert.equal(digest(read(entry.path)), pin.sha256LF, entry.path);
  }
});

async function fixture() {
  const geometry = { coordinatesAngstrom: [[0,0,0],[3,0,0],[0,4,0],[201,0,0]], siteLabels: ['A','B','C','D'] };
  geometry.source = { id: 'synthetic', representation: 'hand-authored finite points', dimensionality: 'finite-3d',
    sha256: await geometryContentHash(geometry, 'finite-3d') };
  const project = (id, indices) => ({ id, operator: 'project-finite-points@1',
    parameters: { indices, name: id, binEdgesAngstrom: [0, 3, 4, 5] }, binding: { input: 'geometry' } });
  const histogram = (id, node) => ({ id, operator: 'pair-distance-histogram@1', parameters: {}, binding: { node, port: 'result' } });
  return { inputs: { geometry }, definition: { schemaVersion: 1, id: 'chainA',
    nodes: [project('project', [0,1,2]), histogram('histogram', 'project'), project('badProject', [0,3]),
      histogram('badHistogram', 'badProject')],
    outputs: ['histogram'], limits: { maxNodes: 8, concurrency: 2, timeoutMs: 1000, runTimeoutMs: 5000 } } };
}
test('typed projection and maintained histogram retain source, mapping and immutable output', async () => {
  const { inputs, definition } = await fixture();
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
  const { inputs, definition } = await fixture();
  // A downstream node cannot consume a histogram result as a histogram input.
  definition.nodes.push({ id: 'badAgain', operator: 'pair-distance-histogram@1', parameters: {}, binding: { node: 'badHistogram', port: 'result' } });
  await assert.rejects(() => planChain(definition, inputs), /incompatible ports/);
  definition.nodes.pop();
  // A second consumer of the valid projection completes alongside the failed branch.
  const result = await executeChain(definition, inputs);
  assert.equal(result.results.find(r => r.id === 'badProject').status, 'failed');
  assert.equal(result.results.find(r => r.id === 'badHistogram').status, 'skipped');
  assert.equal(result.results.find(r => r.id === 'histogram').status, 'succeeded');
});
test('preflight rejects cycles, missing ports, incompatible edges, 2D, tampering and limits', async () => {
  const baseline = await fixture();
  assert.equal((await planChain(baseline.definition, baseline.inputs)).order.length, 4);
  const changes = [
    [f => { f.definition.nodes[0].binding = { node: 'histogram', port: 'result' }; }, /cycle/],
    [f => { f.definition.nodes[1].binding.node = 'missing'; }, /missing node/],
    [f => { f.definition.nodes[1].binding = { input: 'geometry' }; }, /input port/],
    [async f => { f.inputs.geometry.source.dimensionality = '2d'; f.inputs.geometry.source.sha256 = await geometryContentHash(f.inputs.geometry, '2d'); }, /finite 3D required/],
    [f => { f.inputs.geometry.coordinatesAngstrom[0][0] = 1; }, /source binding/],
    [f => { f.definition.limits.maxNodes = 1; }, /definition or limits/],
    [f => { f.definition.nodes[0].parameters.callback = 'https://example.invalid'; }, /fields/],
    [f => { f.definition.nodes[1].binding.node = 'badHistogram'; }, /incompatible ports/],
    [f => { f.definition.limits.runTimeoutMs = 0; }, /definition or limits/]
  ];
  for (const [change, reason] of changes) { const f = await fixture(); await change(f); await assert.rejects(() => planChain(f.definition, f.inputs), reason); }
});
test('chain cancellation withholds in-flight results and retains completed independent artifacts', async () => {
  let release, started, histogramDone;
  const gate = new Promise(resolve => { release = resolve; });
  const ready = new Promise(resolve => { started = resolve; });
  const completed = new Promise(resolve => { histogramDone = resolve; });
  class DelayedScheduler extends NativeScheduler {
    scheduleTracked(task, options) {
      const delay = options.runId.endsWith(':badProject');
      return super.scheduleTracked(async signal => {
        const result = await task(signal);
        if (options.runId.endsWith(':histogram')) histogramDone();
        if (delay) { started(); await gate; }
        return result;
      }, options);
    }
  }
  const scheduler = new DelayedScheduler({ concurrency: 4 });
  const f = await fixture(), controller = new AbortController();
  f.definition.nodes[2].parameters.indices = [0, 1];
  const pending = executeChain(f.definition, f.inputs, controller.signal, scheduler);
  await Promise.all([ready, completed]);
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
  let queued;
  const ready = new Promise(resolve => { queued = resolve; });
  class ObservedScheduler extends NativeScheduler {
    scheduleTracked(task, options) {
      const result = super.scheduleTracked(task, options);
      if (options.runId.startsWith('chainA:')) queued();
      return result;
    }
  }
  const scheduler = new ObservedScheduler({ concurrency: 1 });
  let finish;
  const occupied = scheduler.schedule(() => new Promise(resolve => { finish = resolve; }), { runId: 'occupied' });
  await Promise.resolve();
  const f = await fixture(), controller = new AbortController();
  const pending = executeChain(f.definition, f.inputs, controller.signal, scheduler);
  await ready;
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
  const f = await fixture(); f.definition.limits.runTimeoutMs = 20;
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
  const f = await fixture(); f.definition.limits.timeoutMs = 20;
  try {
    const result = await executeChain(f.definition, f.inputs, undefined, scheduler);
    assert.equal(result.results.find(r => r.id === 'project').status, 'timed-out');
    assert.equal(result.results.find(r => r.id === 'histogram').status, 'skipped');
    assert.equal(scheduler.snapshot().queued, 0);
  } finally { finish('done'); await task; await scheduler.drained(); scheduler.close(); }
});
