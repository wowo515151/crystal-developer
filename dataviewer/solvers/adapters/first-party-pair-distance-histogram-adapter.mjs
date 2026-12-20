import { validateSolverResult } from '../adapter-contract.mjs';
import { validateFirstPartyPairDistanceHistogramInput } from './first-party-pair-distance-histogram-contract.mjs';
import { PAIR_MEASUREMENT_KIND } from '../adapter-contract.mjs';

const TIMEOUT_MS = 30_000;
const REQUEST_BINDING_RELATIVE_TOLERANCE = 1e-12;
const FAILURE_CODES = new Set([
  'FIRST_PARTY_PAIR_DISTANCE_HISTOGRAM_INPUT_REJECTED',
  'FIRST_PARTY_PAIR_DISTANCE_HISTOGRAM_CALCULATION_FAILED',
]);
const SUMMARY_METRICS = Object.freeze([
  ['Minimum pair separation', 'Å'],
  ['Mean pair separation', 'Å'],
  ['RMS pair separation', 'Å'],
  ['Maximum pair separation', 'Å'],
]);
const RESULT_KEYS = Object.freeze(['summary', 'metrics', 'network', 'pairMeasurement', 'provenance']);

function abortError(message, name = 'AbortError') {
  if (typeof DOMException === 'function') return new DOMException(message, name);
  const error = new Error(message); error.name = name; return error;
}

function relativeEqual(actual, expected) {
  if (actual === 0 || expected === 0) return actual === expected;
  if (actual === expected) return true;
  const scale = Math.max(Math.abs(actual), Math.abs(expected));
  return scale > 0 && Math.abs(actual - expected) <= REQUEST_BINDING_RELATIVE_TOLERANCE * scale;
}

function snapshotWorkerData(value, state = { count: 0 }, depth = 0) {
  state.count++;
  if (state.count > 4096 || depth > 8) throw new TypeError('Pair-distance worker result exceeds its bounded data shape.');
  if (value === null || typeof value === 'string' || typeof value === 'boolean'
    || (typeof value === 'number' && Number.isFinite(value))) return value;
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype) throw new TypeError('Pair-distance worker arrays must be ordinary arrays.');
    const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
    const length = lengthDescriptor && Object.hasOwn(lengthDescriptor, 'value') ? lengthDescriptor.value : -1;
    if (!Number.isSafeInteger(length) || length > 64) throw new TypeError('Pair-distance worker array length exceeds the route bound.');
    const keys = Reflect.ownKeys(value);
    if (keys.length !== length + 1 || !keys.includes('length') || keys.some(key => key !== 'length'
      && (typeof key !== 'string' || !/^(0|[1-9][0-9]*)$/u.test(key) || Number(key) >= length))) {
      throw new TypeError('Pair-distance worker arrays must be dense without extra fields.');
    }
    const copy = new Array(length);
    for (let index = 0; index < length; index++) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
        throw new TypeError('Pair-distance worker arrays must contain enumerable data values.');
      }
      copy[index] = snapshotWorkerData(descriptor.value, state, depth + 1);
    }
    return copy;
  }
  if (!value || typeof value !== 'object'
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError('Pair-distance worker result must contain plain data records.');
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length > 64 || keys.some(key => typeof key !== 'string')) {
    throw new TypeError('Pair-distance worker records exceed the bounded string-key shape.');
  }
  const copy = {};
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
      throw new TypeError('Pair-distance worker records must contain enumerable data properties only.');
    }
    copy[key] = snapshotWorkerData(descriptor.value, state, depth + 1);
  }
  return copy;
}

function freezeTree(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const key of Reflect.ownKeys(value)) freezeTree(value[key]);
  return Object.freeze(value);
}

