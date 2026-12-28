import test from 'node:test';
import assert from 'node:assert/strict';
import { acquireBrowserWorkerSlot, browserWorkerCapacitySnapshot, startBrowserWorkerTask } from '../dataviewer/solvers/adapters/browser-worker-capacity.mjs';
import { startBrowserCapturedChainB, inspectBrowserCapturedChainBSmiles } from '../dataviewer/solvers/adapters/chain-b-captured-browser-host.mjs';

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const until = async predicate => {
  const end = Date.now() + 1000;
  while (!predicate()) {
    assert.ok(Date.now() < end, 'bounded wait expired');
    await new Promise(resolve => setImmediate(resolve));
  }
};

test('realm cap removes queued cancellation, rejects stale results, and blocks reuse through settlement', async () => {
  const started = [], gates = [];
  const start = (name, signal) => {
    const result = deferred(), settled = deferred();
    started.push(name); gates.push({ result, settled, signal });
    signal.addEventListener('abort', () => result.reject(Object.assign(Error('cancelled'), { code: 'CANCELLED' })), { once: true });
    return { result: result.promise, settled: settled.promise };
  };
  const runningCancel = new AbortController();
  const first = startBrowserWorkerTask('chain-b-captured', runningCancel.signal, signal => start('first', signal));
  const second = startBrowserWorkerTask('histogram', new AbortController().signal, signal => start('second', signal));
  await until(() => started.length === 2);
  const queuedCancel = new AbortController();
  const cancelled = startBrowserWorkerTask('pubchem-mmff94-batch', queuedCancel.signal, signal => start('cancelled-queued', signal));
  const fourth = startBrowserWorkerTask('histogram', new AbortController().signal, signal => start('fourth', signal));
  assert.deepEqual(started, ['first', 'second']);
  queuedCancel.abort();
  await assert.rejects(cancelled.result, error => error.code === 'CANCELLED');
  await cancelled.settled;
  assert.deepEqual(started, ['first', 'second']);
  assert.equal(browserWorkerCapacitySnapshot().active, 2);
  assert.equal(browserWorkerCapacitySnapshot().queued, 1);

  runningCancel.abort();
  await assert.rejects(first.result, error => error.code === 'CANCELLED');
  assert.equal(browserWorkerCapacitySnapshot().active, 2);
  assert.equal(browserWorkerCapacitySnapshot().queued, 1);
  assert.deepEqual(started, ['first', 'second']);

  gates[0].result.resolve('late-stale-result');
  await assert.rejects(first.result, error => error.code === 'CANCELLED');
  assert.equal(browserWorkerCapacitySnapshot().active, 2);
  gates[0].settled.resolve();
  await first.settled;
  await until(() => started.includes('fourth'));
  assert.equal(browserWorkerCapacitySnapshot().active, 2);
  assert.deepEqual(started, ['first', 'second', 'fourth']);

  gates[1].result.resolve('second-result'); gates[1].settled.resolve();
  gates[2].result.resolve('fourth-result'); gates[2].settled.resolve();
  await Promise.all([second.result, second.settled, fourth.result, fourth.settled]);
  assert.equal(browserWorkerCapacitySnapshot().active, 0);
  assert.equal(browserWorkerCapacitySnapshot().queued, 0);
  assert.equal(browserWorkerCapacitySnapshot().released, 3);
});

test('local release is idempotent and capacity returns to idle', async () => {
  const lease = await acquireBrowserWorkerSlot('histogram', new AbortController().signal);
  assert.equal(browserWorkerCapacitySnapshot().active, 1);
  lease.release(); lease.release();
  assert.equal(browserWorkerCapacitySnapshot().active, 0);
  assert.equal(browserWorkerCapacitySnapshot().released, 4);
});

test('queued Chain B snapshots nested wire data at submission and rejects accessors', async () => {
  const holds = await Promise.all(['chain-b-captured','histogram'].map(owner => acquireBrowserWorkerSlot(owner, new AbortController().signal)));
  const previous = globalThis.Worker, previousTimeout = globalThis.setTimeout, posted = [], workers = [];
  globalThis.setTimeout = (callback, milliseconds, ...args) => {
    const timer = previousTimeout(callback, milliseconds, ...args);
    if (milliseconds === 30000) timer.unref?.();
    return timer;
  };
  class FakeWorker {
    constructor() { workers.push(this); }
    listeners = new Map();
    addEventListener(type, callback) { this.listeners.set(type, callback); }
    postMessage(message) { posted.push(structuredClone(message)); }
    terminate() {}
    reply(data) { this.listeners.get('message')?.({ data }); }
  }
  globalThis.Worker = FakeWorker;
  let task;
  try {
    const request = { nested: { values: [1, 2] } };
    task = startBrowserCapturedChainB(request, new AbortController().signal);
    request.nested.values[0] = 99;
    holds[0].release();
    await until(() => posted.length === 1);
    assert.deepEqual(posted[0].request, { nested: { values: [1, 2] } });
    for (const slot of holds) slot.release();
    workers[0].reply({ id: posted[0].id, type: 'result', project: '{}' });
    await task.result;
    await task.settled;

    const getter = {};
    Object.defineProperty(getter, 'smiles', { enumerable: true, get() { throw Error('getter invoked'); } });
    assert.throws(() => inspectBrowserCapturedChainBSmiles(getter, new AbortController().signal), /VALIDATION_FAILED/u);
    const beforeOversized = posted.length;
    const oversized = { text: 'x'.repeat(64000) };
    for (const submit of [startBrowserCapturedChainB, inspectBrowserCapturedChainBSmiles])
      assert.throws(() => submit(oversized, new AbortController().signal), error => error.code === 'RESOURCE_LIMIT');
    const sparse = new Array(2); sparse[1] = 'x';
    assert.throws(() => startBrowserCapturedChainB({ values: sparse }, new AbortController().signal), error => error.code === 'VALIDATION_FAILED');
    assert.throws(() => startBrowserCapturedChainB({ values: new Array(257).fill('x') }, new AbortController().signal), error => error.code === 'RESOURCE_LIMIT');
    const decorated = ['x']; decorated.extra = true;
    assert.throws(() => inspectBrowserCapturedChainBSmiles({ values: decorated }, new AbortController().signal), error => error.code === 'VALIDATION_FAILED');
    assert.equal(posted.length, beforeOversized, 'Rejected wire input must not reach a worker');
  } finally {
    for (const slot of holds) slot.release();
    if (task && posted[0]) workers[0]?.reply({ id: posted[0].id, type: 'result', project: '{}' });
    globalThis.Worker = previous; globalThis.setTimeout = previousTimeout;
  }
});
