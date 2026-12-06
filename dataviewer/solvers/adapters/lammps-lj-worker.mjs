import { LammpsClient } from '../../../assets/solvers/lammps-js-1.6.2-c6e5499/engine/client.js';
import { expectedFloat32PairDistance, lennardJonesPairEnergy, validateLammpsLJInput } from './lammps-lj-contract.mjs';

const ENGINE_WORKER_URL = '../../../assets/solvers/lammps-js-1.6.2-c6e5499/engine/worker.js';
let activeClient = null, activeEngineWorker = null, cancelRequested = false;
const timeout = (promise, milliseconds, onTimeout) => {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => { onTimeout?.(); reject(new DOMException('LAMMPS worker phase exceeded its time limit.', 'TimeoutError')); }, milliseconds);
  })]).finally(() => clearTimeout(timer));
};

function positions(snapshot) {
  const values = snapshot?.positions;
  if (snapshot?.count !== 2 || !(values instanceof Float32Array) || values.BYTES_PER_ELEMENT !== 4 || values.length !== 6) {
    throw new TypeError('LAMMPS must export exactly two positions as Float32Array coordinates (4 bytes per value).');
  }
  const flat = Array.from(values);
  if (!flat.every(Number.isFinite)) throw new Error('LAMMPS returned a non-finite coordinate.');
  return [flat.slice(0, 3), flat.slice(3, 6)];
}

function distanceBetween(points) {
  return Math.hypot(...points[0].map((value, index) => value - points[1][index]));
}

function script(request, ending) {
  const literal = value => {
    if (!Number.isFinite(value)) throw new TypeError('Only finite validated numbers may enter the fixed LAMMPS input template.');
    return String(value);
  };
  return [
    'units lj', 'atom_style atomic', 'boundary f f f',
    'region box block 0 10 0 10 0 10 units box', 'create_box 1 box',
    'create_atoms 1 single 4 5 5 units box', `create_atoms 1 single ${literal(4 + request.initialDistance)} 5 5 units box`,
    'mass 1 1.0', `pair_style lj/cut ${literal(request.cutoff)}`,
    `pair_coeff 1 1 ${literal(request.epsilon)} ${literal(request.sigma)} ${literal(request.cutoff)}`,
    'compute cpe all pe', 'thermo 1', 'thermo_style custom step pe c_cpe', ending,
  ].join('\n');
}

async function runEngine(request) {
  const engineWorker = new Worker(new URL(ENGINE_WORKER_URL, import.meta.url), { type: 'module', name: 'lammps-js-serial-molecule' });
  activeEngineWorker = engineWorker;
  let client;
  try {
    client = await timeout(LammpsClient.create({ print() {}, printErr() {} }, { worker: engineWorker, variant: 'serial' }),
      12_000, () => engineWorker.terminate());
    activeClient = client;
    if (cancelRequested) throw new DOMException('LAMMPS calculation cancelled.', 'AbortError');
    let initialEnergy = null;
    await timeout(client.runScriptAsync(script(request, 'run 4'), snapshot => {
      const value = snapshot?.computeScalars?.cpe;
      if (typeof value === 'number' && Number.isFinite(value)) initialEnergy = value;
    }, { every: 1, computeScalars: ['cpe'] }), 8_000, () => client.stopRun());
    if (cancelRequested) throw new DOMException('LAMMPS calculation cancelled.', 'AbortError');
    if (!Number.isFinite(initialEnergy)) throw new Error('LAMMPS did not return the initial cpe potential-energy scalar.');
    const initialCoordinates = positions(await client.syncParticles({ copy: true }));

    let finalEnergy = null;
    const minimize = `minimize 1.0e-12 1.0e-12 ${request.maxIterations} ${request.maxIterations * 10}`;
    await timeout(client.runScriptAsync(minimize, snapshot => {
      const value = snapshot?.computeScalars?.cpe;
      if (typeof value === 'number' && Number.isFinite(value)) finalEnergy = value;
    }, { every: 1, computeScalars: ['cpe'] }), 8_000, () => client.stopRun());
    if (cancelRequested) throw new DOMException('LAMMPS calculation cancelled.', 'AbortError');
    if (!Number.isFinite(finalEnergy)) throw new Error('LAMMPS did not return the minimized cpe potential-energy scalar.');
    const finalCoordinates = positions(await client.syncParticles({ copy: true }));
    return { initialEnergy, finalEnergy, initialCoordinates, finalCoordinates };
  } finally {
    try { if (client) await timeout(Promise.resolve(client.dispose()), 1500, () => engineWorker.terminate()); } catch {}
    engineWorker.terminate();
    if (activeClient === client) activeClient = null;
    if (activeEngineWorker === engineWorker) activeEngineWorker = null;
  }
}

