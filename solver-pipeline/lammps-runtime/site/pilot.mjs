import { LammpsClient } from './engine/client.js';
import { expectedFloat32InputSeparation, positionsFromSnapshot } from './position-transport.mjs';

const $ = selector => document.querySelector(selector);
const input = $('#request'), status = $('#status'), output = $('#result');
const runButton = $('#run'), cancelButton = $('#cancel'), cancelProbeButton = $('#cancel-probe');
let active = null, viewer = null;

function setStatus(text, state) {
  status.textContent = text;
  document.documentElement.dataset.state = state;
}

function validateRequest(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Request must be a JSON object.');
  const allowed = ['initialDistance', 'epsilon', 'sigma', 'cutoff', 'maxIterations'];
  if (Object.keys(value).length !== allowed.length || allowed.some(key => !Object.hasOwn(value, key))) {
    throw new TypeError(`Request must contain exactly: ${allowed.join(', ')}.`);
  }
  const { initialDistance, epsilon, sigma, cutoff, maxIterations } = value;
  for (const [name, n, min, max] of [
    ['initialDistance', initialDistance, 1.25, 2.25], ['epsilon', epsilon, 0.5, 1.5],
    ['sigma', sigma, 0.75, 1.25], ['cutoff', cutoff, 2.5, 3.5],
  ]) {
    if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max) throw new RangeError(`${name} must be finite and within [${min}, ${max}].`);
  }
  if (cutoff <= initialDistance) throw new RangeError('cutoff must exceed initialDistance.');
  if (!Number.isSafeInteger(maxIterations) || maxIterations < 100 || maxIterations > 5000) throw new RangeError('maxIterations must be an integer from 100 to 5000.');
  return { initialDistance, epsilon, sigma, cutoff, maxIterations };
}

function numberLiteral(value) {
  if (!Number.isFinite(value)) throw new TypeError('Only finite validated numbers can be inserted into the fixed input template.');
  return String(value);
}

function engineScript(request, tail) {
  const eps = numberLiteral(request.epsilon);
  const sigma = numberLiteral(request.sigma), cutoff = numberLiteral(request.cutoff);
  return [
    'units lj', 'atom_style atomic', 'boundary f f f',
    'region box block 0 10 0 10 0 10 units box', 'create_box 1 box',
    'create_atoms 1 single 4 5 5 units box', `create_atoms 1 single ${numberLiteral(4 + request.initialDistance)} 5 5 units box`,
    'mass 1 1.0', `pair_style lj/cut ${cutoff}`, `pair_coeff 1 1 ${eps} ${sigma} ${cutoff}`,
    'compute cpe all pe', 'thermo 1', 'thermo_style custom step pe c_cpe', tail,
  ].join('\n');
}

function snapshotEvidence(snapshot) {
  const scalarMap = snapshot?.computeScalars;
  const scalarKeys = scalarMap && typeof scalarMap === 'object' ? Object.keys(scalarMap).filter(key => /^[A-Za-z0-9_]{1,40}$/u.test(key)).slice(0, 12) : [];
  const step = Number.isFinite(snapshot?.step) ? snapshot.step : null;
  return { step, snapshotKeys: snapshot && typeof snapshot === 'object' ? Object.keys(snapshot).filter(key => /^[A-Za-z0-9_]{1,40}$/u.test(key)).slice(0, 24) : [], computeScalarKeys: scalarKeys };
}

function energyFrom(snapshot, evidence) {
  evidence.callbacks++;
  evidence.lastSnapshot = snapshotEvidence(snapshot);
  const value = snapshot?.computeScalars?.cpe;
  if (typeof value === 'number' && Number.isFinite(value)) {
    evidence.energySeen = true;
    return value;
  }
  return null;
}

function missingEnergyMessage(stage, evidence) {
  const latest = evidence.lastSnapshot ?? { step: null, snapshotKeys: [], computeScalarKeys: [] };
  return `${stage} potential-energy scalar cpe was not returned (callbacks=${evidence.callbacks}; lastStep=${latest.step ?? 'none'}; snapshotKeys=${latest.snapshotKeys.join(',') || 'none'}; computeScalarKeys=${latest.computeScalarKeys.join(',') || 'none'}).`;
}

function xyzFor(positions) {
  return `2\nTwo identical Lennard-Jones sites; reduced length units\nAr ${positions[0].join(' ')}\nAr ${positions[1].join(' ')}\n`;
}

