import { preparePairDistanceWorkerRequest } from '../../../dataviewer/solvers/adapters/first-party-pair-distance-histogram-adapter.mjs';
import { executeChainAGraph } from '../../chains/src/chain-a-graph.ts';
import { NativeScheduler } from './scheduler.ts';

// One pool per importing browser realm. Workers are never replaced on an
// unacknowledged failure. An idle worker is reused only after its fixed core
// returned or threw and its matching completion message was received.
const capacity = 2;
const slots = [];
const scheduler = new NativeScheduler({ concurrency: capacity, maxQueued: 64 });
let nextId = 0, dispatched = 0, started = 0, completed = 0, cancelled = 0;
const failure = code => Object.assign(new Error(code), { code });
const abort = () => failure('CANCELLED');

export function browserHistogramSnapshot() {
  return Object.freeze({ capacity, allocated: slots.length,
    busy: slots.filter(slot => slot.task).length,
    quarantined: slots.filter(slot => slot.quarantined).length,
    dispatched, started, completed, cancelled });
}

function quarantine(slot) {
  // An error does not prove that the worker or its computation has exited.
  // Leave any task pending so its scheduler lease cannot be recycled.
  slot.quarantined = true;
}

function allocate() {
  const idle = slots.find(slot => !slot.task && !slot.quarantined);
  if (idle) return idle;
  if (slots.length >= capacity) throw failure('RESOURCE_LIMIT');
  if (typeof Worker !== 'function') throw failure('WORKER_UNAVAILABLE');
  const worker = new Worker(new URL('../../../dataviewer/solvers/adapters/first-party-pair-distance-histogram-worker.mjs', import.meta.url),
    { type: 'module', name: 'first-party-pair-distance-histogram-v1' });
  const slot = { worker, task: null, quarantined: false };
  slots.push(slot);
  worker.addEventListener('error', () => quarantine(slot));
  worker.addEventListener('messageerror', () => quarantine(slot));
  worker.addEventListener('message', event => {
    const task = slot.task, message = event.data;
    if (slot.quarantined || !task || message?.requestId !== task.id) { quarantine(slot); return; }
    if (message.type === 'started' && !task.started) { task.started = true; started++; return; }
    if (!task.started || (message.type !== 'result' && message.type !== 'error')) { quarantine(slot); return; }
    // The fixed worker sends this only after the synchronous core returned
    // or threw. This acknowledges computation settlement, not worker exit.
    completed++;
    slot.task = null;
    task.signal.removeEventListener('abort', task.onAbort);
    if (task.signal.aborted) { task.reject(abort()); return; }
    if (message.type === 'error') { task.reject(failure('OPERATOR_FAILED')); return; }
    // Validate the binding while preserving the core's exact artifact bytes.
    try { task.validateResult(message.result); task.resolve(message.result); }
    catch (error) { task.reject(error); }
  });
  return slot;
}

/** Host capability. Its promise settles only after the fixed core settles. */
export async function runBrowserHistogram(input, signal) {
  if (!signal || signal.aborted) throw abort();
  const prepared = preparePairDistanceWorkerRequest(input);
  if (signal.aborted) throw abort();
  if (nextId === Number.MAX_SAFE_INTEGER) throw failure('RESOURCE_LIMIT');
  const slot = allocate(), id = ++nextId;
  return new Promise((resolve, reject) => {
    const task = { id, signal, resolve, reject, validateResult: prepared.validateResult, started: false,
      onAbort: () => { cancelled++; } };
    slot.task = task;
    signal.addEventListener('abort', task.onAbort, { once: true });
    try {
      slot.worker.postMessage({ type: 'run-tracked', requestId: id, input: prepared.request });
      dispatched++;
    } catch {
      quarantine(slot);
    }
  });
}

/** Fixed browser graph host. No executable capability is read from a graph. */
export function executeBrowserChainAGraph(definition, inputs, signal) {
  if (slots.length === capacity && slots.every(slot => slot.quarantined || slot.task?.signal.aborted)) {
    return Promise.reject(failure('RESOURCE_LIMIT'));
  }
  return executeChainAGraph(definition, inputs, signal, scheduler, runBrowserHistogram);
}
