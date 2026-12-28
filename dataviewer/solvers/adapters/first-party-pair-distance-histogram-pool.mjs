import { preparePairDistanceWorkerRequest } from './first-party-pair-distance-histogram-validation.mjs';
import { startBrowserWorkerTask } from './browser-worker-capacity.mjs';

// One pool per importing browser realm, shared by the public adapter and
// graph host. A completion acknowledges the fixed computation, not worker exit.
const capacity = 2;
const slots = [];
const failureCodes = new Set([
  'FIRST_PARTY_PAIR_DISTANCE_HISTOGRAM_INPUT_REJECTED',
  'FIRST_PARTY_PAIR_DISTANCE_HISTOGRAM_CALCULATION_FAILED',
]);
let nextId = 0, dispatched = 0, started = 0, completed = 0, cancelled = 0;
const failure = code => Object.assign(new Error(code), { code });

export function browserHistogramSnapshot() {
  return Object.freeze({ capacity, allocated: slots.length,
    busy: slots.filter(slot => slot.task).length,
    quarantined: slots.filter(slot => slot.quarantined).length,
    unavailable: slots.filter(slot => slot.quarantined || slot.task?.signal.aborted).length,
    dispatched, started, completed, cancelled });
}

function quarantine(slot, error) {
  // No matching completion means no lease release or replacement worker.
  slot.quarantined = true;
  slot.task?.reject(error);
}

function allocate() {
  const idle = slots.find(slot => !slot.task && !slot.quarantined);
  if (idle) return idle;
  if (slots.length >= capacity) throw failure('RESOURCE_LIMIT');
  if (typeof Worker !== 'function') throw new Error('Pair-distance histogram requires a module Worker.');
  const worker = new Worker(new URL('./first-party-pair-distance-histogram-worker.mjs', import.meta.url),
    { type: 'module', name: 'first-party-pair-distance-histogram-v1' });
  const slot = { worker, task: null, quarantined: false };
  slots.push(slot);
  worker.addEventListener('error', event => quarantine(slot, new Error(
    'FIRST_PARTY_PAIR_DISTANCE_HISTOGRAM_CALCULATION_FAILED (worker-load): ' +
    String(event.message || 'Worker failed to load.').slice(0, 240))));
  worker.addEventListener('messageerror', () => quarantine(slot,
    new Error('FIRST_PARTY_PAIR_DISTANCE_HISTOGRAM_CALCULATION_FAILED (worker-message): Result could not be decoded.')));
  worker.addEventListener('message', event => {
    const task = slot.task, message = event.data;
    if (slot.quarantined || !task || message?.requestId !== task.id) {
      quarantine(slot, failure('OPERATOR_FAILED')); return;
    }
    if (message.type === 'started' && !task.started) { task.started = true; started++; return; }
    if (!task.started || (message.type !== 'result' && message.type !== 'error')) {
      quarantine(slot, failure('OPERATOR_FAILED')); return;
    }
    // The fixed worker emits this only after the synchronous core returned
    // or threw. Cancellation may already have rejected the public response.
    completed++;
    slot.task = null;
    task.signal.removeEventListener('abort', task.onAbort);
    task.release();
    if (task.signal.aborted) { task.reject(failure('CANCELLED')); return; }
    if (message.type === 'error') {
      const code = failureCodes.has(message.code) ? message.code : 'FIRST_PARTY_PAIR_DISTANCE_HISTOGRAM_CALCULATION_FAILED';
      task.reject(new Error(code + ' (calculation): ' + String(message.message || 'Pair-distance histogram worker failed.').slice(0, 240)));
      return;
    }
    try {
      const normalized = task.validateResult(message.result);
      task.resolve({ raw: message.result, normalized });
    } catch (error) { task.reject(error); }
  });
  return slot;
}

/** Start a fixed computation. The response and actual lease release are distinct. */
export function startBrowserHistogram(input, signal) {
  if (!signal || signal.aborted) throw failure('CANCELLED');
  const prepared = preparePairDistanceWorkerRequest(input);
  return startBrowserWorkerTask('histogram', signal, admittedSignal => startBrowserHistogramAdmitted(prepared, admittedSignal));
}

function startBrowserHistogramAdmitted(prepared, signal) {
  if (!signal || signal.aborted) throw failure('CANCELLED');
  if (nextId === Number.MAX_SAFE_INTEGER) throw failure('RESOURCE_LIMIT');
  const slot = allocate(), id = ++nextId;
  let release;
  const settled = new Promise(resolve => { release = resolve; });
  const result = new Promise((resolve, reject) => {
    const task = { id, signal, resolve, reject, release, validateResult: prepared.validateResult, started: false,
      onAbort: () => { cancelled++; reject(failure('CANCELLED')); } };
    slot.task = task;
    signal.addEventListener('abort', task.onAbort, { once: true });
    try {
      slot.worker.postMessage({ type: 'run-tracked', requestId: id, input: prepared.request });
      dispatched++;
    } catch (error) { quarantine(slot, error); }
  });
  return { result, settled };
}
