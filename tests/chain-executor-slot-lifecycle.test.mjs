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
    assert.deepEqual(starts, ['first']); assert.equal(scheduler.snapshot().running, 1);
  } finally { release.resolve(); controller.abort(); await bounded(pending); await bounded(scheduler.drained()); scheduler.close(); }
});
