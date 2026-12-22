import { NativeScheduler, NativeTaskError } from '../../../packages/runner/src/scheduler.ts';
import { validateAdapter } from '../adapter-contract.mjs';
import { validateSolverResult } from '../adapter-contract.mjs';

// The host must provision the exact pinned upstream worker and WASM assets.
// No network acquisition or JS fallback is performed by this adapter.
const scheduler = new NativeScheduler({ concurrency: 2, maxQueued: 16 });
const runtime = new URL('./gansu-runtime/', import.meta.url);
const basis = 'H 0\nS 3 1.00\n  3.42525091  0.15432897\n  0.62391373  0.53532814\n  0.16885540  0.44463454\n****\n';
let sequence = 0;

export const gansuRHFWorkerSnapshot = () => Object.freeze({ ...scheduler.snapshot(), capacity: 2 });

function bond(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
    || Reflect.ownKeys(value).length !== 1) throw TypeError('Expected a bounded H2 bond.');
  const field = Object.getOwnPropertyDescriptor(value, 'bondBohr');
  if (!field?.enumerable || !Object.hasOwn(field, 'value') || !Number.isFinite(field.value)
    || field.value < 1 || field.value > 3) throw TypeError('Expected a 1–3 bohr H2 bond.');
  return field.value;
}

export function runGansuRHF(input, { signal } = {}) {
  let distance;
  try { distance = bond(input); } catch (error) { return Promise.reject(error); }
  if (sequence === Number.MAX_SAFE_INTEGER) return Promise.reject(Error('RESOURCE_LIMIT'));
  const id = ++sequence;
  const task = scheduler.scheduleTracked(active => new Promise((resolve, reject) => {
    if (active.aborted) { reject(new NativeTaskError('CANCELLED', 'H2 cancelled.')); return; }
    let worker, wasm = false, finished = false;
    const finish = (error, result) => {
      if (finished) return;
      finished = true;
      active.removeEventListener('abort', abort);
      try { worker?.terminate(); } catch { /* browser already stopped */ }
      if (error) reject(error); else resolve(result);
    };
    const abort = () => finish(new NativeTaskError('CANCELLED', 'H2 cancelled.'));
    try { worker = new Worker(new URL('scfWorker.js', runtime), { type: 'module', name: 'gansu-rhf' }); }
    catch { finish(Error('GANSU_HOST')); return; }
    active.addEventListener('abort', abort, { once: true });
    worker.addEventListener('error', () => finish(Error('GANSU_WORKER')), { once: true });
    worker.addEventListener('messageerror', () => finish(Error('GANSU_PROTOCOL')), { once: true });
    worker.addEventListener('message', ({ data }) => {
      if (data?.type === 'progress' && typeof data.message === 'string') {
        if (data.message === 'Config: WASM, convergence 1e-8'
          || data.message === 'Config: WASM SIMD, convergence 1e-8') wasm = true;
        if (data.message === 'Config: JS, convergence 1e-8') finish(Error('GANSU_FALLBACK'));
      } else if (data?.type === 'error') finish(Error('GANSU_SOLVE'));
      else if (data?.type === 'result') {
        if (!wasm || !Number.isFinite(data.totalEnergy) || data.numBasis !== 2 || data.numOccupied !== 1
          || !Array.isArray(data.orbitalEnergies) || data.orbitalEnergies.length !== 2
          || !data.orbitalEnergies.every(Number.isFinite)) { finish(Error('GANSU_RESULT')); return; }
        try {
          finish(null, validateSolverResult({ summary: 'GANSU Lite H2 RHF/STO-3G, fixed basis.',
            metrics: [{ label: 'Total energy', value: data.totalEnergy, units: 'hartree' }],
            provenance: { solver: 'GANSU Lite', commit: '58237bc616e9795f393b3d5272805ecef6d377ad',
              method: 'RHF/STO-3G', backend: 'WASM', bondBohr: distance } }));
        } catch { finish(Error('GANSU_RESULT')); }
      }
    });
    const angstrom = distance * 0.529177210903;
    try {
      worker.postMessage({ type: 'run-scf', xyzText: '2\nH2\nH 0 0 0\nH 0 0 ' + angstrom + '\n',
        basisGBS: basis, method: 'RHF', charge: 0, multiplicity: 1, eriBackend: 'wasm',
        baseUrl: runtime.href });
    } catch { finish(Error('GANSU_PROTOCOL')); }
  }), { runId: 'gansu-rhf-' + id, signal, timeoutMs: 30000 });
  return task.result;
}

export const gansuRHFAdapter = validateAdapter(Object.freeze({
  id: 'gansu-lite-h2-rhf',
  evidence: [{ title: 'GANSU Lite pinned source and browser build',
    url: 'https://github.com/Yasuaki-Ito/GANSU-Lite/tree/58237bc616e9795f393b3d5272805ecef6d377ad',
    checkedAt: '2026-12-22' }],
  run: runGansuRHF,
}));
