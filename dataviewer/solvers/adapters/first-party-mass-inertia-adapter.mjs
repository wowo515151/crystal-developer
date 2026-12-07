import { validateSolverResult } from '../adapter-contract.mjs';
import { validateFirstPartyMassInertiaInput } from './first-party-mass-inertia-contract.mjs';

const TIMEOUT_MS = 30_000;
const FAILURE_CODES = new Set([
  'FIRST_PARTY_MASS_INERTIA_INPUT_OR_MODEL_REJECTED',
  'FIRST_PARTY_MASS_INERTIA_CALCULATION_FAILED',
]);

export function runFirstPartyMassInertia(input, { signal } = {}) {
  let request;
  try { request = validateFirstPartyMassInertiaInput(input); }
  catch (error) { return Promise.reject(error); }
  if (signal?.aborted) return Promise.reject(new DOMException('Mass-inertia run cancelled.', 'AbortError'));
  if (typeof Worker !== 'function') return Promise.reject(new Error('Mass inertia requires a module Worker.'));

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
    const abort = () => finish(reject, new DOMException('Mass-inertia run cancelled.', 'AbortError'));
    try {
      worker = new Worker(new URL('./first-party-mass-inertia-worker.mjs', import.meta.url), {
        type: 'module', name: 'first-party-mass-inertia-v1',
      });
      timer = setTimeout(() => finish(reject,
        new DOMException('Mass-inertia run exceeded its 30 second limit.', 'TimeoutError')), TIMEOUT_MS);
      signal?.addEventListener('abort', abort, { once: true });
      worker.addEventListener('message', event => {
        const message = event.data;
        if (message?.type === 'result' && message.requestId === 1) {
          try { finish(resolve, validateSolverResult(message.result)); }
          catch (error) { finish(reject, error); }
        } else if (message?.type === 'error' && message.requestId === 1) {
          const code = FAILURE_CODES.has(message.code) ? message.code : 'FIRST_PARTY_MASS_INERTIA_CALCULATION_FAILED';
          finish(reject, new Error(`${code} (calculation): ${String(message.message || 'Mass-inertia worker failed.').slice(0, 240)}`));
        }
      });
      worker.addEventListener('error', event => finish(reject,
        new Error(`FIRST_PARTY_MASS_INERTIA_CALCULATION_FAILED (worker-load): ${String(event.message || 'Worker failed to load.').slice(0, 240)}`)), { once: true });
      worker.addEventListener('messageerror', () => finish(reject,
        new Error('FIRST_PARTY_MASS_INERTIA_CALCULATION_FAILED (worker-message): Result could not be decoded.')), { once: true });
      worker.postMessage({ type: 'run', requestId: 1, input: request });
    } catch (error) {
      finish(reject, error);
    }
  });
}
