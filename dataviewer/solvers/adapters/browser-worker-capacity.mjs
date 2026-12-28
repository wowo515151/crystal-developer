// One worker budget per importing browser realm. Callers retain their lease
// until their fixed worker reports completion or termination.
const capacity = 2;
const maxQueued = 64;
const queue = [];
const active = new Map();
let nextId = 0, admitted = 0, released = 0, cancelled = 0;

const failure = code => Object.assign(new Error(code), { code });
const owners = new Set(['chain-b-captured', 'histogram', 'openchemlib-mmff94', 'pubchem-mmff94-batch']);

export function browserWorkerCapacitySnapshot() {
  return Object.freeze({ capacity, active: active.size, queued: queue.length,
    owners: Object.freeze(Object.fromEntries([...owners].map(owner => [owner,
      [...active.values()].filter(item => item.owner === owner).length]))),
    admitted, released, cancelled });
}

function pump() {
  while (active.size < capacity && queue.length) {
    const item = queue.shift();
    if (item.cancelled || item.signal?.aborted) continue;
    item.signal?.removeEventListener('abort', item.abort);
    const record = { id: item.id, owner: item.owner, released: false };
    active.set(item.id, record); admitted++;
    let done = false;
    item.resolve(Object.freeze({
      id: item.id,
      release() {
        if (done) return;
        done = true; record.released = true; active.delete(item.id); released++; pump();
      },
    }));
  }
}

export function acquireBrowserWorkerSlot(owner, signal) {
  if (!owners.has(owner)) return Promise.reject(new TypeError('Unknown browser worker owner.'));
  if (signal?.aborted) return Promise.reject(failure('CANCELLED'));
  if (nextId === Number.MAX_SAFE_INTEGER) return Promise.reject(failure('RESOURCE_LIMIT'));
  if (active.size >= capacity && queue.length >= maxQueued)
    return Promise.reject(failure('RESOURCE_LIMIT'));
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    const item = { id, owner, signal, resolve, reject, cancelled: false, abort: null };
    item.abort = () => {
      if (item.cancelled) return;
      item.cancelled = true; cancelled++;
      const index = queue.indexOf(item);
      if (index !== -1) queue.splice(index, 1);
      signal?.removeEventListener('abort', item.abort);
      reject(failure('CANCELLED')); pump();
    };
    signal?.addEventListener('abort', item.abort, { once: true });
    if (signal?.aborted) { item.abort(); return; }
    queue.push(item); pump();
  });
}

/** Start after admission; `settled` keeps the realm slot through real worker cleanup. */
export function startBrowserWorkerTask(owner, signal, start) {
  const admittedTask = acquireBrowserWorkerSlot(owner, signal).then(lease => {
    if (signal?.aborted) { lease.release(); throw failure('CANCELLED'); }
    try {
      const task = start(signal);
      if (!task || !task.result || !task.settled || typeof task.settled.then !== 'function')
        throw new TypeError('Browser worker task must expose result and settled promises.');
      return { task, lease };
    } catch (error) { lease.release(); throw error; }
  });
  return {
    result: admittedTask.then(({ task }) => task.result),
    settled: admittedTask.then(async ({ task, lease }) => {
      try { await task.settled; } finally { lease.release(); }
    }, () => undefined),
  };
}
