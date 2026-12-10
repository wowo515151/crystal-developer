import { validateSolverResult } from '../adapter-contract.mjs';
import { calculateFirstPartyFractionalPhaseSum } from './first-party-fractional-phase-sum-core.mjs';
import { validateFirstPartyFractionalPhaseSumInput } from './first-party-fractional-phase-sum-contract.mjs';
import { buildFirstPartyFractionalPhaseSumResult } from './first-party-fractional-phase-sum-result.mjs';

const TIMEOUT_MS = 30_000;
const FAILURE_CODES = new Set([
  'FIRST_PARTY_FRACTIONAL_PHASE_SUM_INPUT_REJECTED',
  'FIRST_PARTY_FRACTIONAL_PHASE_SUM_CALCULATION_FAILED',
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

function snapshotData(value, state = { seen: new Set(), count: 0 }, depth = 0) {
  if (depth > 8 || ++state.count > 2_000) throw new TypeError('Worker result exceeds the bounded data snapshot.');
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value !== 'object' || state.seen.has(value)) throw new TypeError('Worker result must contain acyclic JSON data only.');
  state.seen.add(value);
  try {
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype) throw new TypeError('Worker arrays must be ordinary dense arrays.');
      const length = Object.getOwnPropertyDescriptor(value, 'length')?.value;
      if (!Number.isSafeInteger(length) || length > 256) throw new TypeError('Worker array exceeds the bounded result size.');
      const keys = Reflect.ownKeys(value);
      if (keys.length !== length + 1 || !keys.includes('length')) throw new TypeError('Worker arrays must be dense and have no extra fields.');
      const output = [];
      for (let index = 0; index < length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) throw new TypeError('Worker array entries must be data values.');
        output.push(snapshotData(descriptor.value, state, depth + 1));
      }
      return output;
    }
    if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
      throw new TypeError('Worker records must be plain data records.');
    }
    const keys = Reflect.ownKeys(value);
    if (keys.length > 64 || keys.some(key => typeof key !== 'string')) throw new TypeError('Worker record has too many or symbolic fields.');
    const output = Object.create(null);
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) throw new TypeError('Worker records must contain data values only.');
      output[key] = snapshotData(descriptor.value, state, depth + 1);
    }
    return output;
  } finally { state.seen.delete(value); }
}

