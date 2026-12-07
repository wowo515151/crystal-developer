import { validateSolverResult } from '../adapter-contract.mjs';
import { buildHarmonicValenceResult, validateHarmonicValenceInput, validateHarmonicDihedralInput, buildHarmonicDihedralResult } from './lammps-harmonic-valence-contract.mjs';

const RUN_LIMIT_MS = 30_000;
const CANCEL_TERMINATE_DELAY_MS = 250;

export const lammpsHarmonicValenceDocumentation = Object.freeze([
  { label: 'LAMMPS harmonic bond documentation', url: 'https://docs.lammps.org/bond_harmonic.html' },
  { label: 'LAMMPS harmonic angle documentation', url: 'https://docs.lammps.org/angle_harmonic.html' },
  { label: 'LAMMPS compute pe documentation', url: 'https://docs.lammps.org/compute_pe.html' },
  { label: 'LAMMPS run command documentation', url: 'https://docs.lammps.org/run.html' },
]);

function createAdapter(validateInput, workerName, { WorkerClass = globalThis.Worker, runLimitMs = RUN_LIMIT_MS } = {}, validateResult = validateSolverResult) {
  function run(input, { signal } = {}) {
    let request;
    try { request = validateInput(input); }
    catch (error) { return Promise.reject(error); }
    if (signal?.aborted) return Promise.reject(new DOMException('Run cancelled.', 'AbortError'));
    if (typeof WorkerClass !== 'function') return Promise.reject(new Error('Web Worker support is unavailable.'));
    return new Promise((resolve, reject) => {
      let worker;
      try { worker = new WorkerClass(new URL('./lammps-harmonic-valence-worker.mjs', import.meta.url), { type: 'module', name: workerName }); }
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
          try { finish(resolve, validateResult(message.result, request)); }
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

export const createLammpsHarmonicValenceAdapterForTest = options => createAdapter(validateHarmonicValenceInput, 'lammps-harmonic-valence-candidate', options);
export const runLammpsHarmonicValence = createLammpsHarmonicValenceAdapterForTest().run;
function validateDihedralReply(raw, request) {
  const result = validateSolverResult(raw);
  if (result.metrics.length !== 4) throw new TypeError('Dihedral worker result must contain all four energy metrics.');
  const [total, bond, angle, dihedral] = result.metrics.map(metric => metric.value);
  // Recheck only native value domains/decomposition and the supplied display;
  // buildHarmonicDihedralResult never computes or substitutes engine energies.
  const expected = buildHarmonicDihedralResult(request, { total, bond, angle, dihedral });
  for (let index = 0; index < 4; index += 1) {
    if (result.metrics[index].label !== expected.metrics[index].label || result.metrics[index].units !== expected.metrics[index].units) throw new TypeError('Dihedral worker energy labels, order and units must match the four-metric contract.');
  }
  if (result.structure || !result.network || result.network.edges.length || result.network.nodeValues !== null
    || JSON.stringify(result.network.nodeCoordinatesAngstrom) !== JSON.stringify(expected.network.nodeCoordinatesAngstrom)
    || JSON.stringify(result.network.nodeLabels) !== JSON.stringify(expected.network.nodeLabels)) throw new TypeError('Dihedral worker display must preserve the centered supplied points and labels without inferred topology.');
  return result;
}
export const createLammpsHarmonicDihedralAdapterForTest = options => createAdapter(validateHarmonicDihedralInput, 'lammps-harmonic-dihedral-candidate', options, validateDihedralReply);
export const runLammpsHarmonicDihedral = createLammpsHarmonicDihedralAdapterForTest().run;
export const lammpsHarmonicValenceAdapterDraft = Object.freeze({
  id: 'lammps-harmonic-valence-draft',
  evidence: lammpsHarmonicValenceDocumentation,
  run: runLammpsHarmonicValence,
  buildResultForAnalyticTests: buildHarmonicValenceResult,
});