function deriveExpectedRequest(request) {
  const pointCount = request.coordinatesAngstrom.length;
  let minimum = Infinity;
  let maximum = -Infinity;
  let total = 0;
  let rmsScale = 0;
  let scaledSquareSum = 0;
  let firstIndex = -1;
  let secondIndex = -1;
  for (let first = 0; first < pointCount; first++) {
    for (let second = first + 1; second < pointCount; second++) {
      const a = request.coordinatesAngstrom[first];
      const b = request.coordinatesAngstrom[second];
      const distance = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      if (!Number.isFinite(distance)) throw new RangeError('Validated request pair distance is non-finite.');
      minimum = Math.min(minimum, distance);
      total += distance;
      if (distance > 0) {
        if (distance > rmsScale) {
          const ratio = rmsScale / distance;
          scaledSquareSum = 1 + scaledSquareSum * ratio * ratio;
          rmsScale = distance;
        } else {
          const ratio = distance / rmsScale;
          scaledSquareSum += ratio * ratio;
        }
      }
      if (distance > maximum) {
        maximum = distance;
        firstIndex = first;
        secondIndex = second;
      }
    }
  }
  const pairCount = pointCount * (pointCount - 1) / 2;
  if (pairCount < 1 || firstIndex < 0 || secondIndex <= firstIndex) throw new Error('Validated request has no unordered point pair.');
  const mean = total / pairCount;
  const rms = rmsScale === 0 ? 0 : rmsScale * Math.sqrt(scaledSquareSum / pairCount);
  const center = [0, 1, 2].map(axis => request.coordinatesAngstrom.reduce((sum, point) => sum + point[axis], 0) / pointCount);
  const centeredCoordinates = request.coordinatesAngstrom.map(point => point.map((coordinate, axis) => coordinate - center[axis]));
  if (![minimum, mean, rms, maximum, ...center, ...centeredCoordinates.flat()].every(Number.isFinite)) {
    throw new RangeError('Request-derived pair summary or display coordinates are non-finite.');
  }
  return {
    minimum, mean, rms, maximum, firstIndex, secondIndex,
    firstLabel: request.siteLabels[firstIndex], secondLabel: request.siteLabels[secondIndex],
    centeredCoordinates, labels: [...request.siteLabels],
  };
}

function assertPairResultMatchesRequest(untrustedResult, request, expected) {
  const result = snapshotWorkerData(untrustedResult);
  if (!result || Array.isArray(result) || Reflect.ownKeys(result).length !== RESULT_KEYS.length
    || Reflect.ownKeys(result).some(key => typeof key !== 'string' || !RESULT_KEYS.includes(key))) {
    throw new TypeError('Pair-distance worker must return the canonical result with a pair measurement.');
  }
  if (!Object.hasOwn(result, 'pairMeasurement') || result.pairMeasurement === null) {
    throw new TypeError('Pair-distance worker must return a non-null pair measurement.');
  }
  const normalized = validateSolverResult(result);
  if (!normalized.pairMeasurement || !normalized.network || normalized.structure || normalized.sphereGeometry) {
    throw new TypeError('Pair-distance worker result must include the required network measurement.');
  }
  const network = normalized.network;
  if (network.edges.length !== 0 || network.nodeValues !== null
    || network.nodeLabels.length !== expected.labels.length
    || network.nodeCoordinatesAngstrom.length !== expected.centeredCoordinates.length) {
    throw new TypeError('Pair-distance worker network must preserve the request point count without graph edges.');
  }
  for (let index = 0; index < expected.labels.length; index++) {
    if (network.nodeLabels[index] !== expected.labels[index]
      || network.nodeCoordinatesAngstrom[index].some((coordinate, axis) => !Object.is(coordinate, expected.centeredCoordinates[index][axis]))) {
      throw new TypeError('Pair-distance worker network labels and centroid-centered coordinates must match the request.');
    }
  }

  const expectedValues = [expected.minimum, expected.mean, expected.rms, expected.maximum];
  for (let index = 0; index < SUMMARY_METRICS.length; index++) {
    const [label, units] = SUMMARY_METRICS[index];
    const rows = normalized.metrics.filter(metric => metric.label === label);
    const orderedRow = normalized.metrics[normalized.metrics.length - SUMMARY_METRICS.length + index];
    if (rows.length !== 1 || rows[0].units !== units || !relativeEqual(rows[0].value, expectedValues[index])
      || orderedRow?.label !== label || orderedRow.units !== units || !relativeEqual(orderedRow.value, expectedValues[index])) {
      throw new RangeError(`Pair-distance worker ${label.toLowerCase()} must match the validated request.`);
    }
  }
  if (normalized.metrics.length !== 10 + request.binEdgesAngstrom.length - 1) {
    throw new RangeError('Pair-distance worker metric count must match the bounded request bin count.');
  }

  const measurement = normalized.pairMeasurement;
  if (measurement.kind !== PAIR_MEASUREMENT_KIND || measurement.firstIndex !== expected.firstIndex
    || measurement.secondIndex !== expected.secondIndex || measurement.firstLabel !== expected.firstLabel
    || measurement.secondLabel !== expected.secondLabel || !relativeEqual(measurement.distanceAngstrom, expected.maximum)) {
    throw new RangeError('Pair-distance measurement must identify the first request-derived maximum pair.');
  }
  const provenance = normalized.provenance;
  if (provenance.maximumPairFirstIndex !== expected.firstIndex || provenance.maximumPairSecondIndex !== expected.secondIndex
    || provenance.maximumPairFirstLabel !== expected.firstLabel || provenance.maximumPairSecondLabel !== expected.secondLabel) {
    throw new RangeError('Pair-distance maximum-pair provenance must match the validated request.');
  }
  const expectedNetworkLabel = `First-party pair-distance histogram · ${request.name}`;
  if (network.label !== expectedNetworkLabel) throw new TypeError('Pair-distance network label must match the validated request name.');
  return normalized;
}

