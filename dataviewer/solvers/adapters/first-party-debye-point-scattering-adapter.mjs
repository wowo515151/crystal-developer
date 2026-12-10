import { validateSolverResult } from '../adapter-contract.mjs';
import { calculateFirstPartyDebyePointScattering } from './first-party-debye-point-scattering-core.mjs';
import { validateFirstPartyDebyePointScatteringInput } from './first-party-debye-point-scattering-contract.mjs';

const TIMEOUT_MS = 30_000;
const FAILURE_CODES = new Set([
  'FIRST_PARTY_DEBYE_POINT_SCATTERING_INPUT_OR_MODEL_REJECTED',
  'FIRST_PARTY_DEBYE_POINT_SCATTERING_CALCULATION_FAILED',
]);

function abortError(message, name = 'AbortError') {
  if (typeof DOMException === 'function') return new DOMException(message, name);
  const error = new Error(message);
  error.name = name;
  return error;
}

function freezeRequestSnapshot(request) {
  for (const point of request.coordinatesReduced) Object.freeze(point);
  Object.freeze(request.coordinatesReduced);
  Object.freeze(request.weightsReduced);
  Object.freeze(request.qValuesReduced);
  Object.freeze(request.siteLabels);
  return Object.freeze(request);
}

function exactPointScene(actual, expected) {
  if (!actual || actual.label !== expected.label || actual.coordinatesMeaning !== expected.coordinatesMeaning
    || actual.nodeValueMeaning !== expected.nodeValueMeaning || actual.edgeMeaning !== expected.edgeMeaning
    || actual.nodeValues !== null || expected.nodeValues !== null || actual.edges.length !== 0 || expected.edges.length !== 0
    || actual.nodeLabels.length !== expected.nodeLabels.length
    || actual.nodeCoordinatesAngstrom.length !== expected.nodeCoordinatesAngstrom.length) return false;
  for (let index = 0; index < expected.nodeLabels.length; index++) {
    if (actual.nodeLabels[index] !== expected.nodeLabels[index]) return false;
    for (let axis = 0; axis < 3; axis++) {
      if (actual.nodeCoordinatesAngstrom[index][axis] !== expected.nodeCoordinatesAngstrom[index][axis]) return false;
    }
  }
  return true;
}

function componentIdentityHolds(metrics, qCount) {
  const self = metrics[2 + qCount].value;
  for (let index = 0; index < qCount; index++) {
    const intensity = metrics[2 + index].value;
    const cross = metrics[3 + qCount + index].value;
    const allowance = 1e-12 + 1e-10 * (Math.abs(self) + Math.abs(cross));
    if (Math.abs(intensity - (self + cross)) > allowance) return false;
  }
  return true;
}

function validateFirstPartyDebyePointScatteringResult(untrustedResult, requestSnapshot, expectedResult = null) {
  const expected = expectedResult ?? validateSolverResult(calculateFirstPartyDebyePointScattering(requestSnapshot));
  const result = validateSolverResult(untrustedResult);
  const qCount = requestSnapshot.qValuesReduced.length;
  if (result.metrics.length !== 3 + 2 * qCount || result.metrics.length > 131
    || result.summary !== expected.summary || !componentIdentityHolds(result.metrics, qCount)) {
    throw new RangeError('Debye result must contain the request-bound 3+2Q decomposition.');
  }
  for (let index = 0; index < expected.metrics.length; index++) {
    const actual = result.metrics[index];
    const wanted = expected.metrics[index];
    if (actual.label !== wanted.label || actual.units !== wanted.units || actual.value !== wanted.value) {
      throw new RangeError(`Debye metric ${index + 1} does not match the submitted point weights and q grid.`);
    }
  }
  if (!exactPointScene(result.network, expected.network)) {
    throw new RangeError('Debye point scene does not match the submitted coordinates and labels.');
  }
  const expectedProvenance = expected.provenance;
  const actualProvenance = result.provenance;
  const expectedKeys = Object.keys(expectedProvenance).sort();
  const actualKeys = Object.keys(actualProvenance).sort();
  if (JSON.stringify(actualKeys) !== JSON.stringify(expectedKeys)
    || expectedKeys.some(key => actualProvenance[key] !== expectedProvenance[key])) {
    throw new TypeError('Debye provenance does not match the fixed reduced point-scattering method.');
  }
  return result;
}