function renderGeometry(xyz) {
  const host = $('#viewer');
  host.replaceChildren();
  viewer = window.$3Dmol.createViewer(host, { backgroundColor: '#0b1119' });
  viewer.addModel(xyz, 'xyz');
  viewer.setStyle({}, { sphere: { scale: 0.34, colorscheme: 'Jmol' }, stick: { radius: 0.13, colorscheme: 'Jmol' } });
  viewer.zoomTo(); viewer.render();
}

function newClient() {
  const worker = new Worker(new URL('./engine/worker.js', import.meta.url), { type: 'module', name: 'lammps-serial-pilot' });
  // Worker-mode create() resolves readiness; start() belongs to the main-thread API.
  const ready = LammpsClient.create({ print: text => setStatus(String(text).slice(0, 500), 'running'), printErr: text => setStatus(String(text).slice(0, 500), 'engine-warning') }, { worker, variant: 'serial' });
  return { worker, ready };
}

async function bounded(promise, timeoutMs, onTimeout) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => { onTimeout(); reject(new Error(`Engine exceeded ${timeoutMs} ms pilot limit.`)); }, timeoutMs); })]);
  } finally { clearTimeout(timer); }
}

async function disposeToken(token) {
  try { if (token.client) await bounded(Promise.resolve(token.client.dispose()), 3000, () => token.worker?.terminate()); } catch {}
  try { token.worker?.terminate(); } catch {}
}

async function runValidated(request) {
  if (active) throw new Error('A LAMMPS run is already active.');
  const token = { client: null, cancelled: false };
  active = token; runButton.disabled = true; cancelButton.disabled = false;
  setStatus('Loading pinned serial LAMMPS worker…', 'running');
  try {
    const startup = newClient(); token.worker = startup.worker;
    token.client = await bounded(startup.ready, 30000, () => { token.client?.dispose(); token.worker?.terminate(); });
    if (token.cancelled) return { state: 'cancelled' };
    let initialEnergy;
    const initialEvidence = { callbacks: 0, lastSnapshot: null, energySeen: false };
    const initialScript = engineScript(request, 'run 4');
    await bounded(token.client.runScriptAsync(initialScript, async snapshot => {
      const observedEnergy = energyFrom(snapshot, initialEvidence, 'Initial');
      if (observedEnergy !== null) initialEnergy = observedEnergy;
      setStatus(`Initial energy check · step ${snapshot.step}`, 'running');
      await new Promise(resolve => requestAnimationFrame(resolve));
    }, { every: 1, computeScalars: ['cpe'] }), 30000, () => token.client?.stopRun());
    if (token.cancelled) return { state: 'cancelled' };
    if (!Number.isFinite(initialEnergy)) throw new Error(missingEnergyMessage('Initial', initialEvidence));
    const initialSnapshot = positionsFromSnapshot(await token.client.syncParticles({ copy: true }));
    const initialCoordinates = initialSnapshot.coordinates;

    let finalEnergy;
    const finalEvidence = { callbacks: 0, lastSnapshot: null, energySeen: false };
    const minimizeScript = `minimize 1.0e-12 1.0e-12 ${request.maxIterations} ${request.maxIterations * 10}`;
    await bounded(token.client.runScriptAsync(minimizeScript, async snapshot => {
      const observedEnergy = energyFrom(snapshot, finalEvidence, 'Minimization');
      if (observedEnergy !== null) finalEnergy = observedEnergy;
      await new Promise(resolve => requestAnimationFrame(resolve));
    }, { every: 1, computeScalars: ['cpe'] }), 30000, () => token.client?.stopRun());
    if (token.cancelled) return { state: 'cancelled' };
    if (!Number.isFinite(finalEnergy)) throw new Error(missingEnergyMessage('Minimization', finalEvidence));
    const finalSnapshot = positionsFromSnapshot(await token.client.syncParticles({ copy: true }));
    const finalCoordinates = finalSnapshot.coordinates;
    const initialSeparation = Math.hypot(...initialCoordinates[0].map((v, i) => v - initialCoordinates[1][i]));
    const expectedInitialSeparation = expectedFloat32InputSeparation(request.initialDistance);
    const finalSeparation = Math.hypot(...finalCoordinates[0].map((v, i) => v - finalCoordinates[1][i]));
    const expectedInitialEnergy = 4 * request.epsilon * ((request.sigma / request.initialDistance) ** 12 - (request.sigma / request.initialDistance) ** 6);
    const result = {
      state: 'completed', method: 'LAMMPS pair_style lj/cut; serial WebAssembly build', units: { energy: 'reduced Lennard-Jones epsilon', length: 'reduced Lennard-Jones sigma' },
      atomCount: 2, input: request, initialEnergy, expectedInitialEnergy, initialEnergyDelta: initialEnergy - expectedInitialEnergy,
      initialSeparation, expectedInitialSeparation,
      coordinateTransport: { initial: initialSnapshot.transport, final: finalSnapshot.transport,
        inputPrecision: 'JavaScript Number literals are binary64; syncParticles(copy:true) exports Float32Array coordinates as IEEE-754 binary32.' },
      finalEnergy, finalSeparation, expectedMinimum: { energy: -request.epsilon, separation: 2 ** (1 / 6) * request.sigma },
      xyz: xyzFor(finalCoordinates), coordinates: finalCoordinates,
      provenance: { package: 'lammps.js@1.6.2', sourceCommit: 'c6e5499716c87ba688d60e9b90edbc49d5fb748c', lammpsSourceCommit: '098ffdefa525cabc82272925de02e9884f58c657', engine: 'LAMMPS; GPLv2', forceField: 'unshifted 12/6 Lennard-Jones pair', scope: 'two identical non-periodic sites; analytic check and local minimization only' },
    };
    if (!Object.values(result).every(value => typeof value !== 'number' || Number.isFinite(value))) throw new Error('Result contains a non-finite numeric value.');
    renderGeometry(result.xyz);
    output.textContent = JSON.stringify(result, null, 2);
    setStatus('Calculation completed.', 'completed');
    return result;
  } catch (error) {
    if (token.cancelled) { setStatus('Calculation cancelled.', 'cancelled'); return { state: 'cancelled' }; }
    setStatus(`Calculation failed: ${String(error?.message || error).slice(0, 500)}`, 'failed');
    throw error;
  } finally {
    await disposeToken(token);
    if (active === token) active = null;
    runButton.disabled = false; cancelButton.disabled = true;
  }
}

