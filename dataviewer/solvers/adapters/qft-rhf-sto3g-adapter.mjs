import { normalizeQftRHFInput } from './qft-rhf-sto3g-contract.mjs';

const SOURCE_COMMIT = 'c82e243ed7324d488d46ab55031cff3575680d55';
const WORKER_TIMEOUT_MS = 60_000;

export function runQftRHFSTO3G(input, { signal } = {}) {
  let request;
  try { request = normalizeQftRHFInput(input); }
  catch (error) { return Promise.reject(error); }
  if (signal?.aborted) return Promise.reject(new DOMException('Run cancelled.', 'AbortError'));

  return new Promise((resolve, reject) => {
    const workerUrl = new URL('./qft-rhf-sto3g-worker.js', import.meta.url);
    workerUrl.searchParams.set('engine', SOURCE_COMMIT);
    const worker = new Worker(workerUrl, { name: `qft-rhf-sto3g-${SOURCE_COMMIT.slice(0, 12)}` });
    let settled = false;
    const timer = setTimeout(() => finish(reject, new DOMException('QFT RHF calculation exceeded its 60 second limit.', 'TimeoutError')), WORKER_TIMEOUT_MS);
    const cleanUp = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      worker.terminate();
    };
    const finish = (callback, value) => {
      if (settled) return;
      settled = true; cleanUp(); callback(value);
    };
    const abort = () => finish(reject, new DOMException('Run cancelled.', 'AbortError'));
    signal?.addEventListener('abort', abort, { once: true });
    worker.addEventListener('message', event => {
      const message = event.data;
      if (message?.type === 'result') finish(resolve, message.result);
      else if (message?.type === 'error') finish(reject, new Error(message.message || 'QFT RHF worker failed.'));
    });
    worker.addEventListener('error', event => finish(reject, new Error(String(event.message || 'QFT RHF worker failed to load.').slice(0, 300))));
    worker.postMessage({ type: 'run', id: 1, request: { xyzText: request.xyzText, charge: request.charge, multiplicity: request.multiplicity, basis: request.basis } });
  });
}
