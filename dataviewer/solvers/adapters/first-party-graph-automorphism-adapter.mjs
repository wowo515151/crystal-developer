import { validateSolverResult } from '../adapter-contract.mjs';
import { validateFirstPartyGraphAutomorphismInput } from './first-party-graph-automorphism-contract.mjs';

const TIMEOUT_MS = 30_000;
const CALCULATION_FAILED = 'FIRST_PARTY_GRAPH_AUTOMORPHISM_CALCULATION_FAILED';
const INPUT_OR_MODEL_REJECTED = 'FIRST_PARTY_GRAPH_AUTOMORPHISM_INPUT_OR_MODEL_REJECTED';
const ALLOWED_FAILURE_CODES = new Set([CALCULATION_FAILED, INPUT_OR_MODEL_REJECTED]);
const MAX_ERROR_TEXT = 240;

function abortError(message, name = 'AbortError') {
  if (typeof DOMException === 'function') return new DOMException(message, name);
  const error = new Error(message);
  error.name = name;
  return error;
}

function boundedFailure(stage, cause, code = CALCULATION_FAILED) {
  const safeCode = ALLOWED_FAILURE_CODES.has(code) ? code : CALCULATION_FAILED;
  const prefix = `${safeCode} (${stage}): `;
  let detail = 'Graph automorphism worker failed.';
  try {
    if (cause && typeof cause.message === 'string') detail = cause.message;
    else if (typeof cause === 'string') detail = cause;
    else if (cause !== undefined) detail = String(cause);
  } catch {
    detail = 'Graph automorphism worker failed.';
  }
  return new Error(`${prefix}${detail.slice(0, Math.max(0, MAX_ERROR_TEXT - prefix.length))}`);
}

function createAdapter({ WorkerClass = globalThis.Worker, runLimitMs = TIMEOUT_MS } = {}) {
  function run(input, { signal } = {}) {
    let request;
    try { request = validateFirstPartyGraphAutomorphismInput(input); }
    catch (error) { return Promise.reject(error); }
    if (signal?.aborted) return Promise.reject(abortError('Graph automorphism run cancelled.'));
    if (typeof WorkerClass !== 'function') {
      return Promise.reject(boundedFailure('worker-load', 'A module Worker is unavailable.'));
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
      const abort = () => finish(reject, abortError('Graph automorphism run cancelled.'));

      try {
        timer = setTimeout(() => finish(reject,
          abortError('Graph automorphism calculation exceeded its 30 second limit.', 'TimeoutError')), runLimitMs);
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
        worker = new WorkerClass(new URL('./first-party-graph-automorphism-worker.mjs', import.meta.url), {
          type: 'module', name: 'first-party-graph-automorphism-v1',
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
              const code = ALLOWED_FAILURE_CODES.has(message.code) ? message.code : CALCULATION_FAILED;
              finish(reject, boundedFailure('calculation', message.message || 'Graph automorphism worker failed.', code));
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

export const createFirstPartyGraphAutomorphismAdapterForTest = options => createAdapter(options);
export const runFirstPartyGraphAutomorphism = createAdapter().run;
