import { validateSolverResult } from '../adapter-contract.mjs';
import { validateFirstPartyMorseBondGraphInput } from './first-party-morse-bond-graph-contract.mjs';

const TIMEOUT_MS = 30_000;
const FAILURE_CODE = 'FIRST_PARTY_MORSE_BOND_GRAPH_CALCULATION_FAILED';
const FAILURE_CODES = new Set([
  'FIRST_PARTY_MORSE_BOND_GRAPH_INPUT_OR_MODEL_REJECTED',
  FAILURE_CODE,
]);
const MAX_ERROR_TEXT = 240;

function abortError(message, name = 'AbortError') {
  if (typeof DOMException === 'function') return new DOMException(message, name);
  const error = new Error(message);
  error.name = name;
  return error;
}

function boundedFailure(stage, cause, code = FAILURE_CODE) {
  const safeCode = FAILURE_CODES.has(code) ? code : FAILURE_CODE;
  const prefix = `${safeCode} (${stage}): `;
  let detail = 'Morse bond graph worker failed.';
  try {
    if (cause && typeof cause.message === 'string') detail = cause.message;
    else if (typeof cause === 'string') detail = cause;
    else if (cause !== undefined) detail = String(cause);
  } catch {
    detail = 'Morse bond graph worker failed.';
  }
  return new Error(`${prefix}${detail.slice(0, Math.max(0, MAX_ERROR_TEXT - prefix.length))}`);
}

function createAdapter({ WorkerClass = globalThis.Worker, runLimitMs = TIMEOUT_MS } = {}) {
  function run(input, { signal } = {}) {
    let request;
    try { request = validateFirstPartyMorseBondGraphInput(input); }
    catch (error) { return Promise.reject(error); }
    if (signal?.aborted) return Promise.reject(abortError('Morse bond graph run cancelled.'));
    if (typeof WorkerClass !== 'function') {
      return Promise.reject(boundedFailure('worker-load', new Error('A module Worker is unavailable.')));
    }

    return new Promise((resolve, reject) => {
      let worker = null;
      let timer = null;
      let abortListener = null;
      let settled = false;
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (abortListener) {
          try { signal?.removeEventListener('abort', abortListener); } catch {}
        }
        try { worker?.terminate(); } catch {}
        callback(value);
      };
      const abort = () => finish(reject, abortError('Morse bond graph run cancelled.'));

      try {
        timer = setTimeout(() => finish(reject,
          abortError('Morse bond graph calculation exceeded its 30 second limit.', 'TimeoutError')), runLimitMs);
        abortListener = abort;
        signal?.addEventListener('abort', abortListener, { once: true });
        if (signal?.aborted) {
          abort();
          return;
        }
      } catch (error) {
        finish(reject, boundedFailure('worker-setup', error));
        return;
      }

      try {
        worker = new WorkerClass(new URL('./first-party-morse-bond-graph-worker.mjs', import.meta.url), {
          type: 'module', name: 'first-party-morse-bond-graph-v1',
        });
      } catch (error) {
        finish(reject, boundedFailure('worker-load', error));
        return;
      }
      if (settled) {
        try { worker?.terminate(); } catch {}
        return;
      }

      try {
        worker.addEventListener('message', event => {
          try {
            const message = event.data;
            if (message?.requestId !== 1) return;
            if (message.type === 'result') {
              try { finish(resolve, validateSolverResult(message.result)); }
              catch (error) { finish(reject, error); }
            } else if (message.type === 'error') {
              const code = FAILURE_CODES.has(message.code) ? message.code : FAILURE_CODE;
              finish(reject, boundedFailure('calculation', message.message || 'Morse bond graph worker failed.', code));
            }
          } catch (error) {
            finish(reject, boundedFailure('worker-message', error));
          }
        });
        worker.addEventListener('error', event => finish(reject,
          boundedFailure('worker-load', event.message || 'Worker failed to load.')), { once: true });
        worker.addEventListener('messageerror', () => finish(reject,
          boundedFailure('worker-message', 'Result could not be decoded.')), { once: true });
      } catch (error) {
        finish(reject, boundedFailure('worker-setup', error));
        return;
      }

      if (signal?.aborted) {
        abort();
        return;
      }
      try { worker.postMessage({ type: 'run', requestId: 1, input: request }); }
      catch (error) { finish(reject, boundedFailure('worker-post', error)); }
    });
  }
  return Object.freeze({ run });
}

export const createFirstPartyMorseBondGraphAdapterForTest = options => createAdapter(options);
export const runFirstPartyMorseBondGraph = createAdapter().run;
