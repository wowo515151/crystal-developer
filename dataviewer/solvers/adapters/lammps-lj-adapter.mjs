import { validateLammpsLJInput } from './lammps-lj-contract.mjs';

const RUN_LIMIT_MS = 30_000;

export const lammpsLJAdapterEvidence = Object.freeze([
  { label: 'Pinned lammps.js package/source', url: 'https://github.com/andeplane/lammps.js/tree/c6e5499716c87ba688d60e9b90edbc49d5fb748c' },
  { label: 'Pinned LAMMPS source', url: 'https://github.com/lammps/lammps/tree/098ffdefa525cabc82272925de02e9884f58c657' },
  { label: 'Private hosted pilot reference and Float32 transport', url: 'https://github.com/wowo515151/crystal-developer/actions/runs/47644844364' },
]);

export function runLammpsLennardJones(input, { signal } = {}) {
  let request;
  try { request = validateLammpsLJInput(input); }
  catch (error) { return Promise.reject(error); }
  if (signal?.aborted) return Promise.reject(new DOMException('Run cancelled.', 'AbortError'));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./lammps-lj-worker.mjs', import.meta.url), { type: 'module', name: 'lammps-lj-public-adapter' });
    let settled = false;
    const finish = (callback, value, cancelEngine = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer); signal?.removeEventListener('abort', abort);
      if (cancelEngine) {
        try { worker.postMessage({ type: 'cancel', requestId: 1 }); } catch {}
        setTimeout(() => worker.terminate(), 250);
      } else worker.terminate();
      callback(value);
    };
    const timer = setTimeout(() => finish(reject, new DOMException('LAMMPS calculation exceeded its 30 second limit.', 'TimeoutError'), true), RUN_LIMIT_MS);
    const abort = () => finish(reject, new DOMException('LAMMPS calculation cancelled.', 'AbortError'), true);
    signal?.addEventListener('abort', abort, { once: true });
    worker.addEventListener('message', event => {
      const message = event.data;
      if (message?.type === 'result' && message.requestId === 1) finish(resolve, message.result);
      else if (message?.type === 'error' && message.requestId === 1) finish(reject, new Error(String(message.message || 'LAMMPS worker failed.').slice(0, 320)));
    });
    worker.addEventListener('error', event => finish(reject, new Error(String(event.message || 'LAMMPS worker failed to load.').slice(0, 320))), { once: true });
    if (signal?.aborted) abort();
    else worker.postMessage({ type: 'run', requestId: 1, request });
  });
}

export const lammpsLJAdapter = Object.freeze({
  id: 'lammps-lj-pair',
  evidence: lammpsLJAdapterEvidence,
  run: runLammpsLennardJones,
});
