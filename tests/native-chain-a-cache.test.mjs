import test from 'node:test';
import assert from 'node:assert/strict';
import { createCachedChainAExecutor, geometryContentHash } from '../packages/chains/src/chain-a.ts';
import { NativeScheduler } from '../packages/runner/src/scheduler.ts';

const geometry = async (id, distance = 1) => {
  const points = { coordinatesAngstrom: [[0,0,0],[distance,0,0],[0,2,0]], siteLabels: ['a','b','c'] };
  return { ...points, source: { id, representation: 'authored finite points', dimensionality: 'finite-3d',
    sha256: await geometryContentHash(points, 'finite-3d') } };
};
const definition = () => ({
  schemaVersion: 1, id: 'cacheStudy', limits: { maxNodes: 4, concurrency: 2, timeoutMs: 1000, runTimeoutMs: 5000 },
  nodes: ['A','B'].flatMap(branch => [
    { id: 'project' + branch, operator: 'project-finite-points@1',
      parameters: { indices: [0,1,2], name: 'points', binEdgesAngstrom: [0,1,3,5] }, binding: { input: branch } },
    { id: 'hist' + branch, operator: 'pair-distance-histogram@1', parameters: {},
      binding: { node: 'project' + branch, port: 'result' } }
  ]), outputs: ['histA','histB']
});
const successes = run => assert.ok(run.results.every(node => node.status === 'succeeded'));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

test('native completed results reuse and invalidate only changed descendants', async () => {
  const executor = createCachedChainAExecutor();
  const inputs = { A: await geometry('sourceA'), B: await geometry('sourceB') };
  const def = definition();
  const first = await executor.execute(def, inputs); successes(first);
  assert.equal(executor.snapshot().computations, 4);
  const metrics = first.results.find(node => node.id === 'histA').artifact.value.metrics;
  assert.equal(metrics.find(metric => metric.label === 'Total unordered pair count').value, 3);
  assert.equal(metrics.find(metric => metric.label === 'Minimum pair separation').value, 1);
  assert.ok(Math.abs(metrics.find(metric => metric.label === 'Maximum pair separation').value - Math.sqrt(5)) < 1e-12);
  const repeat = await executor.execute(def, inputs); successes(repeat);
  assert.deepEqual(repeat.results, first.results);
  assert.equal(executor.snapshot().computations, 4);
  assert.equal(executor.snapshot().hits, 4);
  const changed = definition(); changed.nodes[0].parameters.binEdgesAngstrom = [0,2,3,5];
  const next = await executor.execute(changed, inputs); successes(next);
  assert.equal(executor.snapshot().computations, 6);
  assert.equal(executor.snapshot().hits, 6);
  assert.notEqual(next.results.find(n => n.id === 'histA').artifact.sha256, first.results.find(n => n.id === 'histA').artifact.sha256);
  assert.deepEqual(next.results.find(n => n.id === 'histB'), first.results.find(n => n.id === 'histB'));
  const changedInput = { ...inputs, A: await geometry('sourceA', 1.5) };
  await executor.execute(def, changedInput);
  assert.equal(executor.snapshot().computations, 8);
  assert.equal(executor.snapshot().hits, 8);
});

test('capture precedes caller mutation, bounded eviction, and imported output cannot seed', async () => {
  const executor = createCachedChainAExecutor({ maxEntries: 2, maxBytes: 1048576 });
  const def = definition(); def.nodes = def.nodes.slice(0,2); def.outputs = ['histA'];
  const inputs = { A: await geometry('sourceA') };
  const pending = executor.execute(def, inputs);
  def.nodes[0].parameters.name = 'mutated';
  inputs.A.coordinatesAngstrom[1][0] = 9;
  const result = await pending; successes(result);
  assert.equal(result.inputs.A.coordinatesAngstrom[1][0], 1);
  const next = await executor.execute(def, { A: await geometry('sourceA', 2) }); successes(next);
  assert.equal(executor.snapshot().entries, 2);
  assert.ok(executor.snapshot().evictions >= 2);
  const before = executor.snapshot();
  await assert.rejects(executor.execute(JSON.parse(JSON.stringify(result)), {}));
  assert.equal(executor.snapshot().entries, before.entries);
  await executor.execute(definitionSingle(), { A: await geometry('sourceA') });
  assert.ok(executor.snapshot().computations > before.computations);
  assert.throws(() => createCachedChainAExecutor({ maxEntries: 65, maxBytes: 1048576 }));
});
function definitionSingle() {
  const def = definition(); def.nodes = def.nodes.slice(0,2); def.outputs = ['histA']; return def;
}

test('cancelled and timed-out late native results never populate cache or release active slots early', { timeout: 10000 }, async () => {
  for (const mode of ['cancel', 'timeout']) {
    const reached = deferred(), release = deferred();
    const timers = [];
    const clock = { after(_ms, callback) { const timer = { callback, cleared: false }; timers.push(timer); return () => { timer.cleared = true; }; } };
    class DelayedScheduler extends NativeScheduler {
      scheduleTracked(task, options) {
        return super.scheduleTracked(async signal => {
          const value = await task(signal);
          reached.resolve(); await release.promise; return value;
        }, options);
      }
    }
    const scheduler = new DelayedScheduler({ concurrency: 1, clock });
    const executor = createCachedChainAExecutor();
    const controller = new AbortController();
    const pending = executor.execute(definitionSingle(), { A: await geometry('sourceA') }, controller.signal, scheduler);
    await reached.promise;
    if (mode === 'cancel') controller.abort();
    else timers.find(timer => !timer.cleared).callback();
    const result = await pending;
    assert.notEqual(result.results[0].status, 'succeeded');
    assert.equal(executor.snapshot().entries, 0);
    assert.equal(scheduler.snapshot().running, 1);
    release.resolve(); await scheduler.drained();
    assert.equal(scheduler.snapshot().running, 0);
    assert.equal(executor.snapshot().entries, 0);
    const fresh = await executor.execute(definitionSingle(), { A: await geometry('sourceA') }); successes(fresh);
    assert.equal(executor.snapshot().hits, 0);
    scheduler.close();
  }
});
