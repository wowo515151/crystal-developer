import { LammpsClient } from '../../../assets/solvers/lammps-js-1.6.2-c6e5499/engine/client.js';
import { buildHarmonicValenceResult, composeHarmonicValenceScript, validateHarmonicValenceInput } from './lammps-harmonic-valence-contract.mjs';

const ENGINE_WORKER_URL = '../../../assets/solvers/lammps-js-1.6.2-c6e5499/engine/worker.js';
let activeClient = null;
let activeEngineWorker = null;
let cancelRequested = false;

function timeout(promise, milliseconds, onTimeout) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        try { onTimeout?.(); } catch {}
        reject(new DOMException('LAMMPS worker phase exceeded its time limit.', 'TimeoutError'));
      }, milliseconds);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function runEngine(request) {
  const engineWorker = new Worker(new URL(ENGINE_WORKER_URL, import.meta.url), { type: 'module', name: 'lammps-harmonic-valence-serial-molecule' });
  activeEngineWorker = engineWorker;
  let client;
  try {
    client = await timeout(LammpsClient.create({ print() {}, printErr() {} }, { worker: engineWorker, variant: 'serial' }),
      10_000, () => engineWorker.terminate());
    activeClient = client;
    if (cancelRequested) throw new DOMException('LAMMPS calculation cancelled.', 'AbortError');
    let energies = null;
    const script = composeHarmonicValenceScript(request);
    await timeout(client.runScriptAsync(script, snapshot => {
      const scalars = snapshot?.computeScalars;
      if (typeof scalars?.cvalence === 'number' && Number.isFinite(scalars.cvalence)
        && typeof scalars?.cbond === 'number' && Number.isFinite(scalars.cbond)
        && typeof scalars?.cangle === 'number' && Number.isFinite(scalars.cangle)) {
        energies = { total: scalars.cvalence, bond: scalars.cbond, angle: scalars.cangle };
      }
    }, { every: 1, computeScalars: ['cvalence', 'cbond', 'cangle'] }), 18_000, () => client.stopRun());
    if (cancelRequested) throw new DOMException('LAMMPS calculation cancelled.', 'AbortError');
    if (!energies) throw new Error('LAMMPS run 0 did not return all three finite bonded energy scalars.');
    return energies;
  } finally {
    try { if (client) await timeout(Promise.resolve(client.dispose()), 1500, () => engineWorker.terminate()); } catch {}
    engineWorker.terminate();
    if (activeClient === client) activeClient = null;
    if (activeEngineWorker === engineWorker) activeEngineWorker = null;
  }
}

async function calculate(raw) {
  const request = validateHarmonicValenceInput(raw);
  const energies = await runEngine(request);
  if (cancelRequested) throw new DOMException('LAMMPS calculation cancelled.', 'AbortError');
  return buildHarmonicValenceResult(request, energies);
}

self.addEventListener('message', async event => {
  const message = event.data;
  if (message?.type === 'cancel' && message.requestId === 1) {
    cancelRequested = true;
    try { activeClient?.stopRun(); } catch {}
    if (!activeClient) activeEngineWorker?.terminate();
    return;
  }
  if (message?.type !== 'run' || message.requestId !== 1) return;
  try {
    self.postMessage({ type: 'result', requestId: 1, result: await calculate(message.request) });
  } catch (error) {
    self.postMessage({ type: 'error', requestId: 1, message: String(error?.message || 'LAMMPS harmonic-valence calculation failed.').slice(0, 320) });
  }
});
