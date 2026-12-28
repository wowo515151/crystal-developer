import { startBrowserWorkerTask } from './browser-worker-capacity.mjs';

// Fixed opt-in worker provisioned beside the pinned OCL assets by the host.
// A cancelled response does not release a computation lease.
const capacity = 2;
const idleRetirementMs = 30000;
const maxWireBytes = 64000;
const slots = [];
let nextId = 0, cancellations = 0;
const runtimeIdentity = Object.freeze({ schemaVersion:1, engine:'OpenChemLib JS', version:'9.26.0',
  moduleSHA256:'2d7fb693bc4ee83dbc8d3a2fd3cd7edcc0195ac2af3b5daac948b4f99cede4b3',
  resourcesSHA256:'d2741130d5a5546aeebebc43eb3dac937881b04755fefe5925e4b228a56bee14' });
/** Deployment availability only. The fixed worker independently verifies the bytes. */
export async function probeBrowserCapturedChainB() {
  try {
    const response = await fetch(new URL('../../../assets/solvers/chain-b-runtime.json', import.meta.url),
      { cache:'no-store', redirect:'error', credentials:'same-origin' });
    if (!response.ok) return false;
    const reader = response.body?.getReader();
    if (!reader) return false;
    const chunks = []; let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        size += value.byteLength;
        if (size > 2048) { await reader.cancel(); return false; }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    const value = JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(bytes));
    return Object.keys(value).length === Object.keys(runtimeIdentity).length &&
      Object.entries(runtimeIdentity).every(([key, expected]) => value[key] === expected);
  } catch { return false; }
}
const error = code => Object.assign(Error(code), { code });
export function capturedChainBBrowserSnapshot() {
  return Object.freeze({ capacity, allocated: slots.length, busy: slots.filter(s => s.task).length,
    quarantined: slots.filter(s => s.quarantined).length, cancellations });
}
function allocate() {
  const idle = slots.find(s => !s.task && !s.quarantined);
  if (idle) { clearTimeout(idle.idleTimer); idle.idleTimer = null; return idle; }
  if (slots.length >= capacity) throw error('RESOURCE_LIMIT');
  const worker = new Worker(new URL('../../../assets/solvers/chain-b-captured-worker.mjs', import.meta.url),
    { type: 'module', name: 'chain-b-captured-v1' });
  const slot = { worker, task: null, quarantined: false, idleTimer: null, retired: false };
  slots.push(slot);
  const quarantine = () => {
    if (slot.retired) return;
    clearTimeout(slot.idleTimer);
    slot.quarantined = true;
    if (slot.task) {
      slot.task.signal.removeEventListener('abort', slot.task.abort);
      clearTimeout(slot.task.timer);
      slot.task.reject(error('DEPENDENCY_UNAVAILABLE'));
    }
    // No completion acknowledgement: retain this slot permanently.
  };
  worker.addEventListener('error', quarantine);
  worker.addEventListener('messageerror', quarantine);
  worker.addEventListener('message', ({ data }) => {
    const t = slot.task;
    if (slot.quarantined || !t || data?.id !== t.id || !['error', t.kind === 'inspect-smiles' ? 'smiles-result' : 'result'].includes(data.type)) {
      quarantine(); return;
    }
    slot.task = null;
    t.signal.removeEventListener('abort', t.abort);
    clearTimeout(t.timer);
    t.release();
    // Only acknowledged, idle workers may be retired. Active and quarantined leases stay held.
    slot.idleTimer = setTimeout(() => {
      if (slot.task || slot.quarantined || slot.retired) return;
      try { slot.worker.terminate(); }
      catch { quarantine(); return; }
      slot.retired = true;
      const index = slots.indexOf(slot);
      if (index !== -1) slots.splice(index, 1);
    }, idleRetirementMs);
    if (t.abandoned || t.signal.aborted) { t.reject(error('CANCELLED')); return; }
    if (data.type === 'error') {
      const inspectionCodes = ['SMILES_SOURCE','SMILES_SERIALIZE','SMILES_PARSE','SMILES_MAP','SMILES_MAP_API','SMILES_MAP_COUNT','SMILES_MAP_TAG','SMILES_MAP_COVERAGE','SMILES_GRAPH','SMILES_HYDROGEN','SMILES_DIGEST'];
      t.reject(error(t.kind === 'inspect-smiles' && inspectionCodes.includes(data.code) ? data.code :
        data.code === 'VALIDATION_FAILED' ? data.code : 'OPERATOR_FAILED'));
    }
    else if (t.kind === 'inspect-smiles') {
      const r = data.receipt;
      if (!r || r.kind !== 'captured-mapped-smiles@1' || typeof r.smiles !== 'string' || r.smiles.length > 8192 ||
          JSON.stringify(r).length > 32768) t.reject(error('VALIDATION_FAILED'));
      else t.resolve(r);
    } else if (typeof data.project !== 'string' || new TextEncoder().encode(data.project).length > 1046528)
      t.reject(error('RESOURCE_LIMIT'));
    else t.resolve(data.project);
  });
  return slot;
}
export function startBrowserCapturedChainB(request, signal) {
  const snapshot = snapshotWireData(request);
  return startBrowserWorkerTask('chain-b-captured', signal, admittedSignal => start(snapshot, admittedSignal, 'run'));
}
export function inspectBrowserCapturedChainBSmiles(request, signal) {
  const snapshot = snapshotWireData(request);
  return startBrowserWorkerTask('chain-b-captured', signal, admittedSignal => start(snapshot, admittedSignal, 'inspect-smiles'));
}
function snapshotWireData(value, state = { count: 0, bytes: 0, active: new WeakSet() }, depth = 0) {
  if (++state.count > 512 || depth > 10) throw error('RESOURCE_LIMIT');
  if (value === null) { chargeWireBytes(state, 4); return value; }
  if (typeof value === 'string') { chargeWireBytes(state, jsonStringBytes(value, maxWireBytes - state.bytes)); return value; }
  if (typeof value === 'boolean') { chargeWireBytes(state, value ? 4 : 5); return value; }
  if (typeof value === 'number' && Number.isFinite(value)) { chargeWireBytes(state, JSON.stringify(value).length); return value; }
  if (!value || typeof value !== 'object') throw error('VALIDATION_FAILED');
  if (state.active.has(value)) throw error('VALIDATION_FAILED');
  const array = Array.isArray(value), proto = Object.getPrototypeOf(value);
  if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) throw error('VALIDATION_FAILED');
  const keys = Reflect.ownKeys(value);
  if (array) {
    const length = Object.getOwnPropertyDescriptor(value, 'length')?.value;
    if (!Number.isSafeInteger(length) || length < 0 || length > 256) throw error('RESOURCE_LIMIT');
    if (keys.length !== length + 1) throw error('VALIDATION_FAILED');
    chargeWireBytes(state, 2 + Math.max(0, length - 1));
    const out = new Array(length);
    state.active.add(value);
    try {
      for (let i = 0; i < length; i++) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
        if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) throw error('VALIDATION_FAILED');
        out[i] = snapshotWireData(descriptor.value, state, depth + 1);
      }
    } finally { state.active.delete(value); }
    return out;
  }
  if (keys.length > 32) throw error('RESOURCE_LIMIT');
  chargeWireBytes(state, 2 + Math.max(0, keys.length - 1));
  const out = Object.create(null);
  state.active.add(value);
  try {
    for (const key of keys) {
      if (typeof key !== 'string' || ['__proto__', 'prototype', 'constructor', 'toJSON'].includes(key)) throw error('VALIDATION_FAILED');
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) throw error('VALIDATION_FAILED');
      chargeWireBytes(state, jsonStringBytes(key, maxWireBytes - state.bytes) + 1);
      out[key] = snapshotWireData(descriptor.value, state, depth + 1);
    }
  } finally { state.active.delete(value); }
  return out;
}
function chargeWireBytes(state, bytes) {
  if (!Number.isSafeInteger(bytes) || bytes < 0 || state.bytes + bytes > maxWireBytes) throw error('RESOURCE_LIMIT');
  state.bytes += bytes;
}
function jsonStringBytes(value, remaining) {
  let bytes = 2;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code === 0x22 || code === 0x5c) bytes += 2;
    else if (code < 0x20) bytes += code === 8 || code === 9 || code === 10 || code === 12 || code === 13 ? 2 : 6;
    else if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) { bytes += 4; i++; }
      else bytes += 6;
    } else if (code >= 0xdc00 && code <= 0xdfff) bytes += 6;
    else if (code <= 0x7f) bytes++;
    else if (code <= 0x7ff) bytes += 2;
    else bytes += 3;
    if (bytes > remaining) throw error('RESOURCE_LIMIT');
  }
  return bytes;
}
function start(request, signal, kind) {
  if (!signal || signal.aborted) throw error('CANCELLED');
  if (nextId === Number.MAX_SAFE_INTEGER) throw error('RESOURCE_LIMIT');
  const slot = allocate(), id = ++nextId;
  let release;
  const settled = new Promise(resolve => { release = resolve; });
  const result = new Promise((resolve, reject) => {
    const abandon = code => {
      if (!slot.task || slot.task.id !== id || slot.task.abandoned) return;
      slot.task.abandoned = true; cancellations++;
      try { slot.worker.postMessage({ type:'cancel', id }); } catch { slot.quarantined = true; }
      reject(error(code));
    };
    const abort = () => abandon('CANCELLED');
    const timer = setTimeout(() => abandon('TIMED_OUT'), 45000);
    slot.task = { id, kind, signal, resolve, reject, release, abort, timer, abandoned:false };
    signal.addEventListener('abort', abort, { once: true });
    try { slot.worker.postMessage({ type: kind, id, request }); }
    catch {
      slot.quarantined = true; signal.removeEventListener('abort', abort); clearTimeout(timer);
      reject(error('OPERATOR_FAILED'));
    }
  });
  return { result, settled };
}
