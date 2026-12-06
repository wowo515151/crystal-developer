import { validateOpenMMLjInput } from './openmm-lj-contract.mjs';

const TIMEOUT_MS = 30_000;

export function runOpenMMLennardJones(input, { signal } = {}) {
  let request;
  try { request = validateOpenMMLjInput(input); }
  catch (error) { return Promise.reject(error); }
  if (signal?.aborted) return Promise.reject(new DOMException('Run cancelled.', 'AbortError'));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./openmm-lj-worker.mjs', import.meta.url), { type: 'module', name: 'openmm-lj-reference-v1' });
    let settled = false;
    const timer = setTimeout(() => finish(reject, new DOMException('OpenMM calculation exceeded its 30 second limit.', 'TimeoutError')), TIMEOUT_MS);
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); worker.terminate(); };
    const finish = (callback, value) => { if (settled) return; settled = true; cleanup(); callback(value); };
    const abort = () => finish(reject, new DOMException('OpenMM calculation cancelled.', 'AbortError'));
    signal?.addEventListener('abort', abort, { once: true });
    worker.addEventListener('message', event => {
      const message = event.data;
      if (message?.type === 'result' && message.requestId === 1) finish(resolve, message.result);
      else if (message?.type === 'error') finish(reject, new Error(String(message.message || 'OpenMM worker failed.').slice(0, 320)));
    });
    worker.addEventListener('error', event => finish(reject, new Error(String(event.message || 'OpenMM worker failed to load.').slice(0, 320))), { once: true });
    worker.postMessage({ type: 'run', requestId: 1, request });
  });
}
