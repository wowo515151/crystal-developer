import { validateOpenChemLibRequest } from './openchemlib-input.mjs';

const ENSEMBLE_TIMEOUT_MS = 45_000;

export function runOpenChemLibMMFF94(input, { signal } = {}) {
  if (input && Object.hasOwn(input, 'parallelCaptures')) return import('./openchemlib-captured-parallel.mjs')
    .then(({ runOpenChemLibCapturedParallel }) => runOpenChemLibCapturedParallel(input, { signal }));
  let request;
  try { request = validateOpenChemLibRequest(input); } catch (error) { return Promise.reject(error); }
  const { smiles, maxIterations, conformerCount, forceFieldTable } = request;
  if (signal?.aborted) return Promise.reject(new DOMException('Run cancelled.', 'AbortError'));

  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./openchemlib-worker.mjs', import.meta.url), { type: 'module', name: 'openchemlib-mmff94' });
    let settled = false;
    let timer = null;
    const cleanUp = () => {
      signal?.removeEventListener('abort', abort);
      if (timer !== null) { clearTimeout(timer); timer = null; }
      worker.terminate();
    };
    const finish = (callback, value) => {
      if (settled) return;
      settled = true; cleanUp(); callback(value);
    };
    const abort = () => finish(reject, new DOMException('Run cancelled.', 'AbortError'));
    signal?.addEventListener('abort', abort, { once: true });
    worker.addEventListener('message', event => {
      if (event.data?.ok) finish(resolve, event.data.result);
      else finish(reject, new Error(event.data?.error || 'OpenChemLib worker failed.'));
    }, { once: true });
    worker.addEventListener('error', event => finish(reject, new Error(event.message || 'OpenChemLib worker failed to load.')), { once: true });
    if (conformerCount > 1) {
      timer = setTimeout(() => finish(reject, new DOMException('OpenChemLib ensemble exceeded its 45 second limit.', 'TimeoutError')), ENSEMBLE_TIMEOUT_MS);
    }
    const request = { smiles, maxIterations, forceFieldTable };
    if (conformerCount > 1) request.conformerCount = conformerCount;
    try { worker.postMessage(request); }
    catch (error) { finish(reject, error instanceof Error ? error : new Error('OpenChemLib worker request could not be sent.')); }
  });
}



