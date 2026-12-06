import { validateWebgpuQH2Input, webgpuQWorkerRequest } from './webgpu-q-contract.mjs';

const TIMEOUT_MS = 60_000;

export function runWebgpuQCpuH2(input, { signal } = {}) {
  let request;
  try { request = validateWebgpuQH2Input(input); }
  catch (error) { return Promise.reject(error); }
  if (signal?.aborted) return Promise.reject(new DOMException('Run cancelled.', 'AbortError'));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./webgpu-q-worker.mjs', import.meta.url), { type: 'module', name: 'webgpu-q-cpu-rhf-sto3g' });
    let settled = false;
    const timer = setTimeout(() => finish(reject, new DOMException('webgpu-q CPU calculation exceeded its 60 second limit.', 'TimeoutError')), TIMEOUT_MS);
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); worker.terminate(); };
    const finish = (callback, value) => { if (settled) return; settled = true; cleanup(); callback(value); };
    const abort = () => finish(reject, new DOMException('webgpu-q CPU calculation cancelled.', 'AbortError'));
    signal?.addEventListener('abort', abort, { once: true });
    worker.addEventListener('message', event => {
      const message = event.data;
      if (message?.type === 'result' && message.requestId === 1) finish(resolve, message.result);
      else if (message?.type === 'error') finish(reject, new Error(String(message.message || 'webgpu-q worker failed.').slice(0, 320)));
    });
    worker.addEventListener('error', event => finish(reject, new Error(String(event.message || 'webgpu-q worker failed to load.').slice(0, 320))), { once: true });
    worker.postMessage({ type: 'run', requestId: 1, request: webgpuQWorkerRequest(request) });
  });
}
