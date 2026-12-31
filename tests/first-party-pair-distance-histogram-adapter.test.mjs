import test from 'node:test';
import assert from 'node:assert/strict';
import { installPairHistogramWorkerFixture } from './helpers/pair-histogram-worker-fixture.mjs';
import { browserHistogramSnapshot } from '../dataviewer/solvers/adapters/first-party-pair-distance-histogram-pool.mjs';
import { runFirstPartyPairDistanceHistogram } from '../dataviewer/solvers/adapters/first-party-pair-distance-histogram-adapter.mjs';
import { calculateFirstPartyPairDistanceHistogram } from '../dataviewer/solvers/adapters/first-party-pair-distance-histogram-core.mjs';

const input = { name: 'Adapter test', coordinatesAngstrom: [[0,0,0],[3,0,0],[0,4,0]],
  siteLabels: ['A','B','C'], binEdgesAngstrom: [0,3,4,5] };
function installWorker(options = {}) {
  return installPairHistogramWorkerFixture({ makeResult: calculateFirstPartyPairDistanceHistogram, ...options });
}

test('adapter returns validated histogram and releases its completed computation lease', async () => {
  const harness = installWorker();
  try {
    const result = await runFirstPartyPairDistanceHistogram(input);
    assert.equal(result.metrics[1].value, 3);
    assert.deepEqual(result.metrics.slice(6, -4).map(item => item.value), [0,1,2]);
    assert.deepEqual(result.pairMeasurement, {
      kind: 'geometric-point-pair-distance', firstIndex: 1, secondIndex: 2,
      firstLabel: 'B', secondLabel: 'C', distanceAngstrom: 5,
      meaning: 'Geometric point-pair measurement; not a chemical bond.',
    });
    assert.deepEqual(result.network.edges, []);
    assert.equal(harness.workers.length, 1);
    assert.equal(harness.workers[0].options.type, 'module');
    assert.equal(harness.workers[0].terminateCalls, 0);
  } finally { harness.restore(); }
});

test('invalid input rejects before worker creation', async () => {
  const harness = installWorker();
  try {
    await assert.rejects(runFirstPartyPairDistanceHistogram({ ...input, binEdgesAngstrom: [0,0,1] }), RangeError);
    assert.equal(harness.workers.length, 0);
  } finally { harness.restore(); }
});

test('abort rejects promptly while the active computation retains its lease', async () => {
  const harness = installWorker({ silent: true });
  const controller = new AbortController();
  try {
    const pending = runFirstPartyPairDistanceHistogram(input, { signal: controller.signal });
    // This case cancels posted work. A request still waiting for a slot has no active lease.
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(harness.workers.length, 1);
    assert.ok(harness.workers[0].request);
    controller.abort();
    await assert.rejects(pending, error => error.name === 'AbortError');
    assert.equal(harness.workers.length, 1);
    assert.equal(harness.workers[0].terminateCalls, 0);
    assert.equal(browserHistogramSnapshot().busy, 1);
    harness.workers[0].complete();
    assert.equal(browserHistogramSnapshot().busy, 0);
  } finally { harness.restore(); }
});

test('worker failure is reduced to the fixed route error code', async () => {
  const harness = installWorker({ fail: true });
  try {
    await assert.rejects(runFirstPartyPairDistanceHistogram(input), /FIRST_PARTY_PAIR_DISTANCE_HISTOGRAM_INPUT_REJECTED/u);
    assert.equal(harness.workers[0].terminateCalls, 0);
  } finally { harness.restore(); }
});

test('controlled timeout rejects promptly and ignores a late worker result', async () => {
  const harness = installWorker({ silent: true });
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const timers = [];
  const cleared = [];
  const deadlineId = 314159;
  globalThis.setTimeout = (callback, delay, ...args) => {
    if (delay === 30_000) { timers.push({ callback, args }); return deadlineId; }
    return Reflect.apply(originalSetTimeout, globalThis, [callback, delay, ...args]);
  };
  globalThis.clearTimeout = id => {
    if (id === deadlineId) { cleared.push(id); return; }
    return Reflect.apply(originalClearTimeout, globalThis, [id]);
  };
  try {
    const pending = runFirstPartyPairDistanceHistogram(input);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(harness.workers.length, 1);
    const worker = harness.workers[0];
    assert.ok(worker);
    assert.equal(timers.length, 1);
    const rejected = assert.rejects(pending, error => error.name === 'TimeoutError');
    timers[0].callback(...timers[0].args);
    await rejected;
    assert.equal(worker.terminateCalls, 0);
    assert.equal(browserHistogramSnapshot().busy, 1);
    assert.deepEqual(cleared, [deadlineId]);
    worker.complete();
    assert.equal(browserHistogramSnapshot().busy, 0);
    assert.equal(worker.terminateCalls, 0);
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
    harness.restore();
  }
});
