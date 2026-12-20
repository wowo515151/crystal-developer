import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getEventListeners } from 'node:events';
import { syntheticChainAGraph, executeChainAGraph, inspectChainAGraph } from '../packages/chains/src/chain-a-graph.ts';
import { NativeScheduler } from '../packages/runner/src/scheduler.ts';
import { createNativeHistogramHost, executeNativeChainAGraph } from '../packages/runner/src/native-histogram-host.mjs';

test('native worker exit, independent branches and cancellation share bounded slots', async () => {
  const { definition, inputs } = await syntheticChainAGraph();
  const baseline = await executeChainAGraph(definition, inputs);
  const scheduler = new NativeScheduler({ concurrency: 2 });
  const events = [], signals = [], abort = new AbortController();
  let peak = 0;
  const record = event => {
    events.push(event);
    peak = Math.max(peak, scheduler.snapshot().running);
  };
  const healthyHost = createNativeHistogramHost(record);
  const cancelWorker = createNativeHistogramHost(event => {
    record({ ...event, run: 'cancelled' });
    if (event.type === 'dispatched') abort.abort();
  });
  const cancelledHost = (input, signal) => { signals.push(signal); return cancelWorker(input, signal); };
  const failureHost = async (input, signal) => {
    if (input.coordinatesAngstrom[1][0] === 2) throw Object.assign(Error('Declared branch failure'), { code: 'OPERATOR_FAILED' });
    return healthyHost(input, signal);
  };
  const [healthy, cancelled, failed] = await Promise.all([
    executeNativeChainAGraph(definition, inputs, undefined, scheduler, record),
    executeChainAGraph(definition, inputs, abort.signal, scheduler, cancelledHost),
    executeChainAGraph(definition, inputs, undefined, scheduler, failureHost)
  ]);
  await scheduler.drained();
  assert.deepEqual(healthy, baseline);
  const nodes = result => Object.fromEntries(result.results.map(n => [n.id, n]));
  const stopped = nodes(cancelled), branch = nodes(failed);
  assert.ok(abort.signal.aborted);
  assert.ok(['cancelled', 'skipped'].includes(stopped.leftHist.status));
  assert.ok(['cancelled', 'skipped'].includes(stopped.rightHist.status));
  assert.equal(stopped.leftHist.artifact, undefined);
  assert.equal(stopped.rightHist.artifact, undefined);
  assert.equal(branch.leftHist.status, 'succeeded');
  assert.equal(branch.rightHist.status, 'failed');
  assert.equal(branch.rightHist.code, 'OPERATOR_FAILED');
  assert.equal(branch.compare.status, 'skipped');
  assert.equal(branch.rightHist.artifact, undefined);
  assert.equal((await inspectChainAGraph(failed, definition, inputs)).trust, 'integrity-checked-untrusted');
  assert.ok(events.some(e => e.run === 'cancelled' && e.type === 'dispatched'));
  assert.ok(events.some(e => e.run === 'cancelled' && e.type === 'exited'));
  assert.equal(events.filter(e => e.type === 'spawned').length, events.filter(e => e.type === 'exited').length);
  assert.equal(peak, 2);
  assert.equal(scheduler.snapshot().running, 0);
  assert.ok(signals.length > 0 && signals.every(signal => getEventListeners(signal, 'abort').length === 0));
  assert.equal(getEventListeners(abort.signal, 'abort').length, 0);
  const saved = JSON.stringify(cancelled);
  const subsequent = await executeNativeChainAGraph(definition, inputs, undefined, scheduler, record);
  await scheduler.drained();
  assert.deepEqual(subsequent, baseline);
  assert.equal(JSON.stringify(cancelled), saved);
  assert.equal(events.filter(e => e.type === 'spawned').length, events.filter(e => e.type === 'exited').length);
  scheduler.close();
  console.log('CHAIN_WORKER_INTEGRITY_RESULT=' + JSON.stringify({
    peak, spawned: events.filter(e => e.type === 'spawned').length, dispatched: events.filter(e => e.type === 'dispatched').length,
    exited: events.filter(e => e.type === 'exited').length, healthyParity: true,
    independentFailure: true, cancelledArtifactsAbsent: true, subsequentParity: true
  }));
});

test('shared scheduler cancellation retains the worker slot until exit without stopping its sibling', async () => {
  const { definition, inputs } = structuredClone(await syntheticChainAGraph());
  definition.nodes[0].parameters.name = 'leftFixture';
  definition.nodes[2].parameters.name = 'rightFixture';
  const scheduler = new NativeScheduler({ concurrency: 2 });
  const events = [], signals = [];
  let retainedAtCancellation = false;
  let runningBefore = 0, runningAfter = 0;
  const worker = createNativeHistogramHost(event => {
    events.push(event);
    if (event.type === 'dispatched' && event.name === 'leftFixture') {
      runningBefore = scheduler.snapshot().running;
      scheduler.cancelRun('twoBranches:leftHist');
      runningAfter = scheduler.snapshot().running;
      retainedAtCancellation = runningBefore > 0 && runningAfter === runningBefore &&
        !events.some(e => e.type === 'exited' && e.name === 'leftFixture');
    }
  });
  const result = await executeChainAGraph(definition, inputs, undefined, scheduler, (input, signal) => {
    signals.push(signal); return worker(input, signal);
  });
  await scheduler.drained();
  const nodes = Object.fromEntries(result.results.map(node => [node.id, node]));
  assert.ok(retainedAtCancellation);
  assert.equal(nodes.leftHist.status, 'cancelled');
  assert.equal(nodes.leftHist.artifact, undefined);
  assert.equal(nodes.rightHist.status, 'succeeded');
  assert.equal(nodes.compare.status, 'skipped');
  assert.ok(events.some(e => e.type === 'exited' && e.name === 'leftFixture'));
  assert.equal(events.filter(e => e.type === 'spawned').length, events.filter(e => e.type === 'exited').length);
  assert.ok(signals.every(signal => getEventListeners(signal, 'abort').length === 0));
  assert.equal(scheduler.snapshot().running, 0);
  scheduler.close();
  console.log('CHAIN_SHARED_STOP_RESULT=' + JSON.stringify({ retainedAtCancellation, runningBefore, runningAfter, independentSibling: true,
    listenersRemoved: true, exited: true }));
});
