// One worker budget per importing browser realm. Callers retain their lease
// until their fixed worker reports completion or termination.
const capacity = 2;
const maxQueued = 64;
const queue = [];
const active = new Map();
let nextId = 0, admitted = 0, released = 0, cancelled = 0;

// Keep the lease code for schedulers and the browser abort name for callers
// that cancel before the adapter has installed its own abort handler.
function failure(code) {
  const error = new Error(code);
  error.code = code;
  if (code === 'CANCELLED') error.name = 'AbortError';
  return error;
}
const owners = new Set(['chain-b-captured', 'histogram', 'openchemlib-mmff94', 'pubchem-mmff94-batch', 'cafes-qh9-orbital']);

export function browserWorkerCapacitySnapshot() {
  return Object.freeze({ capacity, active: active.size, queued: queue.length,
    owners: Object.freeze(Object.fromEntries([...owners].map(owner => [owner,
      [...active.values()].filter(item => item.owner === owner).length]))),
    admitted, released, cancelled });
}

// Diagnostic timing stays with a single private caller in this realm. No inputs or messages retained.
let leaseMarks;
const stamps = ['start','enqueue','localGrant','sharedRequest','sharedGrant','constructionStart',
  'constructed','firstReply','acknowledged','referenceStart','referenceEnd','hostCleanup',
  'release','callerReturn','quarantine','cancelRequested','fallback'];

export function createPrivateOrbitalClock(now = () => performance.now()) {
  const entries = [];
  let overflow = false, previous = -1, invalid = false;
  function begin(field) {
    if (entries.length >= 54 || ![1,2].includes(field)) { overflow = true; return; }
    const row = { field, ordinal:entries.length+1, outcome:'pending', grantOwners:null, sharedLease:null };
    for (const key of stamps) row[key] = null;
    entries.push(row);
    function mark(key) {
      if (invalid || !stamps.includes(key) || row[key] !== null) return;
      try {
        const stamp = now();
        if (!Number.isFinite(stamp) || stamp < 0 || stamp < previous) { invalid = true; return; }
        previous = row[key] = stamp;
      } catch { invalid = true; }
    }
    mark('start');
    return Object.freeze({
      mark,
      grant(signal) {
        if (!signal || row.localGrant!==null) return;
        mark('localGrant');
        leaseMarks ??= new WeakMap();
        leaseMarks.set(signal, {
          request() { mark('sharedRequest'); },
          acquired(id) {
            mark('sharedGrant');
            row.sharedLease = id;
            row.grantOwners = browserWorkerCapacitySnapshot().owners;
          },
          release() { mark('release'); }
        });
      },
      returned(route) {
        if (row.outcome !== 'pending') return;
        mark('callerReturn');
        row.outcome = ['webgpu','cpu-fallback','cancelled','timed-out','rejected'].includes(route) ? route : 'rejected';
      }
    });
  }
  // Re-read after cancellation to observe late cleanup. A prior snapshot never changes.
  function read() {
    return Object.freeze({schema:'cafes-private-host-clock@1', overflow, invalid,
      batches:Object.freeze(entries.map(entry => Object.freeze({...entry})))});
  }
  return Object.freeze({begin,read});
}

function pump() {
  while (active.size < capacity && queue.length) {
    const item = queue.shift();
    if (item.cancelled) continue;
    // An earlier abort listener can release a peer and drain this queue before
    // our listener runs, or stop propagation altogether. Settle the waiter
    // here. A shifted item no longer needs another pump.
    if (item.signal?.aborted) { item.abort(); continue; }
    item.signal?.removeEventListener('abort', item.abort);
    const record = { id: item.id, owner: item.owner, released: false };
    active.set(item.id, record); admitted++;
    if (item.timing) { try { item.timing.acquired(item.id); } catch {} }
    let done = false;
    item.resolve(Object.freeze({
      id: item.id,
      release() {
        if (done) return;
        done = true; record.released = true; active.delete(item.id); released++;
        if (item.timing) { try { item.timing.release(); } catch {} }
        pump();
      },
    }));
  }
}

export function acquireBrowserWorkerSlot(owner, signal) {
  const timing = leaseMarks && owner === 'cafes-qh9-orbital' && signal ? leaseMarks.get(signal) : undefined;
  if (timing) { leaseMarks.delete(signal); timing.request(); }
  if (!owners.has(owner)) return Promise.reject(new TypeError('Unknown browser worker owner.'));
  if (signal?.aborted) return Promise.reject(failure('CANCELLED'));
  if (nextId === Number.MAX_SAFE_INTEGER) return Promise.reject(failure('RESOURCE_LIMIT'));
  if (active.size >= capacity && queue.length >= maxQueued)
    return Promise.reject(failure('RESOURCE_LIMIT'));
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    const item = { id, owner, signal, timing, resolve, reject, cancelled: false, abort: null };
    item.abort = () => {
      if (item.cancelled) return;
      item.cancelled = true; cancelled++;
      const index = queue.indexOf(item);
      if (index !== -1) queue.splice(index, 1);
      signal?.removeEventListener('abort', item.abort);
      reject(failure('CANCELLED'));
      if (index !== -1) pump();
    };
    signal?.addEventListener('abort', item.abort, { once: true });
    if (signal?.aborted) { item.abort(); return; }
    queue.push(item); pump();
  });
}

/** For a single promise that represents actual cleanup, including on failure.
 * Cancellation of the caller alone is not evidence of worker settlement. */
export async function runBrowserWorkerUntilSettled(owner, signal, work) {
  const lease = await acquireBrowserWorkerSlot(owner, signal);
  try {
    // Admission can race cancellation before this continuation runs.
    if (signal?.aborted) throw failure('CANCELLED');
    return await work(signal);
  } finally {
    lease.release();
  }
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
