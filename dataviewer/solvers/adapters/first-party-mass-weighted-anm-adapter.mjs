import { validateSolverResult } from '../adapter-contract.mjs';
import { validateFirstPartyMassWeightedANMInput, buildFirstPartyMassWeightedANMModel,
  massWeightedANMOutputContract as OUTPUT } from './first-party-mass-weighted-anm-contract.mjs';

const TIMEOUT_MS = 30_000;
const FAILURE_CODES = new Set(['FIRST_PARTY_MASS_WEIGHTED_ANM_INPUT_OR_MODEL_REJECTED', 'FIRST_PARTY_MASS_WEIGHTED_ANM_CALCULATION_FAILED']);

function requireDataRecord(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new TypeError(`${label} must be an ordinary data object.`);
  }
  const own = Reflect.ownKeys(value);
  if (own.length !== keys.length || own.some(key => typeof key !== 'string' || !keys.includes(key))) {
    throw new TypeError(`${label} has an invalid field set.`);
  }
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) {
      throw new TypeError(`${label} fields must be own enumerable data properties.`);
    }
  }
}

function requireDenseDataArray(value, expectedLength, label) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) throw new TypeError(`${label} must be an ordinary array.`);
  const descriptor = Object.getOwnPropertyDescriptor(value, 'length');
  if (!descriptor || descriptor.value !== expectedLength || Reflect.ownKeys(value).length !== expectedLength + 1) {
    throw new TypeError(`${label} has an invalid length or extra properties.`);
  }
  for (let index = 0; index < expectedLength; index += 1) {
    const item = Object.getOwnPropertyDescriptor(value, String(index));
    if (!item || !Object.hasOwn(item, 'value') || !item.enumerable) throw new TypeError(`${label} must contain dense own data entries.`);
  }
}

export function validateFirstPartyMassWeightedANMReply(raw, request) {
  // A worker message is structured-cloned, but explicit descriptor checks also
  // keep malformed injected test replies from invoking accessor side effects.
  const model = buildFirstPartyMassWeightedANMModel(request);
  const { input, siteCount, edges, infinityNorm } = model;
  const metricCount = 5 + 2 * input.modeCount;
  requireDataRecord(raw, ['schema', 'summary', 'metrics', 'structure', 'network', 'provenance'], 'Mass-weighted ANM reply');
  if (raw.schema !== 1 || raw.structure !== null) throw new TypeError('Mass-weighted ANM reply must use schema1 and null structure.');
  requireDenseDataArray(raw.metrics, metricCount, 'Mass-weighted ANM metrics');
  for (const metric of raw.metrics) requireDataRecord(metric, ['label', 'value', 'units'], 'Mass-weighted ANM metric');
  requireDataRecord(raw.network, ['label', 'nodeCoordinatesAngstrom', 'nodeLabels', 'edges', 'nodeValues',
    'nodeValueMeaning', 'coordinatesMeaning', 'edgeMeaning'], 'Mass-weighted ANM network');
  if (raw.network.nodeValues !== null) throw new TypeError('Mass-weighted ANM reply must not contain covariance node values.');
  requireDenseDataArray(raw.network.nodeCoordinatesAngstrom, siteCount, 'Supplied display coordinates');
  for (const point of raw.network.nodeCoordinatesAngstrom) requireDenseDataArray(point, 3, 'Supplied display coordinate triple');
  requireDenseDataArray(raw.network.nodeLabels, siteCount, 'Supplied display labels');
  requireDenseDataArray(raw.network.edges, edges.length, 'Supplied contact edges');
  for (const edge of raw.network.edges) requireDenseDataArray(edge, 2, 'Supplied contact edge');
  if (!raw.provenance || typeof raw.provenance !== 'object' || Array.isArray(raw.provenance)
    || Object.getPrototypeOf(raw.provenance) !== Object.prototype) throw new TypeError('Mass-weighted ANM provenance must be an ordinary data object.');
  for (const key of Reflect.ownKeys(raw.provenance)) {
    const descriptor = Object.getOwnPropertyDescriptor(raw.provenance, key);
    if (typeof key !== 'string' || !descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) {
      throw new TypeError('Mass-weighted ANM provenance must contain own enumerable data fields.');
    }
  }
  const result = validateSolverResult(raw);
  const countDefinitions = [
    ['Site count', siteCount, 'supplied sites'], ['Contact count', edges.length, 'undirected spatial contacts'],
    ['Rigid zero mode count', 6, 'three translations and three rotations'], ['Selected positive mode count', input.modeCount, 'modes'],
  ];
  for (let index = 0; index < 4; index += 1) {
    const metric = result.metrics[index], [label, value, units] = countDefinitions[index];
    if (metric.label !== label || metric.units !== units || metric.value !== value) throw new TypeError('Mass-weighted ANM count labels, units, order or values are invalid.');
  }
  let previous = -Infinity;
  for (let index = 0; index < input.modeCount; index += 1) {
    const eigenvalue = result.metrics[4 + index];
    const factor = result.metrics[4 + input.modeCount + index];
    if (eigenvalue.label !== OUTPUT.eigenvaluePrefix + (index + 1) || eigenvalue.units !== OUTPUT.eigenvalueUnits
      || eigenvalue.value <= 0 || eigenvalue.value < previous) throw new TypeError('Mass-weighted ANM positive eigenvalues must be ordered and correctly labeled.');
    if (factor.label !== OUTPUT.angularFrequencyPrefix + (index + 1) || factor.units !== OUTPUT.angularFrequencyUnits || factor.value <= 0) {
      throw new TypeError('Mass-weighted ANM angular-frequency factors have invalid labels, units or values.');
    }
    const expectedFactor = Math.sqrt(eigenvalue.value);
    if (Math.abs(factor.value - expectedFactor) > 64 * Number.EPSILON * Math.max(1, Math.abs(factor.value), expectedFactor)) {
      throw new TypeError('Mass-weighted ANM angular-frequency factor is inconsistent with its returned eigenvalue.');
    }
    previous = eigenvalue.value;
  }
  const residual = result.metrics[metricCount - 1];
  if (residual.label !== OUTPUT.residualLabel || residual.units !== OUTPUT.residualUnits || residual.value < 0
    || residual.value > 1e-9 * Math.max(1, input.springScale * infinityNorm)) throw new TypeError('Mass-weighted ANM residual diagnostic is invalid.');
  const network = result.network;
  if (!network || network.nodeValues !== null || network.label !== `Mass-weighted ANM supplied contact network - ${input.name}`
    || network.coordinatesMeaning !== OUTPUT.coordinatesMeaning || network.edgeMeaning !== OUTPUT.edgeMeaning
    || network.nodeValueMeaning !== OUTPUT.nodeValueMeaning) throw new TypeError('Mass-weighted ANM display must describe the supplied contact network without covariance.');
  for (let site = 0; site < siteCount; site += 1) {
    if (network.nodeLabels[site] !== `S${site + 1}` || network.nodeCoordinatesAngstrom[site].some((value, axis) => value !== input.coordinatesAngstrom[site][axis])) {
      throw new TypeError('Mass-weighted ANM display must preserve caller-supplied coordinates and ordered site labels.');
    }
  }
  if (network.edges.some((edge, index) => edge[0] !== edges[index][0] || edge[1] !== edges[index][1])) {
    throw new TypeError('Mass-weighted ANM display must preserve ordered distance-defined contacts.');
  }
  const provenance = result.provenance;
  if (provenance.engine !== OUTPUT.engine || provenance.method !== OUTPUT.method || provenance.massMeaning !== OUTPUT.massMeaning
    || provenance.angularFrequencyDefinition !== OUTPUT.angularFrequencyDefinition || provenance.relativeMasses !== input.relativeMasses.join(', ')
    || provenance.springScale !== input.springScale || provenance.cutoffAngstrom !== input.cutoffAngstrom
    || provenance.selectedPositiveModeCount !== input.modeCount) throw new TypeError('Mass-weighted ANM provenance is inconsistent with the request.');
  // These checks validate returned value semantics and display geometry only.
  // They do not calculate, replace or analytically predict any eigenvalue.
  return result;
}

