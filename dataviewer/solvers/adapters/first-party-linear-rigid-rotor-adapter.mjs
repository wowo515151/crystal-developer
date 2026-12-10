import { validateSolverResult } from '../adapter-contract.mjs';
import { validateFirstPartyLinearRigidRotorInput } from './first-party-linear-rigid-rotor-contract.mjs';
import { calculateFirstPartyMassProperties } from './first-party-mass-properties.mjs';
import { symmetricEigenDecomposition } from './first-party-symmetric-eigen.mjs';

const TIMEOUT_MS = 30_000;
const REQUEST_BINDING_RELATIVE_TOLERANCE = 1e-12;
const FAILURE_CODES = new Set([
  'FIRST_PARTY_LINEAR_RIGID_ROTOR_INPUT_OR_MODEL_REJECTED',
  'FIRST_PARTY_LINEAR_RIGID_ROTOR_CALCULATION_FAILED',
]);

function abortError(message, name = 'AbortError') {
  if (typeof DOMException === 'function') return new DOMException(message, name);
  const error = new Error(message); error.name = name; return error;
}

function requestRelativeEqual(actual, expected) {
  if (actual === 0 || expected === 0) return actual === expected;
  if (actual === expected) return true;
  const scale = Math.max(Math.abs(actual), Math.abs(expected));
  return scale > 0 && Math.abs(actual - expected) <= REQUEST_BINDING_RELATIVE_TOLERANCE * scale;
}

function assertDataOnlyTree(value, state = { count: 0 }, depth = 0) {
  state.count++;
  if (state.count > 2048 || depth > 8) throw new TypeError('Linear rigid-rotor worker result exceeds its canonical data shape.');
  if (value === null || typeof value === 'string' || typeof value === 'boolean'
    || (typeof value === 'number' && Number.isFinite(value))) return;
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype) throw new TypeError('Linear rigid-rotor worker result arrays must be ordinary arrays.');
    const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
    const length = lengthDescriptor && Object.hasOwn(lengthDescriptor, 'value') ? lengthDescriptor.value : -1;
    if (!Number.isSafeInteger(length) || length > 64) throw new TypeError('Linear rigid-rotor worker result array length is outside the route bound.');
    const keys = Reflect.ownKeys(value);
    if (keys.length !== length + 1 || keys.some(key => key !== 'length'
      && (typeof key !== 'string' || !/^(0|[1-9][0-9]*)$/u.test(key) || Number(key) >= length))) {
      throw new TypeError('Linear rigid-rotor worker result arrays must be dense without extra fields.');
    }
    for (let index = 0; index < length; index++) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
        throw new TypeError('Linear rigid-rotor worker result arrays must contain data values.');
      }
      assertDataOnlyTree(descriptor.value, state, depth + 1);
    }
    return;
  }
  if (!value || typeof value !== 'object'
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError('Linear rigid-rotor worker result must contain plain data records.');
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length > 64) throw new TypeError('Linear rigid-rotor worker result record is outside its canonical field bound.');
  for (const key of keys) {
    if (typeof key !== 'string') throw new TypeError('Linear rigid-rotor worker result cannot contain symbolic fields.');
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
      throw new TypeError('Linear rigid-rotor worker result must contain only enumerable data fields.');
    }
    assertDataOnlyTree(descriptor.value, state, depth + 1);
  }
}

