import { validateSolverResult } from '../adapter-contract.mjs';
import { calculateFirstPartyCellReciprocalPlane } from './first-party-cell-reciprocal-plane-core.mjs';
import { validateFirstPartyCellReciprocalPlaneInput } from './first-party-cell-reciprocal-plane-contract.mjs';
import { buildFirstPartyCellReciprocalPlaneResult } from './first-party-cell-reciprocal-plane-result.mjs';

const TIMEOUT_MS = 30_000;
const FAILURE_CODES = new Set([
  'FIRST_PARTY_CELL_RECIPROCAL_PLANE_INPUT_REJECTED',
  'FIRST_PARTY_CELL_RECIPROCAL_PLANE_CALCULATION_FAILED',
]);
const RESULT_KEYS = Object.freeze(['summary', 'metrics', 'network', 'provenance']);
const NETWORK_KEYS = Object.freeze([
  'label', 'nodeCoordinatesAngstrom', 'nodeLabels', 'edges', 'nodeValues',
  'nodeValueMeaning', 'edgeMeaning', 'coordinatesMeaning',
]);

function abortError(message, name = 'AbortError') {
  if (typeof DOMException === 'function') return new DOMException(message, name);
  const error = new Error(message);
  error.name = name;
  return error;
}

function ownDataRecord(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError(`${label} must be a plain data record.`);
  }
  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.length !== keys.length || ownKeys.some(key => typeof key !== 'string' || !keys.includes(key))) {
    throw new TypeError(`${label} has an unexpected result shape.`);
  }
  const copy = Object.create(null);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
      throw new TypeError(`${label} must contain enumerable data fields only.`);
    }
    copy[key] = descriptor.value;
  }
  return copy;
}

function snapshotWorkerData(value, state = { seen: new Set(), count: 0 }, depth = 0) {
  if (depth > 8 || ++state.count > 2_000) throw new TypeError('Worker result exceeds the bounded data snapshot.');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return value;
  if (typeof value !== 'object' || state.seen.has(value)) throw new TypeError('Worker result must contain acyclic JSON data only.');
  state.seen.add(value);
  try {
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype) throw new TypeError('Worker arrays must be ordinary dense arrays.');
      const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
      if (!lengthDescriptor || !Object.hasOwn(lengthDescriptor, 'value') || !Number.isSafeInteger(lengthDescriptor.value)
        || lengthDescriptor.value > 256) throw new TypeError('Worker array length is outside the bounded data snapshot.');
      const length = lengthDescriptor.value;
      const keys = Reflect.ownKeys(value);
      if (keys.length !== length + 1 || !keys.includes('length')) throw new TypeError('Worker array must be dense and contain no extra properties.');
      const copy = [];
      for (let index = 0; index < length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
          throw new TypeError('Worker array elements must be enumerable data values.');
        }
        copy.push(snapshotWorkerData(descriptor.value, state, depth + 1));
      }
      return copy;
    }
    if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
      throw new TypeError('Worker records must be plain data objects.');
    }
    const keys = Reflect.ownKeys(value);
    if (keys.length > 64 || keys.some(key => typeof key !== 'string')) throw new TypeError('Worker record has too many or symbolic fields.');
    const copy = Object.create(null);
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
        throw new TypeError('Worker records must contain enumerable data values.');
      }
      copy[key] = snapshotWorkerData(descriptor.value, state, depth + 1);
    }
    return copy;
  } finally {
    state.seen.delete(value);
  }
}

function sameStringArray(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length
    && actual.every((value, index) => value === expected[index]);
}

function sameMatrix(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length
    && actual.every((row, index) => Array.isArray(row) && row.length === expected[index].length
      && row.every((value, axis) => value === expected[index][axis]));
}