/** Host-owned preparation shared with the bounded browser worker pool. */
export function preparePairDistanceWorkerRequest(input) {
  const request = freezeTree(validateFirstPartyPairDistanceHistogramInput(input));
  const expected = deriveExpectedRequest(request);
  return { request, validateResult: result => assertPairResultMatchesRequest(result, request, expected) };
}

export function runFirstPartyPairDistanceHistogram(input, { signal } = {}) {
  let request;
  try {
    request = freezeTree(validateFirstPartyPairDistanceHistogramInput(input));
  } catch (error) { return Promise.reject(error); }
  const expected = deriveExpectedRequest(request);
  if (signal?.aborted) return Promise.reject(abortError('Pair-distance histogram run cancelled.'));
  if (typeof Worker !== 'function') return Promise.reject(new Error('Pair-distance histogram requires a module Worker.'));

  return new Promise((resolve, reject) => {
    let worker;
    let timer;
    let settled = false;
    let terminated = false;
    const terminateOnce = () => {
      if (terminated) return;
      terminated = true;
      worker?.terminate();
    };
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      terminateOnce();
      callback(value);
    };
    const abort = () => finish(reject, abortError('Pair-distance histogram run cancelled.'));
    try {
      worker = new Worker(new URL('./first-party-pair-distance-histogram-worker.mjs', import.meta.url), {
        type: 'module', name: 'first-party-pair-distance-histogram-v1',
      });
      timer = setTimeout(() => finish(reject,
        abortError('Pair-distance histogram run exceeded its 30 second limit.', 'TimeoutError')), TIMEOUT_MS);
      signal?.addEventListener('abort', abort, { once: true });
      worker.addEventListener('message', event => {
        const message = event.data;
        if (message?.type === 'result' && message.requestId === 1) {
          try { finish(resolve, assertPairResultMatchesRequest(message.result, request, expected)); }
          catch (error) { finish(reject, error); }
        } else if (message?.type === 'error' && message.requestId === 1) {
          const code = FAILURE_CODES.has(message.code) ? message.code : 'FIRST_PARTY_PAIR_DISTANCE_HISTOGRAM_CALCULATION_FAILED';
          finish(reject, new Error(`${code} (calculation): ${String(message.message || 'Pair-distance histogram worker failed.').slice(0, 240)}`));
        }
      });
      worker.addEventListener('error', event => finish(reject,
        new Error(`FIRST_PARTY_PAIR_DISTANCE_HISTOGRAM_CALCULATION_FAILED (worker-load): ${String(event.message || 'Worker failed to load.').slice(0, 240)}`)), { once: true });
      worker.addEventListener('messageerror', () => finish(reject,
        new Error('FIRST_PARTY_PAIR_DISTANCE_HISTOGRAM_CALCULATION_FAILED (worker-message): Result could not be decoded.')), { once: true });
      worker.postMessage({ type: 'run', requestId: 1, input: request });
    } catch (error) {
      finish(reject, error);
    }
  });
}
