import assert from 'node:assert/strict';
import test from 'node:test';
import { measureMMFF94WorkerRequest } from '../scripts/measure-mmff94-worker-request.mjs';

class Clock {
  value = 10;
  now = () => this.value;
  setTimeout = (fn) => (this.timer = { fn });
  clearTimeout = () => {};
  tick(amount = 1) { this.value += amount; }
}
class FakeWorker {
  onmessage = null; onerror = null; onmessageerror = null;
  postMessage(payload) {
    this.payload = payload;
    this.emit({ measurementAck: { ...payload.measurement, stage: 'received' } });
    this.emit({ measurementAck: { ...payload.measurement, stage: 'ready' } });
    this.emit({ measurement: payload.measurement, ok: true, result: { opaque: true } });
  }
  emit(data) { this.onmessage?.({ data }); }
}
function signal() {
  const listeners = new Set();
  return { addEventListener(_type, fn) { listeners.add(fn); }, removeEventListener(_type, fn) { listeners.delete(fn); },
    abort() { for (const listener of [...listeners]) listener(); } };
}
const identity = Object.freeze({ sessionId: '12345', sessionOrdinal: 1, repeat: 2, position: 3,
  wave: 1, slots: 2, slot: 1, jobOrdinal: 4, policy: 'pool-start' });

test('records main-clock request and acknowledgment intervals with exact echoed identity', async () => {
  const clock = new Clock(), worker = new FakeWorker();
  const output = await measureMMFF94WorkerRequest(worker, { smiles: 'synthetic' }, identity, signal(), clock);
  assert.deepEqual(worker.payload.measurement, identity);
  assert.deepEqual(output.data.result, { opaque: true });
  assert.equal(output.trace.status, 'completed');
  assert.equal(output.trace.receivedAckAtMs, 10);
  assert.equal(output.trace.readyAckAtMs, 10);
  assert.equal(output.trace.postMessageCallMs, 0);
  assert.equal(output.trace.resultRoundTripMs, 0);
  assert.equal(output.trace.receivedToReadyAckMs, 0);
  assert.equal(Object.hasOwn(output.trace, 'transferDurationMs'), false);
});

test('withholds a response carrying a mismatched job identity', async () => {
  const clock = new Clock(), worker = new FakeWorker();
  worker.postMessage = function(payload) { this.payload = payload; this.emit({
    measurement: { ...payload.measurement, jobOrdinal: payload.measurement.jobOrdinal + 1 }, ok: true }); };
  const pending = measureMMFF94WorkerRequest(worker, {}, identity, signal(), clock);
  clock.tick(30001);
  clock.timer.fn();
  await assert.rejects(pending, /WORKER_TIMEOUT/);
});

test('cancellation records main promise settlement and does not claim worker exit', async () => {
  const clock = new Clock(), worker = { postMessage() {}, onmessage: null, onerror: null, onmessageerror: null };
  const controller = new AbortController();
  const pending = measureMMFF94WorkerRequest(worker, {}, identity, controller.signal, clock);
  clock.tick(3); controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
});