function exactRecord(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${label} must be a record.`);
  const actual = Reflect.ownKeys(value);
  if (actual.length !== keys.length || actual.some(key => typeof key !== 'string' || !keys.includes(key))) {
    throw new TypeError(`${label} has an unexpected shape.`);
  }
  const output = Object.create(null);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) throw new TypeError(`${label} must contain enumerable data fields only.`);
    output[key] = descriptor.value;
  }
  return output;
}

function matrixEqual(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length
    && actual.every((row, index) => Array.isArray(row) && row.length === expected[index].length
      && row.every((value, axis) => value === expected[index][axis]));
}

function stringsEqual(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length
    && actual.every((value, index) => value === expected[index]);
}

export function bindFirstPartyFractionalPhaseSumResult(untrustedResult, expectedResult) {
  const snapshot = snapshotData(untrustedResult);
  const raw = exactRecord(snapshot, RESULT_KEYS, 'Worker result');
  if (!Array.isArray(raw.metrics) || raw.metrics.length !== 3) throw new TypeError('Worker must return exactly three phase-sum metrics.');
  const metrics = raw.metrics.map((metric, index) => exactRecord(metric, ['label', 'value', 'units'], `Metric ${index + 1}`));
  const network = exactRecord(raw.network, NETWORK_KEYS, 'Worker network');
  const provenance = exactRecord(raw.provenance, Object.keys(expectedResult.provenance), 'Worker provenance');
  const normalized = validateSolverResult({ ...raw, metrics, network, provenance });
  if (normalized.summary !== expectedResult.summary || normalized.structure !== null
    || normalized.sphereGeometry !== undefined || normalized.metrics.length !== 3
    || normalized.metrics.some((metric, index) => metric.label !== expectedResult.metrics[index].label
      || metric.units !== expectedResult.metrics[index].units || metric.value !== expectedResult.metrics[index].value)) {
    throw new RangeError('Worker metrics or summary do not match the submitted fractional phase-sum input.');
  }
  const actual = normalized.network;
  const expectedNetwork = expectedResult.network;
  if (!actual || actual.label !== expectedNetwork.label || actual.nodeValueMeaning !== expectedNetwork.nodeValueMeaning
    || actual.edgeMeaning !== expectedNetwork.edgeMeaning || actual.coordinatesMeaning !== expectedNetwork.coordinatesMeaning
    || actual.nodeValues !== null || !stringsEqual(actual.nodeLabels, expectedNetwork.nodeLabels)
    || !matrixEqual(actual.nodeCoordinatesAngstrom, expectedNetwork.nodeCoordinatesAngstrom)
    || !matrixEqual(actual.edges, expectedNetwork.edges)) {
    throw new RangeError('Worker point scene does not match the submitted lattice and caller points.');
  }
  const actualProvenanceKeys = Object.keys(normalized.provenance).sort();
  const expectedProvenanceKeys = Object.keys(expectedResult.provenance).sort();
  if (!stringsEqual(actualProvenanceKeys, expectedProvenanceKeys)
    || expectedProvenanceKeys.some(key => normalized.provenance[key] !== expectedResult.provenance[key])) {
    throw new TypeError('Worker provenance does not preserve the submitted Miller tuple, point order, labels and weights.');
  }
  return normalized;
}

export function runFirstPartyFractionalPhaseSum(untrustedInput, { signal } = {}) {
  let request;
  try { request = validateFirstPartyFractionalPhaseSumInput(untrustedInput); }
  catch (error) { return Promise.reject(error); }
  if (signal?.aborted) return Promise.reject(abortError('Fractional phase-sum run cancelled.'));
  if (typeof Worker !== 'function') return Promise.reject(new Error('Fractional phase-sum calculation requires a same-origin module Worker.'));

  let expected;
  try {
    const localCore = calculateFirstPartyFractionalPhaseSum(request);
    expected = validateSolverResult(buildFirstPartyFractionalPhaseSumResult(request, localCore));
  } catch (error) { return Promise.reject(error); }

  return new Promise((resolve, reject) => {
    let worker;
    let timer;
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      try { worker?.terminate(); } catch { /* Settle exactly once if terminate itself fails. */ }
      callback(value);
    };
    const abort = () => finish(reject, abortError('Fractional phase-sum run cancelled.'));
    try {
      worker = new Worker(new URL('./first-party-fractional-phase-sum-worker.mjs', import.meta.url), {
        type: 'module', name: 'first-party-fractional-phase-sum-v1',
      });
      timer = setTimeout(() => finish(reject, abortError('Fractional phase-sum run exceeded its 30 second limit.', 'TimeoutError')), TIMEOUT_MS);
      signal?.addEventListener('abort', abort, { once: true });
      worker.addEventListener('message', event => {
        const message = event.data;
        if (message?.requestId !== 1) return;
        if (message.type === 'result') {
          try { finish(resolve, bindFirstPartyFractionalPhaseSumResult(message.result, expected)); }
          catch (error) { finish(reject, error); }
        } else if (message.type === 'error') {
          const code = FAILURE_CODES.has(message.code) ? message.code : 'FIRST_PARTY_FRACTIONAL_PHASE_SUM_CALCULATION_FAILED';
          finish(reject, new Error(`${code} (worker): ${String(message.message || 'Worker failed.').slice(0, 240)}`));
        }
      });
      worker.addEventListener('error', event => finish(reject,
        new Error(`FIRST_PARTY_FRACTIONAL_PHASE_SUM_CALCULATION_FAILED (worker-load): ${String(event.message || 'Worker failed to load.').slice(0, 240)}`)), { once: true });
      worker.addEventListener('messageerror', () => finish(reject,
        new Error('FIRST_PARTY_FRACTIONAL_PHASE_SUM_CALCULATION_FAILED (worker-message): Result could not be decoded.')), { once: true });
      worker.postMessage({ type: 'run', requestId: 1, input: request });
    } catch (error) { finish(reject, error); }
  });
}