export function createFirstPartyMassWeightedANMAdapterForTest({ WorkerClass = globalThis.Worker,
  setTimer = globalThis.setTimeout, clearTimer = globalThis.clearTimeout, runLimitMs = TIMEOUT_MS } = {}) {
  if (typeof setTimer !== 'function' || typeof clearTimer !== 'function'
    || !Number.isFinite(runLimitMs) || runLimitMs <= 0 || runLimitMs > TIMEOUT_MS) throw new TypeError('Mass-weighted ANM adapter timer configuration is invalid.');
  return Object.freeze({ run(input, { signal } = {}) {
    let request;
    try { request = validateFirstPartyMassWeightedANMInput(input); }
    catch (error) { return Promise.reject(error); }
    if (signal?.aborted) return Promise.reject(new DOMException('Mass-weighted ANM run cancelled.', 'AbortError'));
    if (typeof WorkerClass !== 'function') return Promise.reject(new Error('Mass-weighted ANM requires a module Worker.'));
    return new Promise((resolve, reject) => {
      let worker, timer, settled = false;
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimer(timer);
        signal?.removeEventListener('abort', abort);
        try { worker?.terminate(); } catch {}
        callback(value);
      };
      const abort = () => finish(reject, new DOMException('Mass-weighted ANM run cancelled.', 'AbortError'));
      try {
        worker = new WorkerClass(new URL('./first-party-mass-weighted-anm-worker.mjs', import.meta.url), {
          type: 'module', name: 'first-party-mass-weighted-anm-jacobi-v1',
        });
        worker.addEventListener('message', event => {
          const message = event.data;
          if (message?.requestId !== 1) return;
          if (message.type === 'result') {
            try { finish(resolve, validateFirstPartyMassWeightedANMReply(message.result, request)); }
            catch (error) { finish(reject, error); }
          } else if (message.type === 'error') {
            const code = FAILURE_CODES.has(message.code) ? message.code : 'FIRST_PARTY_MASS_WEIGHTED_ANM_CALCULATION_FAILED';
            finish(reject, new Error(`${code} (calculation): ${String(message.message || 'Mass-weighted ANM worker failed.').slice(0, 240)}`));
          }
        });
        worker.addEventListener('error', event => finish(reject, new Error(`FIRST_PARTY_MASS_WEIGHTED_ANM_CALCULATION_FAILED (worker-load): ${String(event.message || 'Mass-weighted ANM worker failed to load.').slice(0, 240)}`)), { once: true });
        worker.addEventListener('messageerror', () => finish(reject, new Error('FIRST_PARTY_MASS_WEIGHTED_ANM_CALCULATION_FAILED (worker-message): Result could not be decoded.')), { once: true });
        signal?.addEventListener('abort', abort, { once: true });
        timer = setTimer(() => finish(reject, new DOMException('Mass-weighted ANM exceeded its 30 second limit.', 'TimeoutError')), runLimitMs);
        if (settled) { clearTimer(timer); return; }
        if (signal?.aborted) abort();
        else worker.postMessage({ type: 'run', requestId: 1, input: request });
      } catch (error) { finish(reject, error); }
    });
  } });
}

export function runFirstPartyMassWeightedANM(input, options) {
  return createFirstPartyMassWeightedANMAdapterForTest().run(input, options);
}
