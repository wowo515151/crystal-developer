import { LammpsClient } from '../../../assets/solvers/lammps-js-1.6.2-c6e5499/engine/client.js';
import { buildHarmonicValenceResult, composeHarmonicValenceScript, captureHarmonicEngineErrorTail, validateHarmonicValenceFloat32Snapshot, validateHarmonicValenceInput, buildHarmonicDihedralResult, composeHarmonicDihedralScript, readHarmonicDihedralComputeScalars, validateHarmonicDihedralFloat32Snapshot, validateHarmonicDihedralInput } from './lammps-harmonic-valence-contract.mjs';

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

async function runEngine(request, includeDihedrals = false) {
  const engineWorker = new Worker(new URL(ENGINE_WORKER_URL, import.meta.url), { type: 'module', name: 'lammps-harmonic-valence-serial-molecule' });
  activeEngineWorker = engineWorker;
  let client;
  try {
    let callbackCount = 0;
    let lastFiniteIntegerStep = null;
    const requestedScalarKeys = includeDihedrals ? ['cvalence', 'cbond', 'cangle', 'cdihedral'] : ['cvalence', 'cbond', 'cangle'];
    const finiteScalarKeysSeen = new Set();
    let engineErrorTail = '';
    const captureEngineLine = line => {
      const tail = captureHarmonicEngineErrorTail(line);
      if (tail) engineErrorTail = tail;
    };
    client = await timeout(LammpsClient.create({ print: captureEngineLine, printErr: captureEngineLine }, { worker: engineWorker, variant: 'serial' }),
      10_000, () => engineWorker.terminate());
    activeClient = client;
    if (cancelRequested) throw new DOMException('LAMMPS calculation cancelled.', 'AbortError');
    let energies = null;
    const script = includeDihedrals ? composeHarmonicDihedralScript(request) : composeHarmonicValenceScript(request);
    const computeOptions = includeDihedrals
      ? { every: 1, computeScalars: ['cvalence', 'cbond', 'cangle', 'cdihedral'] }
      : { every: 1, computeScalars: ['cvalence', 'cbond', 'cangle'] };
    await timeout(client.runScriptAsync(script, snapshot => {
      callbackCount = Math.min(callbackCount + 1, 10_000);
      if (Number.isSafeInteger(snapshot?.step)) lastFiniteIntegerStep = snapshot.step;
      const scalars = snapshot?.computeScalars;
      const finiteScalarKeys = requestedScalarKeys.filter(key => {
        if (!includeDihedrals) return typeof scalars?.[key] === 'number' && Number.isFinite(scalars[key]);
        const descriptor = scalars && typeof scalars === 'object' ? Object.getOwnPropertyDescriptor(scalars, key) : null;
        return descriptor && Object.hasOwn(descriptor, 'value') && typeof descriptor.value === 'number' && Number.isFinite(descriptor.value);
      });
      finiteScalarKeys.forEach(key => finiteScalarKeysSeen.add(key));
      if (includeDihedrals) {
        // Replace on every callback; incomplete snapshots cannot reuse an older one.
        energies = readHarmonicDihedralComputeScalars(scalars);
      } else if (finiteScalarKeys.length === requestedScalarKeys.length) {
        energies = { total: scalars.cvalence, bond: scalars.cbond, angle: scalars.cangle };
      }
    }, computeOptions), 18_000, () => client.stopRun());
    if (cancelRequested) throw new DOMException('LAMMPS calculation cancelled.', 'AbortError');
    if (!energies) {
      throw new Error(`No complete bonded energy snapshot (callbacks=${callbackCount}; lastStep=${lastFiniteIntegerStep ?? 'none'}; finiteKeysSeen=${requestedScalarKeys.filter(key => finiteScalarKeysSeen.has(key)).join(',') || 'none'}; engineError=${engineErrorTail || 'none'}).`);
    }
    const coordinateSnapshot = await timeout(client.syncParticles({ copy: true }), 1_500, () => client.stopRun());
    if (includeDihedrals) validateHarmonicDihedralFloat32Snapshot(request, coordinateSnapshot);
    else validateHarmonicValenceFloat32Snapshot(request, coordinateSnapshot);
    return energies;
  } finally {
    try { if (client) await timeout(Promise.resolve(client.dispose()), 1500, () => engineWorker.terminate()); } catch {}
    engineWorker.terminate();
    if (activeClient === client) activeClient = null;
    if (activeEngineWorker === engineWorker) activeEngineWorker = null;
  }
}

async function calculate(raw) {
  const includeDihedrals = raw && typeof raw === 'object' && Object.hasOwn(raw, 'dihedrals');
  const request = includeDihedrals ? validateHarmonicDihedralInput(raw) : validateHarmonicValenceInput(raw);
  const energies = await runEngine(request, includeDihedrals);
  if (cancelRequested) throw new DOMException('LAMMPS calculation cancelled.', 'AbortError');
  return includeDihedrals ? buildHarmonicDihedralResult(request, energies) : buildHarmonicValenceResult(request, energies);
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