function parseAndRun(text) {
  let value;
  try { value = JSON.parse(String(text)); }
  catch (error) { setStatus(`Invalid JSON: ${String(error.message).slice(0, 300)}`, 'failed'); throw error; }
  try { return runValidated(validateRequest(value)); }
  catch (error) { setStatus(String(error?.message || error).slice(0, 500), 'failed'); throw error; }
}

function cancel() {
  if (!active) return false;
  active.cancelled = true;
  active.client?.stopRun();
  if (!active.client) active.worker?.terminate();
  setStatus('Cancellation requested; waiting for LAMMPS to stop.', 'cancelling');
  return true;
}

async function runCancelProbe() {
  if (active) throw new Error('A LAMMPS run is already active.');
  const token = { client: null, cancelled: false };
  active = token; runButton.disabled = true; cancelButton.disabled = false; cancelProbeButton.disabled = true;
  setStatus('Starting bounded cancellation probe…', 'running');
  try {
    const startup = newClient(); token.worker = startup.worker;
    token.client = await bounded(startup.ready, 30000, () => { token.client?.dispose(); token.worker?.terminate(); });
    if (token.cancelled) return { state: 'cancelled' };
    const safeScript = engineScript({ initialDistance: 1.5, epsilon: 1, sigma: 1, cutoff: 2.5 }, 'run 500000');
    await bounded(token.client.runScriptAsync(safeScript, async snapshot => {
      setStatus(`Cancellation probe · step ${snapshot.step}`, 'running');
      await new Promise(resolve => setTimeout(resolve, 15));
    }, { every: 1 }), 15000, () => token.client?.stopRun());
    if (!token.cancelled) throw new Error('The long run completed before cancellation was requested.');
    setStatus('Cancellation completed.', 'cancelled');
    return { state: 'cancelled' };
  } catch (error) {
    if (token.cancelled) { setStatus('Cancellation completed.', 'cancelled'); return { state: 'cancelled' }; }
    setStatus(`Cancellation probe failed: ${String(error?.message || error).slice(0, 500)}`, 'failed'); throw error;
  } finally {
    await disposeToken(token);
    if (active === token) active = null;
    runButton.disabled = false; cancelButton.disabled = true; cancelProbeButton.disabled = false;
  }
}

runButton.addEventListener('click', () => { try { void parseAndRun(input.value).catch(() => {}); } catch {} });
cancelButton.addEventListener('click', cancel);
cancelProbeButton.addEventListener('click', () => { void runCancelProbe().catch(() => {}); });
$('#clear').addEventListener('click', () => { cancel(); output.textContent = '{}'; $('#viewer').replaceChildren(); setStatus('Output cleared.', 'cleared'); });
window.LammpsPilot = Object.freeze({ runJson: parseAndRun, cancel, runCancelProbe });