async function calculate(raw) {
  const request = validateLammpsLJInput(raw);
  const engine = await runEngine(request);
  const transportedInitialDistance = distanceBetween(engine.initialCoordinates);
  const expectedInitialDistance = expectedFloat32PairDistance(request.initialDistance);
  if (Math.abs(transportedInitialDistance - expectedInitialDistance) > 1e-10) throw new Error('LAMMPS initial coordinates do not match the expected Float32 transport.');
  const referenceInitialEnergy = lennardJonesPairEnergy(request.initialDistance, request.epsilon, request.sigma);
  if (Math.abs(engine.initialEnergy - referenceInitialEnergy) > 2e-8) throw new Error('Initial LAMMPS energy differs from the independent 12-6 pair reference.');
  const minimizedDistance = distanceBetween(engine.finalCoordinates);
  const referenceMinimumDistance = 2 ** (1 / 6) * request.sigma;
  if (Math.abs(engine.finalEnergy + request.epsilon) > 2e-6 || Math.abs(minimizedDistance - referenceMinimumDistance) > 2e-5) {
    throw new Error('LAMMPS minimization did not reach the analytic two-site Lennard-Jones minimum within tolerance.');
  }
  const center = engine.finalCoordinates[0].map((value, axis) => (value + engine.finalCoordinates[1][axis]) / 2);
  const displayCoordinates = engine.finalCoordinates.map(point => point.map((value, axis) => (value - center[axis]) / request.sigma));
  return {
    summary: 'LAMMPS serial MOLECULE build evaluated and minimized one generic two-site Lennard-Jones pair. Energies are raw reduced LJ units and distances are reduced units. The displayed sites are schematic only; no physical species or Argon parameterization is implied.',
    metrics: [
      { label: 'Initial LJ pair energy', value: engine.initialEnergy, units: 'reduced LJ energy units' },
      { label: 'Analytic initial energy reference', value: referenceInitialEnergy, units: 'reduced LJ energy units' },
      { label: 'Initial exported pair separation', value: transportedInitialDistance / request.sigma, units: 'σ (reduced LJ length)' },
      { label: 'Minimized LJ pair energy', value: engine.finalEnergy, units: 'reduced LJ energy units' },
      { label: 'Minimized pair separation', value: minimizedDistance / request.sigma, units: 'σ (reduced LJ length)' },
      { label: 'Analytic minimum energy reference', value: -request.epsilon, units: 'reduced LJ energy units' },
      { label: 'Analytic minimum separation reference', value: 2 ** (1 / 6), units: 'σ (reduced LJ length)' },
    ],
    network: {
      label: 'Two generic LJ sites · schematic display only (1 display Å per reduced σ)',
      nodeCoordinatesAngstrom: displayCoordinates,
      nodeLabels: ['site-1', 'site-2'], edges: [[0, 1]], nodeValues: null,
      edgeMeaning: 'Evaluated nonbonded LJ pair; connector is schematic only, not a chemical bond.',
    },
    provenance: {
      engine: 'LAMMPS serial WebAssembly build', enginePackage: 'lammps.js@1.6.2',
      wrapperCommit: 'c6e5499716c87ba688d60e9b90edbc49d5fb748c',
      lammpsCommit: '098ffdefa525cabc82272925de02e9884f58c657',
      sourceArchive: 'assets/solvers/lammps-js-1.6.2-c6e5499/source/lammps-corresponding-source.tar.gz',
      buildVariant: 'serial LAMMPS with MOLECULE and MPI stubs; no KOKKOS or Atomify',
      energyUnits: 'raw reduced Lennard-Jones energy units; not divided by the supplied ε coefficient', lengthUnits: 'reduced Lennard-Jones σ',
      transport: 'LAMMPS syncParticles(copy:true) exported Float32Array coordinates (IEEE-754 binary32).',
      energyReporting: 'Reported values are raw reduced LJ energies; they are not normalized by the caller-supplied epsilon coefficient.',
      displayGeometry: 'Centered Float32 positions scaled at 1 display-only Å per reduced σ; schematic coordinates do not represent a physical length or molecular structure.',
      parameterization: 'Generic caller-supplied reduced LJ parameters; no Argon or other physical species parameterization.',
      license: 'GPL-2.0 from the pinned wrapper/native source LICENSE files; npm package metadata separately claims MIT and is preserved as provenance.',
      scope: 'Two fixed nonperiodic sites, independent analytic LJ reference, and local minimization only.',
    },
  };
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
  try { self.postMessage({ type: 'result', requestId: 1, result: await calculate(message.request) }); }
  catch (error) { self.postMessage({ type: 'error', requestId: 1, message: String(error?.message || 'LAMMPS calculation failed.').slice(0, 320) }); }
});
