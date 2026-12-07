import { validateSolverResult } from '../adapter-contract.mjs';
import { validateFirstPartySignedTorsionGeometryInput } from './first-party-signed-torsion-geometry-contract.mjs';

const TIMEOUT_MS = 30_000;
const FAILURE_CODES = new Set([
  'FIRST_PARTY_SIGNED_TORSION_GEOMETRY_INPUT_OR_MODEL_REJECTED',
  'FIRST_PARTY_SIGNED_TORSION_GEOMETRY_CALCULATION_FAILED',
]);
function abortError(message, name = 'AbortError') {
  if (typeof DOMException === 'function') return new DOMException(message, name);
  const error = new Error(message); error.name = name; return error;
}

export function runFirstPartySignedTorsionGeometry(input, { signal, WorkerClass = globalThis.Worker, setTimer = globalThis.setTimeout, clearTimer = globalThis.clearTimeout } = {}) {
  let request;
  try { request = validateFirstPartySignedTorsionGeometryInput(input); }
  catch (error) { return Promise.reject(error); }
  if (signal?.aborted) return Promise.reject(abortError('Torsion geometry run cancelled.'));
  if (typeof WorkerClass !== 'function') return Promise.reject(new Error('Torsion geometry requires a module Worker.'));
  return new Promise((resolve, reject) => {
    let worker;
    let timer;
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimer(timer);
      signal?.removeEventListener('abort', abort);
      try { worker?.terminate(); } catch { /* Cleanup is best-effort after settlement. */ }
      callback(value);
    };
    const abort = () => finish(reject, abortError('Torsion geometry run cancelled.'));
    try {
      worker = new WorkerClass(new URL('./first-party-signed-torsion-geometry-worker.mjs', import.meta.url), {
        type: 'module', name: 'first-party-signed-torsion-geometry-v1',
      });
      timer = setTimer(() => finish(reject, abortError('Torsion geometry exceeded its 30 second limit.', 'TimeoutError')), TIMEOUT_MS);
      signal?.addEventListener('abort', abort, { once: true });
      worker.addEventListener('message', event => {
        const message = event.data;
        if (message?.requestId !== 1) return;
        if (message.type === 'result') {
          try { finish(resolve, validateSolverResult(message.result)); }
          catch (error) { finish(reject, error); }
        } else if (message.type === 'error') {
          const code = FAILURE_CODES.has(message.code) ? message.code : 'FIRST_PARTY_SIGNED_TORSION_GEOMETRY_CALCULATION_FAILED';
          finish(reject, new Error(`${code} (calculation): ${String(message.message || 'Torsion worker failed.').slice(0, 240)}`));
        }
      });
      worker.addEventListener('error', event => finish(reject,
        new Error(`FIRST_PARTY_SIGNED_TORSION_GEOMETRY_CALCULATION_FAILED (worker-load): ${String(event.message || 'Worker failed to load.').slice(0, 240)}`)), { once: true });
      worker.addEventListener('messageerror', () => finish(reject,
        new Error('FIRST_PARTY_SIGNED_TORSION_GEOMETRY_CALCULATION_FAILED (worker-message): Result could not be decoded.')), { once: true });
      worker.postMessage({ type: 'run', requestId: 1, input: request });
    } catch (error) {
      finish(reject, error);
    }
  });
}
