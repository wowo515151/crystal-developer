import { validateEnsembleCount } from './openchemlib-ensemble-core.mjs';

const MAX_INPUT_CHARS = 4_000;
const ENSEMBLE_TIMEOUT_MS = 45_000;
const FORCE_FIELD_TABLES = Object.freeze(['MMFF94', 'MMFF94s', 'MMFF94s+']);

export function runOpenChemLibMMFF94(input, { signal } = {}) {
  if (input && Object.hasOwn(input, 'parallelCaptures')) return import('./openchemlib-captured-parallel.mjs')
    .then(({ runOpenChemLibCapturedParallel }) => runOpenChemLibCapturedParallel(input, { signal }));
  if (!input || typeof input !== 'object' || Array.isArray(input)) return Promise.reject(new TypeError('Input must be a JSON object.'));
  const smiles = typeof input.smiles === 'string' ? input.smiles.trim() : '';
  if (!smiles || smiles.length > MAX_INPUT_CHARS || /[\r\n\0]/u.test(smiles)) {
    return Promise.reject(new TypeError(`Enter one SMILES string (maximum ${MAX_INPUT_CHARS} characters).`));
  }
  const maxIterations = input.maxIterations ?? 1000;
  if (!Number.isInteger(maxIterations) || maxIterations < 50 || maxIterations > 4000) {
    return Promise.reject(new RangeError('maxIterations must be an integer from 50 to 4000.'));
  }
  let conformerCount;
  try { conformerCount = validateEnsembleCount(input.conformerCount); }
  catch (error) { return Promise.reject(error); }
  if (conformerCount > 1 && maxIterations > 1000) {
    return Promise.reject(new RangeError('For conformer ensembles, maxIterations must be at most 1000 per candidate.'));
  }
  const forceFieldTable = input.forceFieldTable === undefined ? 'MMFF94' : input.forceFieldTable;
  if (!FORCE_FIELD_TABLES.includes(forceFieldTable)) {
    return Promise.reject(new TypeError('forceFieldTable must be "MMFF94", "MMFF94s", or "MMFF94s+"; omit it to use MMFF94.'));
  }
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



