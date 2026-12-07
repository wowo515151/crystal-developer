import { validateSolverResult } from '../adapter-contract.mjs';
import { buildHarmonicValenceResult, validateHarmonicValenceInput } from './lammps-harmonic-valence-contract.mjs';

const RUN_LIMIT_MS = 30_000;
const CANCEL_TERMINATE_DELAY_MS = 250;

export const lammpsHarmonicValenceDocumentation = Object.freeze([
  { label: 'LAMMPS harmonic bond documentation', url: 'https://docs.lammps.org/bond_harmonic.html' },
  { label: 'LAMMPS harmonic angle documentation', url: 'https://docs.lammps.org/angle_harmonic.html' },
  { label: 'LAMMPS compute pe documentation', url: 'https://docs.lammps.org/compute_pe.html' },
  { label: 'LAMMPS run command documentation', url: 'https://docs.lammps.org/run.html' },
]);

function createAdapter({ WorkerClass = globalThis.Worker, runLimitMs = RUN_LIMIT_MS } = {}) {
  function run(input, { signal } = {}) {
    let request;
    try { request = validateHarmonicValenceInput(input); }
    catch (error) { return Promise.reject(error); }
    if (signal?.aborted) return Promise.reject(new DOMException('Run cancelled.', 'AbortError'));
    if (typeof WorkerClass !== 'function') return Promise.reject(new Error('Web Worker support is unavailable.'));
    return new Promise((resolve, reject) => {
      let worker;
      try { worker = new WorkerClass(new URL('./lammps-harmonic-valence-worker.mjs', import.meta.url), { type: 'module', name: 'lammps-harmonic-valence-candidate' }); }
      catch (error) { reject(error); return; }
      let settled = false;
      const finish = (callback, value, cancelEngine = false) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        if (cancelEngine) {
          try { worker.postMessage({ type: 'cancel', requestId: 1 }); } catch {}
          setTimeout(() => worker.terminate(), CANCEL_TERMINATE_DELAY_MS);
        } else worker.terminate();
        callback(value);
      };
      const timer = setTimeout(() => finish(reject, new DOMException('LAMMPS calculation exceeded its 30 second limit.', 'TimeoutError'), true), runLimitMs);
      const abort = () => finish(reject, new DOMException('LAMMPS calculation cancelled.', 'AbortError'), true);
      signal?.addEventListener('abort', abort, { once: true });
      worker.addEventListener('message', event => {
        const message = event.data;
        if (message?.type === 'result' && message.requestId === 1) {
          try { finish(resolve, validateSolverResult(message.result)); }
          catch (error) { finish(reject, error); }
        } else if (message?.type === 'error' && message.requestId === 1) {
          finish(reject, new Error(String(message.message || 'LAMMPS worker failed.').slice(0, 320)));
        }
      });
      worker.addEventListener('error', event => finish(reject, new Error(String(event.message || 'LAMMPS worker failed to load.').slice(0, 320))), { once: true });
      if (signal?.aborted) abort();
      else {
        try { worker.postMessage({ type: 'run', requestId: 1, request }); }
        catch (error) { finish(reject, error); }
      }
    });
  }
  return Object.freeze({ run });
}

export const runLammpsHarmonicValence = createAdapter().run;
export const createLammpsHarmonicValenceAdapterForTest = createAdapter;
export const lammpsHarmonicValenceAdapterDraft = Object.freeze({
  id: 'lammps-harmonic-valence-draft',
  evidence: lammpsHarmonicValenceDocumentation,
  run: runLammpsHarmonicValence,
  buildResultForAnalyticTests: buildHarmonicValenceResult,
});
