import { validateSolverResult } from '../adapter-contract.mjs';
import { molstarTMAlignLimits, validateMolstarTMAlignInput } from './molstar-tmalign-contract.mjs';

const ERROR_CODES = new Set(['MOLSTAR_TMALIGN_INPUT_OR_RESULT_REJECTED', 'MOLSTAR_TMALIGN_CALCULATION_FAILED']);

export function createMolstarTMAlignRunner({ WorkerConstructor = globalThis.Worker, timeoutMs = molstarTMAlignLimits.workerDeadlineMs } = {}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > molstarTMAlignLimits.workerDeadlineMs) {
    throw new RangeError('Molstar TM-align worker deadline is outside its reviewed bound.');
  }
  return function runMolstarTMAlign(input, { signal } = {}) {
    let request;
    try { request = validateMolstarTMAlignInput(input); } catch (error) { return Promise.reject(error); }
    if (signal?.aborted) return Promise.reject(new DOMException('Molstar TM-align run cancelled.', 'AbortError'));
    if (typeof WorkerConstructor !== 'function') return Promise.reject(new Error('Molstar TM-align requires a same-origin module Worker.'));
    return new Promise((resolve, reject) => {
      let worker, timer, settled = false;
      const finish = (callback, value) => {
        if (settled) return;
        settled = true; clearTimeout(timer); signal?.removeEventListener('abort', abort);
        worker?.terminate(); callback(value);
      };
      const abort = () => finish(reject, new DOMException('Molstar TM-align run cancelled.', 'AbortError'));
      try {
        worker = new WorkerConstructor(new URL('./molstar-tmalign-worker.mjs', import.meta.url), {
          type: 'module', name: 'molstar-tmalign-5.13.0',
        });
        timer = setTimeout(() => finish(reject,
          new DOMException('Molstar TM-align exceeded its 30 second limit.', 'TimeoutError')), timeoutMs);
        signal?.addEventListener('abort', abort, { once: true });
        worker.addEventListener('message', event => {
          if (settled || event.data?.requestId !== 1) return;
          if (event.data.type === 'error') {
            const code = ERROR_CODES.has(event.data.code) ? event.data.code : 'MOLSTAR_TMALIGN_CALCULATION_FAILED';
            finish(reject, new Error(`${code}: ${String(event.data.message || 'Calculation failed.').slice(0, 240)}`));
          } else if (event.data.type === 'result') {
            try { finish(resolve, validateSolverResult(event.data.result)); }
            catch (error) { finish(reject, error); }
          }
        });
        worker.addEventListener('error', event => finish(reject,
          new Error(`MOLSTAR_TMALIGN_CALCULATION_FAILED: ${String(event.message || 'Worker failed to load.').slice(0, 240)}`)), { once: true });
        worker.addEventListener('messageerror', () => finish(reject,
          new Error('MOLSTAR_TMALIGN_CALCULATION_FAILED: Worker response could not be decoded.')), { once: true });
        worker.postMessage({ type: 'run', requestId: 1, input: request });
      } catch (error) { finish(reject, error); }
    });
  };
}

export const runMolstarTMAlign = createMolstarTMAlignRunner();
