import { validateSolverResult } from '../adapter-contract.mjs';
import { validateFirstPartyPointChargeCoulombInput } from './first-party-point-charge-coulomb-contract.mjs';

const TIMEOUT_MS = 30_000;
const FAILURE_CODES = new Set([
  'FIRST_PARTY_POINT_CHARGE_COULOMB_INPUT_OR_MODEL_REJECTED',
  'FIRST_PARTY_POINT_CHARGE_COULOMB_CALCULATION_FAILED',
]);

function abortError(message, name = 'AbortError') {
  if (typeof DOMException === 'function') return new DOMException(message, name);
  const error = new Error(message);
  error.name = name;
  return error;
}

export function runFirstPartyPointChargeCoulomb(input, { signal } = {}) {
  let request;
  try { request = validateFirstPartyPointChargeCoulombInput(input); }
  catch (error) { return Promise.reject(error); }
  if (signal?.aborted) return Promise.reject(abortError('Point-charge run cancelled.'));
  if (typeof Worker !== 'function') return Promise.reject(new Error('Point-charge calculation requires a module Worker.'));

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
    const abort = () => finish(reject, abortError('Point-charge run cancelled.'));
    try {
      worker = new Worker(new URL('./first-party-point-charge-coulomb-worker.mjs', import.meta.url), {
        type: 'module', name: 'first-party-point-charge-coulomb-v1',
      });
      timer = setTimeout(() => finish(reject,
        abortError('Point-charge run exceeded its 30 second limit.', 'TimeoutError')), TIMEOUT_MS);
      signal?.addEventListener('abort', abort, { once: true });
      worker.addEventListener('message', event => {
        const message = event.data;
        if (message?.requestId !== 1) return;
        if (message.type === 'result') {
          try { finish(resolve, validateSolverResult(message.result)); }
          catch (error) { finish(reject, error); }
        } else if (message.type === 'error') {
          const code = FAILURE_CODES.has(message.code)
            ? message.code : 'FIRST_PARTY_POINT_CHARGE_COULOMB_CALCULATION_FAILED';
          finish(reject, new Error(`${code} (calculation): ${String(message.message || 'Point-charge worker failed.').slice(0, 240)}`));
        }
      });
      worker.addEventListener('error', event => finish(reject,
        new Error(`FIRST_PARTY_POINT_CHARGE_COULOMB_CALCULATION_FAILED (worker-load): ${String(event.message || 'Worker failed to load.').slice(0, 240)}`)), { once: true });
      worker.addEventListener('messageerror', () => finish(reject,
        new Error('FIRST_PARTY_POINT_CHARGE_COULOMB_CALCULATION_FAILED (worker-message): Result could not be decoded.')), { once: true });
      worker.postMessage({ type: 'run', requestId: 1, input: request });
    } catch (error) {
      finish(reject, error);
    }
  });
}