export function firstPartyDebyeDecompositionRows(metrics) {
  if (!Array.isArray(metrics) || (metrics.length - 3) % 2 !== 0) {
    throw new TypeError('Debye metrics do not have the canonical 3+2Q shape.');
  }
  const qCount = (metrics.length - 3) / 2;
  if (!Number.isSafeInteger(qCount) || qCount < 1 || qCount > 64 || metrics.length > 131) {
    throw new RangeError('Debye table q count is outside the bounded 1–64 range.');
  }
  const intensityUnits = 'reduced amplitude squared';
  if (metrics[0]?.label !== 'Site count' || metrics[0]?.units !== 'sites'
    || metrics[1]?.label !== 'Total supplied reduced weight' || metrics[1]?.units !== 'reduced amplitude'
    || metrics[2 + qCount]?.label !== 'Self contribution' || metrics[2 + qCount]?.units !== intensityUnits) {
    throw new TypeError('Debye metrics have noncanonical base or self-contribution rows.');
  }
  const self = metrics[2 + qCount].value;
  if (!Number.isFinite(self)) throw new TypeError('Debye self contribution must be finite.');
  const rows = [];
  let previousQ = -1;
  for (let index = 0; index < qCount; index++) {
    const intensity = metrics[2 + index];
    const cross = metrics[3 + qCount + index];
    const prefix = 'Intensity at q=';
    if (typeof intensity?.label !== 'string' || !intensity.label.startsWith(prefix)
      || intensity.units !== intensityUnits || cross?.units !== intensityUnits) {
      throw new TypeError('Debye q table rows have invalid intensity or contribution labels and units.');
    }
    const qText = intensity.label.slice(prefix.length);
    const q = Number(qText);
    if (!Number.isFinite(q) || q < 0 || String(q) !== qText || q <= previousQ
      || cross.label !== `Pair interference at q=${qText}`
      || !Number.isFinite(intensity.value) || !Number.isFinite(cross.value)) {
      throw new TypeError('Debye q table rows are not in canonical input-grid order.');
    }
    previousQ = q;
    rows.push({ qText, self, pairInterference: cross.value, intensity: intensity.value });
  }
  return rows;
}

export function runFirstPartyDebyePointScattering(input, { signal } = {}) {
  let request;
  try { request = freezeRequestSnapshot(validateFirstPartyDebyePointScatteringInput(input)); }
  catch (error) { return Promise.reject(error); }
  if (signal?.aborted) return Promise.reject(abortError('Debye scattering run cancelled.'));
  if (typeof Worker !== 'function') return Promise.reject(new Error('Debye scattering calculation requires a module Worker.'));
  let expected;
  try { expected = validateSolverResult(calculateFirstPartyDebyePointScattering(request)); }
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
      worker?.terminate();
      callback(value);
    };
    const abort = () => finish(reject, abortError('Debye scattering run cancelled.'));
    try {
      worker = new Worker(new URL('./first-party-debye-point-scattering-worker.mjs', import.meta.url), {
        type: 'module',
        name: 'first-party-debye-point-scattering-v1',
      });
      timer = setTimeout(() => finish(reject,
        abortError('Debye scattering run exceeded its 30 second limit.', 'TimeoutError')), TIMEOUT_MS);
      signal?.addEventListener('abort', abort, { once: true });
      worker.addEventListener('message', event => {
        const message = event.data;
        if (message?.requestId !== 1) return;
        if (message.type === 'result') {
          try { finish(resolve, validateFirstPartyDebyePointScatteringResult(message.result, request, expected)); }
          catch (error) { finish(reject, error); }
        } else if (message.type === 'error') {
          const code = FAILURE_CODES.has(message.code)
            ? message.code : 'FIRST_PARTY_DEBYE_POINT_SCATTERING_CALCULATION_FAILED';
          finish(reject, new Error(`${code} (calculation): ${String(message.message || 'Debye worker failed.').slice(0, 240)}`));
        }
      });
      worker.addEventListener('error', event => finish(reject,
        new Error(`FIRST_PARTY_DEBYE_POINT_SCATTERING_CALCULATION_FAILED (worker-load): ${String(event.message || 'Worker failed to load.').slice(0, 240)}`)), { once: true });
      worker.addEventListener('messageerror', () => finish(reject,
        new Error('FIRST_PARTY_DEBYE_POINT_SCATTERING_CALCULATION_FAILED (worker-message): Result could not be decoded.')), { once: true });
      worker.postMessage({ type: 'run', requestId: 1, input: request });
    } catch (error) {
      finish(reject, error);
    }
  });
}
