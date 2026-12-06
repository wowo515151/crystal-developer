import { validateSolverResult } from '../adapter-contract.mjs';
import { validateFirstPartyANMInput } from './first-party-anm-contract.mjs';

const TIMEOUT_MS = 30_000;
const FAILURE_CODES = new Set(['FIRST_PARTY_ANM_INPUT_OR_MODEL_REJECTED', 'FIRST_PARTY_ANM_CALCULATION_FAILED']);

export function runFirstPartyANM(input, { signal } = {}) {
  let request;
  try { request = validateFirstPartyANMInput(input); }
  catch (error) { return Promise.reject(error); }
  if (signal?.aborted) return Promise.reject(new DOMException('First-party ANM run cancelled.', 'AbortError'));
  if (typeof Worker !== 'function') return Promise.reject(new Error('First-party ANM requires a module Worker.'));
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
    const abort = () => finish(reject, new DOMException('First-party ANM run cancelled.', 'AbortError'));
    try {
      worker = new Worker(new URL('./first-party-anm-worker.mjs', import.meta.url), {
        type: 'module', name: 'first-party-anm-jacobi-v1',
      });
      timer = setTimeout(() => finish(reject, new DOMException('First-party ANM exceeded its 30 second limit.', 'TimeoutError')), TIMEOUT_MS);
      signal?.addEventListener('abort', abort, { once: true });
      worker.addEventListener('message', event => {
        const message = event.data;
        if (message?.type === 'result' && message.requestId === 1) {
          try { finish(resolve, validateSolverResult(message.result)); }
          catch (error) { finish(reject, error); }
        } else if (message?.type === 'error' && message.requestId === 1) {
          const code = FAILURE_CODES.has(message.code) ? message.code : 'FIRST_PARTY_ANM_CALCULATION_FAILED';
          finish(reject, new Error(`${code} (calculation): ${String(message.message || 'First-party ANM worker failed.').slice(0, 240)}`));
        }
      });
      worker.addEventListener('error', event => finish(reject,
        new Error(`FIRST_PARTY_ANM_CALCULATION_FAILED (worker-load): ${String(event.message || 'ANM worker failed to load.').slice(0, 240)}`)), { once: true });
      worker.addEventListener('messageerror', () => finish(reject,
        new Error('FIRST_PARTY_ANM_CALCULATION_FAILED (worker-message): Result could not be decoded.')), { once: true });
      worker.postMessage({ type: 'run', requestId: 1, input: request });
    } catch (error) {
      finish(reject, error);
    }
  });
}
