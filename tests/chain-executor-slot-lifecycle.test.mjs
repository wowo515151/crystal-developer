import assert from 'node:assert/strict';
import { test } from 'node:test';
import { executePlannedChain } from '../packages/chains/src/chain-executor.ts';
import { NativeScheduler } from '../packages/runner/src/scheduler.ts';

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const plan = () => ({
  definition: { schemaVersion: 1, id: 'slotTest', nodes: ['first','second'].map(id => ({
    id, operator: 'authored-test', parameters: {}, binding: { input: 'input' }
  })), outputs: ['first','second'], limits: { maxNodes: 2, concurrency: 1, timeoutMs: 30000, runTimeoutMs: 60000 } },
  inputs: { input: 1 }, order: ['first','second'], definitionSHA256: '0'.repeat(64), inputsSHA256: '1'.repeat(64)
});
const clock = () => {
  const timers = [];
  return { timers, after(_ms, callback) {
    const timer = { callback, cleared: false }; timers.push(timer); return () => { timer.cleared = true; };
  } };
};
async function bounded(promise) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error('bounded test deadline')), 2000);
  })]); } finally { clearTimeout(timer); }
}
test('v1 timed-out native work retains the run slot until actual settlement', { timeout: 5000 }, async () => {
  const timer = clock(), scheduler = new NativeScheduler({ concurrency: 2, clock: timer });
  const entered = deferred(), release = deferred(), starts = [], controller = new AbortController();
  const pending = executePlannedChain(plan(), async node => {
    starts.push(node.id);
    if (node.id === 'first') { entered.resolve(); await release.promise; }
    return { value: node.id, receipt: { id: node.id } };
  }, controller.signal, scheduler);
  try {
    await bounded(entered.promise);
    const active = timer.timers.find(t => !t.cleared); assert.ok(active); active.callback();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(starts, ['first']);
    assert.equal(scheduler.snapshot().running, 1);
    release.resolve();
    const result = await bounded(pending);
    assert.deepEqual(starts, ['first','second']);
    assert.equal(result.results[0].status, 'timed-out');
    assert.equal(result.results[0].artifact, undefined);
    assert.equal(result.results[1].status, 'succeeded');
  } finally { release.resolve(); controller.abort(); await bounded(pending); await bounded(scheduler.drained()); scheduler.close(); }
});
test('v1 cancellation returns without waiting for an uncooperative native task', { timeout: 5000 }, async () => {
  const scheduler = new NativeScheduler({ concurrency: 2, clock: clock() });
  const entered = deferred(), release = deferred(), starts = [], controller = new AbortController();
  const pending = executePlannedChain(plan(), async node => {
    starts.push(node.id); entered.resolve(); await release.promise;
    return { value: node.id, receipt: {} };
  }, controller.signal, scheduler);
  try {
    await bounded(entered.promise); controller.abort();
    const result = await bounded(pending);
    assert.ok(result.results.every(n => n.status === 'cancelled' && !n.artifact));
    assert.deepEqual(starts, ['first']);
    assert.deepEqual(scheduler.snapshot(), { running: 1, queued: 0, closed: false,
      capacity: 2, available: 1, held: 1, stopRequested: 1 });
  } finally { release.resolve(); controller.abort(); await bounded(pending); await bounded(scheduler.drained()); scheduler.close(); }
});

test('v1 rejection retires a stopped slot and only then admits queued work', { timeout: 5000 }, async () => {
  const scheduler = new NativeScheduler({ concurrency: 1 });
  let rejectLate;
  const late = new Promise((_, reject) => { rejectLate = reject; });
  const entered = deferred(), controller = new AbortController(), starts = [];
  const first = scheduler.schedule(signal => {
    starts.push('first'); entered.resolve(); signal.addEventListener('abort', () => {}, { once: true });
    return late;
  }, { runId: 'held', signal: controller.signal });
  await bounded(entered.promise);
  controller.abort();
  assert.equal(await bounded(first).then(() => false, error => error.code === 'CANCELLED'), true);
  const queued = scheduler.schedule(() => { starts.push('replacement'); return 'ready'; }, { runId: 'replacement' });
  assert.deepEqual(scheduler.snapshot(), { running: 1, queued: 1, closed: false,
    capacity: 1, available: 0, held: 1, stopRequested: 1 });
  assert.deepEqual(starts, ['first']);
  rejectLate(Error('late worker failure'));
  assert.equal(await bounded(queued), 'ready');
  await bounded(scheduler.drained());
  assert.deepEqual(starts, ['first', 'replacement']);
  assert.deepEqual(scheduler.snapshot(), { running: 0, queued: 0, closed: false,
    capacity: 1, available: 1, held: 0, stopRequested: 0 });
  scheduler.close();
});

test('v1 reentrant cancellation issues one stop request and one hard stop', { timeout: 5000 }, async () => {
  const scheduler = new NativeScheduler({ concurrency: 1 });
  const entered = deferred(), stopped = deferred();
  let hardStops = 0;
  const tracked = scheduler.scheduleTracked(signal => {
    signal.addEventListener('abort', () => scheduler.cancelRun('reentrant'), { once: true });
    entered.resolve();
    return new Promise(() => {});
  }, { runId: 'reentrant', hardStop: () => { hardStops++; return stopped.promise; } });
  await bounded(entered.promise);
  scheduler.cancelRun('reentrant');
  assert.equal(await bounded(tracked.result).then(() => false, error => error.code === 'CANCELLED'), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(hardStops, 1);
  assert.deepEqual(scheduler.snapshot(), { running: 1, queued: 0, closed: false,
    capacity: 1, available: 0, held: 1, stopRequested: 1 });
  stopped.resolve(); await bounded(tracked.settled);
  assert.equal(hardStops, 1);
  assert.equal(scheduler.snapshot().running, 0);
  scheduler.close();
});
