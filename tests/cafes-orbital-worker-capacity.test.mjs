import assert from 'node:assert/strict';
import test from 'node:test';
import { acquireBrowserWorkerSlot, browserWorkerCapacitySnapshot, runBrowserWorkerUntilSettled, startBrowserWorkerTask }
  from '../dataviewer/solvers/adapters/browser-worker-capacity.mjs';

const owner = 'cafes-qh9-orbital';
function occupancy(active, queued, orbital) {
  const snap = browserWorkerCapacitySnapshot();
  assert.deepEqual([snap.capacity, snap.active, snap.queued, snap.owners[owner]], [2, active, queued, orbital]);
  assert.equal(snap.admitted - snap.released, active);
}

test('Clear and replacement abort before posting work, including while waiting for capacity', async () => {
  const called = () => assert.fail('a retired selection cannot start a worker');
  const ownerId = 'openchemlib-mmff94';
  const expected = { name:'AbortError', code:'CANCELLED' };
  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(acquireBrowserWorkerSlot(ownerId, cancelled.signal), expected);
  for (const blocked of [false,true]) {
    const leases = [];
    try {
      if (blocked) {
        leases.push(await acquireBrowserWorkerSlot('histogram'));
        leases.push(await acquireBrowserWorkerSlot('chain-b-captured'));
      }
      const controller = new AbortController();
      const task = startBrowserWorkerTask(ownerId,controller.signal,called);
      occupancy(blocked ? 2 : 1,blocked ? 1 : 0,0);
      controller.abort();
      await assert.rejects(task.result, expected);
      await task.settled;
      occupancy(leases.length,0,0);
    } finally {
      for (const lease of leases) lease.release();
    }
  }
  occupancy(0,0,0);
});

test('two other owners block orbital admission and abort removes only its waiter', async () => {
  const histogram = await acquireBrowserWorkerSlot('histogram');
  const capture = await acquireBrowserWorkerSlot('chain-b-captured');
  const abort = new AbortController();
  let calls = 0;
  try {
    const waiting = runBrowserWorkerUntilSettled(owner, abort.signal, () => ++calls);
    occupancy(2, 1, 0);
    abort.abort();
    await assert.rejects(waiting, { code: 'CANCELLED' });
    occupancy(2, 0, 0);
    const stale = new AbortController();
    const late = runBrowserWorkerUntilSettled(owner, stale.signal, () => ++calls);
    histogram.release(); // A lease exists, but the admission continuation has not yet run.
    occupancy(2, 0, 1);
    stale.abort();
    await assert.rejects(late, { code: 'CANCELLED' });
    assert.equal(calls, 0);
    occupancy(1, 0, 0);
  } finally {
    histogram.release();
    capture.release();
  }
  occupancy(0, 0, 0);
});

test('admitted work holds a slot after caller abort until cleanup and releases on acknowledged failure', async () => {
  const stop = new AbortController(), cleanup = Promise.withResolvers(), started = Promise.withResolvers();
  const pending = runBrowserWorkerUntilSettled(owner, stop.signal, signal => {
    assert.equal(signal, stop.signal);
    started.resolve();
    return cleanup.promise;
  });
  await started.promise;
  occupancy(1, 0, 1);
  const sibling = await acquireBrowserWorkerSlot('histogram');
  const next = acquireBrowserWorkerSlot('chain-b-captured');
  stop.abort();
  occupancy(2, 1, 1);
  cleanup.reject(new Error('acknowledged cleanup after cancellation'));
  await assert.rejects(pending, /acknowledged cleanup/);
  const admitted = await next;
  occupancy(2, 0, 0);
  admitted.release();
  sibling.release();
  assert.equal(await runBrowserWorkerUntilSettled(owner, undefined, () => 42), 42);
  await assert.rejects(runBrowserWorkerUntilSettled(owner, undefined, () => { throw Error('before launch'); }), /before launch/);
  occupancy(0, 0, 0);
});

test('an unresolved quarantine continues consuming a realm slot after a separate failure notice', async () => {
  // This isolated module represents a separate realm. Never fabricate cleanup.
  const broker = await import('../dataviewer/solvers/adapters/browser-worker-capacity.mjs?quarantine');
  const stop = new AbortController();
  const failed = Promise.withResolvers();
  const held = broker.runBrowserWorkerUntilSettled(owner, stop.signal, () => {
    failed.reject(new Error('uncertain cleanup'));
    return new Promise(() => {});
  });
  await assert.rejects(Promise.race([held, failed.promise]), /uncertain cleanup/);
  stop.abort();
  const peer = await broker.acquireBrowserWorkerSlot('histogram');
  const cancel = new AbortController();
  const waiting = broker.acquireBrowserWorkerSlot('chain-b-captured', cancel.signal);
  const during = broker.browserWorkerCapacitySnapshot();
  assert.deepEqual([during.active, during.queued, during.owners[owner]], [2, 1, 1]);
  cancel.abort();
  await assert.rejects(waiting, { code: 'CANCELLED' });
  peer.release();
  const after = broker.browserWorkerCapacitySnapshot();
  assert.deepEqual([after.active, after.queued, after.owners[owner]], [1, 0, 1]);
});

test('orbital requests cancelled during handoff settle even when another listener consumes the abort event', async () => {
  const broker = await import('../dataviewer/solvers/adapters/browser-worker-capacity.mjs?handoff');
  const busy = await broker.acquireBrowserWorkerSlot('histogram');
  const peer = await broker.acquireBrowserWorkerSlot('chain-b-captured');
  const stop = new AbortController();
  stop.signal.addEventListener('abort', event => {
    busy.release(); // Drain before the queued callbacks see their own abort events.
    event.stopImmediatePropagation();
  }, { once: true });
  let launched = 0;
  const review = broker.createPrivateOrbitalClock(() => 0);
  const batch = review.begin(1);
  batch.mark('enqueue');
  batch.grant(stop.signal);
  const pending = broker.runBrowserWorkerUntilSettled(owner, stop.signal, () => ++launched);
  const second = broker.acquireBrowserWorkerSlot(owner, stop.signal);
  const survivor = broker.acquireBrowserWorkerSlot(owner);
  const waiting = Promise.allSettled([pending, second]);
  stop.abort();
  const granted = await survivor;
  const outcomes = await Promise.race([waiting, new Promise(resolve => setImmediate(() => resolve('stranded')))]);
  assert.notEqual(outcomes, 'stranded');
  assert.deepEqual(outcomes.map(o => o.reason?.code), ['CANCELLED','CANCELLED']);
  assert.equal(launched, 0);
  batch.returned('cancelled');
  const [row] = review.read().batches;
  assert.equal(row.sharedRequest, 0);
  for (const field of ['sharedLease','sharedGrant','constructionStart','release','fallback']) assert.equal(row[field], null);
  const snap = broker.browserWorkerCapacitySnapshot();
  assert.deepEqual([snap.active,snap.queued,snap.cancelled,snap.owners[owner]], [2,0,2,1]);
  granted.release();
  peer.release();
  const final = broker.browserWorkerCapacitySnapshot();
  assert.equal(final.admitted, final.released);
  assert.equal(final.active,0);
});
