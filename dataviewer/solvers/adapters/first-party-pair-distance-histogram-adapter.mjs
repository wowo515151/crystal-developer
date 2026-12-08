import { validateSolverResult } from '../adapter-contract.mjs';
import { validateFirstPartyPairDistanceHistogramInput } from './first-party-pair-distance-histogram-contract.mjs';

const TIMEOUT_MS = 30_000;
const FAILURE_CODES = new Set([
  'FIRST_PARTY_PAIR_DISTANCE_HISTOGRAM_INPUT_REJECTED',
  'FIRST_PARTY_PAIR_DISTANCE_HISTOGRAM_CALCULATION_FAILED',
]);

export function runFirstPartyPairDistanceHistogram(input, { signal } = {}) {
  let request;
  try { request = validateFirstPartyPairDistanceHistogramInput(input); }
  catch (error) { return Promise.reject(error); }
  if (signal?.aborted) return Promise.reject(new DOMException('Pair-distance histogram run cancelled.', 'AbortError'));
  if (typeof Worker !== 'function') return Promise.reject(new Error('Pair-distance histogram requires a module Worker.'));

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
    const abort = () => finish(reject, new DOMException('Pair-distance histogram run cancelled.', 'AbortError'));
    try {
      worker = new Worker(new URL('./first-party-pair-distance-histogram-worker.mjs', import.meta.url), {
        type: 'module', name: 'first-party-pair-distance-histogram-v1',
      });
      timer = setTimeout(() => finish(reject,
        new DOMException('Pair-distance histogram run exceeded its 30 second limit.', 'TimeoutError')), TIMEOUT_MS);
      signal?.addEventListener('abort', abort, { once: true });
      worker.addEventListener('message', event => {
        const message = event.data;
        if (message?.type === 'result' && message.requestId === 1) {
          try { finish(resolve, validateSolverResult(message.result)); }
          catch (error) { finish(reject, error); }
        } else if (message?.type === 'error' && message.requestId === 1) {
          const code = FAILURE_CODES.has(message.code) ? message.code : 'FIRST_PARTY_PAIR_DISTANCE_HISTOGRAM_CALCULATION_FAILED';
          finish(reject, new Error(`${code} (calculation): ${String(message.message || 'Pair-distance histogram worker failed.').slice(0, 240)}`));
        }
      });
      worker.addEventListener('error', event => finish(reject,
        new Error(`FIRST_PARTY_PAIR_DISTANCE_HISTOGRAM_CALCULATION_FAILED (worker-load): ${String(event.message || 'Worker failed to load.').slice(0, 240)}`)), { once: true });
      worker.addEventListener('messageerror', () => finish(reject,
        new Error('FIRST_PARTY_PAIR_DISTANCE_HISTOGRAM_CALCULATION_FAILED (worker-message): Result could not be decoded.')), { once: true });
      worker.postMessage({ type: 'run', requestId: 1, input: request });
    } catch (error) { finish(reject, error); }
  });
}