function exactExpectedResult(untrustedResult, expectedResult) {
  const snapshot = snapshotWorkerData(untrustedResult);
  const raw = ownDataRecord(snapshot, RESULT_KEYS, 'Worker result');
  const network = ownDataRecord(raw.network, NETWORK_KEYS, 'Worker network');
  if (!Array.isArray(raw.metrics) || raw.metrics.length !== 4) {
    throw new TypeError('Cell-geometry worker must return exactly four numeric metrics.');
  }
  const metrics = raw.metrics.map((metric, index) => ownDataRecord(metric, ['label', 'value', 'units'], `Worker metric ${index + 1}`));
  const provenance = ownDataRecord(raw.provenance, Object.keys(expectedResult.provenance), 'Worker provenance');
  const normalized = validateSolverResult({ ...raw, metrics, network, provenance });
  const expected = expectedResult;
  if (normalized.structure !== null || normalized.sphereGeometry !== undefined
    || normalized.summary !== expected.summary || normalized.metrics.length !== expected.metrics.length
    || normalized.metrics.some((metric, index) => metric.label !== expected.metrics[index].label
      || metric.units !== expected.metrics[index].units || metric.value !== expected.metrics[index].value)) {
    throw new RangeError('Cell-geometry worker metrics or summary do not match the submitted cell and indices.');
  }
  const actualNetwork = normalized.network;
  const expectedNetwork = expected.network;
  if (!actualNetwork || actualNetwork.label !== expectedNetwork.label
    || actualNetwork.nodeValueMeaning !== expectedNetwork.nodeValueMeaning || actualNetwork.edgeMeaning !== expectedNetwork.edgeMeaning
    || actualNetwork.coordinatesMeaning !== expectedNetwork.coordinatesMeaning || actualNetwork.nodeValues !== null
    || !sameStringArray(actualNetwork.nodeLabels, expectedNetwork.nodeLabels)
    || !sameMatrix(actualNetwork.nodeCoordinatesAngstrom, expectedNetwork.nodeCoordinatesAngstrom)
    || !sameMatrix(actualNetwork.edges, expectedNetwork.edges)) {
    throw new RangeError('Cell-geometry worker scene does not match the submitted cell, sites, and normal indicator.');
  }
  const actualKeys = Object.keys(normalized.provenance).sort();
  const expectedKeys = Object.keys(expected.provenance).sort();
  if (!sameStringArray(actualKeys, expectedKeys)
    || expectedKeys.some(key => normalized.provenance[key] !== expected.provenance[key])) {
    throw new TypeError('Cell-geometry worker provenance does not match the submitted primitive indices and site labels.');
  }
  return normalized;
}

export function runFirstPartyCellReciprocalPlane(input, { signal } = {}) {
  let request;
  try { request = validateFirstPartyCellReciprocalPlaneInput(input); }
  catch (error) { return Promise.reject(error); }
  if (signal?.aborted) return Promise.reject(abortError('Cell-geometry run cancelled.'));
  if (typeof Worker !== 'function') return Promise.reject(new Error('Cell-geometry calculation requires a same-origin module Worker.'));

  let expected;
  try { expected = validateSolverResult(buildFirstPartyCellReciprocalPlaneResult(request, calculateFirstPartyCellReciprocalPlane(request))); }
  catch (error) { return Promise.reject(error); }

  return new Promise((resolve, reject) => {
    let worker;
    let timer;
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      try { worker?.terminate(); } catch { /* Settling remains exactly once even if a platform worker rejects terminate. */ }
      callback(value);
    };
    const abort = () => finish(reject, abortError('Cell-geometry run cancelled.'));
    try {
      worker = new Worker(new URL('./first-party-cell-reciprocal-plane-worker.mjs', import.meta.url), {
        type: 'module',
        name: 'first-party-cell-reciprocal-plane-v1',
      });
      timer = setTimeout(() => finish(reject,
        abortError('Cell-geometry run exceeded its 30 second limit.', 'TimeoutError')), TIMEOUT_MS);
      signal?.addEventListener('abort', abort, { once: true });
      worker.addEventListener('message', event => {
        const message = event.data;
        if (message?.requestId !== 1) return;
        if (message.type === 'result') {
          try { finish(resolve, exactExpectedResult(message.result, expected)); }
          catch (error) { finish(reject, error); }
        } else if (message.type === 'error') {
          const code = FAILURE_CODES.has(message.code) ? message.code : 'FIRST_PARTY_CELL_RECIPROCAL_PLANE_CALCULATION_FAILED';
          finish(reject, new Error(`${code} (worker): ${String(message.message || 'Cell-geometry worker failed.').slice(0, 240)}`));
        }
      });
      worker.addEventListener('error', event => finish(reject,
        new Error(`FIRST_PARTY_CELL_RECIPROCAL_PLANE_CALCULATION_FAILED (worker-load): ${String(event.message || 'Worker failed to load.').slice(0, 240)}`)), { once: true });
      worker.addEventListener('messageerror', () => finish(reject,
        new Error('FIRST_PARTY_CELL_RECIPROCAL_PLANE_CALCULATION_FAILED (worker-message): Result could not be decoded.')), { once: true });
      worker.postMessage({ type: 'run', requestId: 1, input: request });
    } catch (error) {
      finish(reject, error);
    }
  });
}
