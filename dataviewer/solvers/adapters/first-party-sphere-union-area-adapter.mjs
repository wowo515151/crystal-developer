import { validateSolverResult } from '../adapter-contract.mjs';
import { validateFirstPartySphereUnionAreaInput } from './first-party-sphere-union-area-contract.mjs';

const TIMEOUT_MS = 30_000;
const FAILURE_CODES = new Set([
  'FIRST_PARTY_SPHERE_UNION_AREA_INPUT_REJECTED',
  'FIRST_PARTY_SPHERE_UNION_AREA_CALCULATION_FAILED',
]);

function adaptCoreResult(result, samplesPerSphere) {
  if (!result || result.kind !== 'sphere-union-area-core-data' || !result.geometryData) {
    throw new TypeError('Sphere-union-area worker returned an unsupported result.');
  }
  const geometry = result.geometryData;
  return validateSolverResult({
    summary: result.summary,
    metrics: result.metrics,
    provenance: result.provenance,
    sphereGeometry: {
      kind: 'sampled-expanded-spheres',
      centersAngstrom: geometry.centersAngstrom,
      siteLabels: geometry.siteLabels,
      expandedRadiiAngstrom: geometry.expandedRadiiAngstrom,
      samplesPerSphere,
      exposedSampleCounts: geometry.exposedSampleCounts,
      estimatedAreasAngstrom2: geometry.estimatedAreasAngstrom2,
    },
  });
}

export function runFirstPartySphereUnionArea(input, { signal } = {}) {
  let request;
  try { request = validateFirstPartySphereUnionAreaInput(input); }
  catch (error) { return Promise.reject(error); }
  if (signal?.aborted) return Promise.reject(new DOMException('Sphere-union-area run cancelled.', 'AbortError'));
  if (typeof Worker !== 'function') return Promise.reject(new Error('Sphere-union-area requires a module Worker.'));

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
    const abort = () => finish(reject, new DOMException('Sphere-union-area run cancelled.', 'AbortError'));
    try {
      worker = new Worker(new URL('./first-party-sphere-union-area-worker.mjs', import.meta.url), {
        type: 'module', name: 'first-party-sphere-union-area-v1',
      });
      timer = setTimeout(() => finish(reject,
        new DOMException('Sphere-union-area run exceeded its 30 second limit.', 'TimeoutError')), TIMEOUT_MS);
      signal?.addEventListener('abort', abort, { once: true });
      worker.addEventListener('message', event => {
        const message = event.data;
        if (message?.type === 'result' && message.requestId === 1) {
          try { finish(resolve, adaptCoreResult(message.result, request.samplesPerSphere)); }
          catch (error) { finish(reject, error); }
        } else if (message?.type === 'error' && message.requestId === 1) {
          const code = FAILURE_CODES.has(message.code) ? message.code : 'FIRST_PARTY_SPHERE_UNION_AREA_CALCULATION_FAILED';
          finish(reject, new Error(`${code} (calculation): ${String(message.message || 'Sphere-union-area worker failed.').slice(0, 240)}`));
        }
      });
      worker.addEventListener('error', event => finish(reject,
        new Error(`FIRST_PARTY_SPHERE_UNION_AREA_CALCULATION_FAILED (worker-load): ${String(event.message || 'Worker failed to load.').slice(0, 240)}`)), { once: true });
      worker.addEventListener('messageerror', () => finish(reject,
        new Error('FIRST_PARTY_SPHERE_UNION_AREA_CALCULATION_FAILED (worker-message): Result could not be decoded.')), { once: true });
      const workerInput = {
        name: request.name,
        coordinatesAngstrom: request.coordinatesAngstrom,
        siteLabels: request.siteLabels,
        sphereRadiiAngstrom: request.sphereRadiiAngstrom,
        probeRadiusAngstrom: request.probeRadiusAngstrom,
        samplesPerSphere: request.samplesPerSphere,
      };
      worker.postMessage({ type: 'run', requestId: 1, input: workerInput });
    } catch (error) { finish(reject, error); }
  });
}
