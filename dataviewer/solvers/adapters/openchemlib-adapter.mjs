import { validateOpenChemLibRequest } from './openchemlib-input.mjs';
import { startBrowserWorkerTask } from './browser-worker-capacity.mjs';

const ENSEMBLE_TIMEOUT_MS = 45_000;

export function runOpenChemLibMMFF94(input, { signal } = {}) {
  if (input && Object.hasOwn(input, 'parallelCaptures')) return import('./openchemlib-captured-parallel.mjs')
    .then(({ runOpenChemLibCapturedParallel }) => runOpenChemLibCapturedParallel(input, { signal }));
  let request;
  try { request = validateOpenChemLibRequest(input); } catch (error) { return Promise.reject(error); }
  const { smiles, maxIterations, conformerCount, forceFieldTable } = request;
  if (signal?.aborted) return Promise.reject(new DOMException('Run cancelled.', 'AbortError'));

  return startBrowserWorkerTask('openchemlib-mmff94', signal,
    admittedSignal => startOpenChemLibWorker({ smiles, maxIterations, conformerCount, forceFieldTable }, admittedSignal)).result;
}

function startOpenChemLibWorker({ smiles, maxIterations, conformerCount, forceFieldTable }, signal) {
  let resolveResult, rejectResult, settle;
  const result = new Promise((resolve, reject) => { resolveResult = resolve; rejectResult = reject; });
  const settled = new Promise(resolve => { settle = resolve; });
  const worker = new Worker(new URL('./openchemlib-worker.mjs', import.meta.url), { type: 'module', name: 'openchemlib-mmff94' });
  let finished = false, timer = null;
  const cleanUp = () => {
    signal?.removeEventListener('abort', abort);
    if (timer !== null) { clearTimeout(timer); timer = null; }
    worker.terminate();
  };
  const finish = (callback, value) => {
    if (finished) return;
    finished = true; cleanUp(); settle(); callback(value);
  };
  const abort = () => finish(rejectResult, new DOMException('Run cancelled.', 'AbortError'));
  signal?.addEventListener('abort', abort, { once: true });
  worker.addEventListener('message', event => {
    if (event.data?.ok) finish(resolveResult, event.data.result);
    else finish(rejectResult, new Error(event.data?.error || 'OpenChemLib worker failed.'));
  }, { once: true });
  worker.addEventListener('error', event => finish(rejectResult, new Error(event.message || 'OpenChemLib worker failed to load.')), { once: true });
  if (conformerCount > 1) {
    timer = setTimeout(() => finish(rejectResult, new DOMException('OpenChemLib ensemble exceeded its 45 second limit.', 'TimeoutError')), ENSEMBLE_TIMEOUT_MS);
  }
  const request = { smiles, maxIterations, forceFieldTable };
  if (conformerCount > 1) request.conformerCount = conformerCount;
  try { worker.postMessage(request); }
  catch (error) { finish(rejectResult, error instanceof Error ? error : new Error('OpenChemLib worker request could not be sent.')); }
  return { result, settled };
}



