import { validateSolverResult } from '../adapter-contract.mjs';
import { validateHuckelPiInput } from './huckel-pi-contract.mjs';

const TIMEOUT_MS = 30_000;
const FAILURE_CODES = new Set(['HUCKEL_INPUT_OR_MODEL_REJECTED', 'HUCKEL_CALCULATION_FAILED']);
const FAILURE_PHASES = new Set(['calculation']);

export function runHuckelPi(input, { signal } = {}) {
  let request;
  try { request = validateHuckelPiInput(input); }
  catch (error) { return Promise.reject(error); }
  if (signal?.aborted) return Promise.reject(new DOMException('Hückel run cancelled.', 'AbortError'));
  if (typeof Worker !== 'function') return Promise.reject(new Error('Hückel calculation requires a module Worker.'));
  return new Promise((resolve, reject) => {
    let worker;
    let settled = false;
    let timer;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      worker?.terminate();
      callback(value);
    };
    const abort = () => finish(reject, new DOMException('Hückel run cancelled.', 'AbortError'));
    try {
      worker = new Worker(new URL('./huckel-pi-worker.mjs', import.meta.url), {
        type: 'module', name: 'first-party-huckel-pi-jacobi-v1',
      });
      timer = setTimeout(() => finish(reject, new DOMException('Hückel calculation exceeded its 30 second limit.', 'TimeoutError')), TIMEOUT_MS);
      signal?.addEventListener('abort', abort, { once: true });
      worker.addEventListener('message', event => {
        const message = event.data;
        if (message?.type === 'result' && message.requestId === 1) {
          try { finish(resolve, validateSolverResult(message.result)); }
          catch (error) { finish(reject, error); }
        } else if (message?.type === 'error' && message.requestId === 1) {
          const code = FAILURE_CODES.has(message.code) ? message.code : 'HUCKEL_CALCULATION_FAILED';
          const phase = FAILURE_PHASES.has(message.phase) ? message.phase : 'calculation';
          finish(reject, new Error(`${code} (${phase}): ${String(message.message || 'Hückel worker failed.').slice(0, 240)}`));
        }
      });
      worker.addEventListener('error', event => finish(reject,
        new Error(`HUCKEL_CALCULATION_FAILED (worker-load): ${String(event.message || 'Hückel worker failed to load.').slice(0, 240)}`)), { once: true });
      worker.addEventListener('messageerror', () => finish(reject, new Error('HUCKEL_CALCULATION_FAILED (worker-message): Result could not be decoded.')), { once: true });
      worker.postMessage({ type: 'run', requestId: 1, input: request });
    } catch (error) {
      finish(reject, error);
    }
  });
}
