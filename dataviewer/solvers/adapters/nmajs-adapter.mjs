import { validateNmaInput } from './nmajs-contract.mjs';

const SOURCE_COMMIT = 'cb63218e4b611aec61b421d31e6eb1828567b382';
const TIMEOUT_MS = 30_000;

export function runNmaJsGNM(input, { signal } = {}) {
  let request;
  try { request = validateNmaInput(input); }
  catch (error) { return Promise.reject(error); }
  if (signal?.aborted) return Promise.reject(new DOMException('Run cancelled.', 'AbortError'));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./nmajs-worker.js', import.meta.url), { name: `nmajs-gnm-${SOURCE_COMMIT.slice(0, 12)}` });
    let settled = false;
    const timer = setTimeout(() => finish(reject, new DOMException('GNM calculation exceeded its 30 second limit.', 'TimeoutError')), TIMEOUT_MS);
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); worker.terminate(); };
    const finish = (callback, value) => { if (settled) return; settled = true; cleanup(); callback(value); };
    const abort = () => finish(reject, new DOMException('GNM calculation cancelled.', 'AbortError'));
    signal?.addEventListener('abort', abort, { once: true });
    worker.addEventListener('message', event => {
      const message = event.data;
      if (message?.type === 'result' && message.requestId === 1) finish(resolve, message.result);
      else if (message?.type === 'error') finish(reject, new Error(String(message.message || 'GNM worker failed.').slice(0, 320)));
    });
    worker.addEventListener('error', event => finish(reject, new Error(String(event.message || 'GNM worker failed to initialize.').slice(0, 320))), { once: true });
    worker.postMessage({ type: 'run', requestId: 1, input: request });
  });
}