function validateRotorResult(result, request) {
  assertDataOnlyTree(result);
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new TypeError('Linear rigid-rotor worker must return a canonical result record.');
  }
  const keys = Reflect.ownKeys(result);
  const required = ['summary', 'metrics', 'network', 'rotor', 'provenance'];
  if (keys.length !== required.length || keys.some(key => typeof key !== 'string' || !required.includes(key))) {
    throw new TypeError('Linear rigid-rotor worker result must include the canonical rotor and point network.');
  }
  const rotorDescriptor = Object.getOwnPropertyDescriptor(result, 'rotor');
  if (!rotorDescriptor || !Object.hasOwn(rotorDescriptor, 'value') || !rotorDescriptor.value
    || typeof rotorDescriptor.value !== 'object' || Array.isArray(rotorDescriptor.value)) {
    throw new TypeError('Linear rigid-rotor worker result must include a non-null rotor table.');
  }
  const returnedMaximumJ = Object.getOwnPropertyDescriptor(rotorDescriptor.value, 'maximumJ')?.value;
  if (returnedMaximumJ !== request.maximumJ) {
    throw new RangeError('Linear rigid-rotor worker maximumJ must match the validated request.');
  }
  const normalized = validateSolverResult(result);
  if (!normalized.rotor || normalized.rotor.maximumJ !== request.maximumJ || !normalized.network) {
    throw new TypeError('Linear rigid-rotor worker result must include the request-bound rotor and point network.');
  }
  const expected = calculateFirstPartyMassProperties(request);
  if (!(expected.totalMass > 0) || !Number.isFinite(expected.totalMass)
    || !(expected.infinityNorm > 0) || !Number.isFinite(expected.infinityNorm)) {
    throw new RangeError('Validated request has no finite positive rotor mass or inertia tensor.');
  }
  const normalizedTensor = expected.tensor.flat().map(value => value / expected.infinityNorm);
  if (!normalizedTensor.every(Number.isFinite)) throw new RangeError('Request-normalized inertia tensor is non-finite.');
  const expectedEigen = symmetricEigenDecomposition(normalizedTensor, 3);
  const expectedMoments = expectedEigen.eigenvalues;
  const expectedPerpendicularMean = (expectedMoments[1] + expectedMoments[2]) / 2;
  const expectedPerpendicularMoment = expected.infinityNorm * expectedPerpendicularMean;
  if (!expectedMoments.every(Number.isFinite) || !(expectedPerpendicularMean > 0)
    || !Number.isFinite(expectedPerpendicularMoment) || expectedPerpendicularMoment <= 0
    || !Number.isFinite(expectedEigen.maxResidual)) {
    throw new RangeError('Request-derived rotor tensor values are non-finite or unrepresentable.');
  }
  const suppliedMassMetric = normalized.metrics.find(metric => metric.label === 'Total supplied mass');
  if (!suppliedMassMetric || !requestRelativeEqual(suppliedMassMetric.value, expected.totalMass)) {
    throw new RangeError('Linear rigid-rotor worker total supplied mass must match the validated request.');
  }
  if (!requestRelativeEqual(normalized.rotor.perpendicularMomentDaltonAngstrom2, expectedPerpendicularMoment)
    || normalized.rotor.normalizedPrincipalMoments.length !== expectedMoments.length
    || normalized.rotor.normalizedPrincipalMoments.some((moment, index) => !requestRelativeEqual(moment, expectedMoments[index]))
    || !requestRelativeEqual(normalized.rotor.normalizedEigenResidual, expectedEigen.maxResidual)) {
    throw new RangeError('Linear rigid-rotor worker inertia and eigensystem must match the validated request.');
  }
  const maxMass = Math.max(...request.massesDalton);
  const expectedRelativeMasses = request.massesDalton.map(mass => mass / maxMass);
  const network = normalized.network;
  if (network.edges.length !== 0 || network.nodeLabels.length !== request.siteLabels.length
    || network.nodeCoordinatesAngstrom.length !== request.siteLabels.length
    || network.nodeValues?.length !== request.siteLabels.length) {
    throw new TypeError('Linear rigid-rotor worker point network must match the supplied point count and contain no edges.');
  }
  for (let site = 0; site < request.siteLabels.length; site++) {
    if (network.nodeLabels[site] !== request.siteLabels[site]
      || network.nodeValues[site] !== expectedRelativeMasses[site]
      || network.nodeCoordinatesAngstrom[site].some((coordinate, axis) => !Object.is(coordinate, expected.centeredCoordinates[site][axis]))) {
      throw new TypeError('Linear rigid-rotor worker point network must preserve supplied labels, COM-centered coordinates, and relative masses.');
    }
  }
  return normalized;
}

export function runFirstPartyLinearRigidRotor(input, { signal } = {}) {
  let request;
  try { request = validateFirstPartyLinearRigidRotorInput(input); }
  catch (error) { return Promise.reject(error); }
  if (signal?.aborted) return Promise.reject(abortError('Linear rigid-rotor run cancelled.'));
  if (typeof Worker !== 'function') return Promise.reject(new Error('Linear rigid-rotor calculation requires a same-origin module Worker.'));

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
    const abort = () => finish(reject, abortError('Linear rigid-rotor run cancelled.'));
    try {
      worker = new Worker(new URL('./first-party-linear-rigid-rotor-worker.mjs', import.meta.url), {
        type: 'module', name: 'first-party-linear-rigid-rotor-v1',
      });
      timer = setTimeout(() => finish(reject,
        abortError('Linear rigid-rotor run exceeded its 30 second limit.', 'TimeoutError')), TIMEOUT_MS);
      signal?.addEventListener('abort', abort, { once: true });
      worker.addEventListener('message', event => {
        const message = event.data;
        if (message?.requestId !== 1) return;
        if (message.type === 'result') {
          try { finish(resolve, validateRotorResult(message.result, request)); }
          catch (error) { finish(reject, error); }
        } else if (message.type === 'error') {
          const code = FAILURE_CODES.has(message.code)
            ? message.code : 'FIRST_PARTY_LINEAR_RIGID_ROTOR_CALCULATION_FAILED';
          finish(reject, new Error(`${code} (calculation): ${String(message.message || 'Linear rigid-rotor worker failed.').slice(0, 240)}`));
        }
      });
      worker.addEventListener('error', event => finish(reject,
        new Error(`FIRST_PARTY_LINEAR_RIGID_ROTOR_CALCULATION_FAILED (worker-load): ${String(event.message || 'Worker failed to load.').slice(0, 240)}`)), { once: true });
      worker.addEventListener('messageerror', () => finish(reject,
        new Error('FIRST_PARTY_LINEAR_RIGID_ROTOR_CALCULATION_FAILED (worker-message): Result could not be decoded.')), { once: true });
      worker.postMessage({ type: 'run', requestId: 1, input: request });
    } catch (error) {
      finish(reject, error);
    }
  });
}
