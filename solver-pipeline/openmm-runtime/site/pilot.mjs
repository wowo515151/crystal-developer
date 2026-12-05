import { validateRequest } from './request-contract.mjs';

const $ = selector => document.querySelector(selector);
const requestBox = $('#request'), status = $('#status'), resultBox = $('#result');
const runButton = $('#run'), cancelButton = $('#cancel'), clearButton = $('#clear');
let active = null, generation = 0, viewer = null;

function setStatus(message, state) {
  status.textContent = message;
  status.dataset.state = state;
}

function dispose(token) {
  if (!token) return;
  clearTimeout(token.timer);
  token.worker.onmessage = null;
  token.worker.onerror = null;
  token.worker.terminate();
  if (active === token) active = null;
  runButton.disabled = false;
  cancelButton.disabled = true;
}

function cancel() {
  const token = active;
  if (!token) return false;
  token.cancelled = true;
  generation++;
  dispose(token);
  setStatus('Calculation cancelled; worker terminated.', 'cancelled');
  token.reject(new DOMException('Calculation cancelled.', 'AbortError'));
  return true;
}

function renderGeometry(positions, request) {
  const host = $('#viewer');
  host.replaceChildren();
  viewer = window.$3Dmol.createViewer(host, { backgroundColor: '#0b1119' });
  const xyz = `2\nTwo generic neutral LJ sites; supplied coordinates in angstrom\nAr ${positions[0]} ${positions[1]} ${positions[2]}\nAr ${positions[3]} ${positions[4]} ${positions[5]}\n`;
  viewer.addModel(xyz, 'xyz');
  viewer.setStyle({}, { sphere: { scale: 0.55, colorscheme: 'Jmol' } });
  viewer.addCylinder({ start: { x: positions[0], y: positions[1], z: positions[2] }, end: { x: positions[3], y: positions[4], z: positions[5] }, radius: 0.07, color: '#9caeba' });
  viewer.zoomTo();
  viewer.zoom(1.15);
  viewer.render();
  host.setAttribute('aria-label', `Two-site Lennard-Jones input geometry, separation ${request.separationAngstrom} angstrom`);
}

function run(input) {
  const request = validateRequest(input);
  if (active) throw new Error('A calculation is already active.');
  const token = { generation: ++generation, worker: new Worker(new URL('./openmm-worker.mjs', import.meta.url), { type: 'module', name: 'openmm-lj-pilot' }), cancelled: false, timer: 0, resolve: null, reject: null };
  active = token;
  runButton.disabled = true;
  cancelButton.disabled = false;
  setStatus('Loading the hash-pinned OpenMM WebAssembly runtime…', 'running');
  const promise = new Promise((resolve, reject) => { token.resolve = resolve; token.reject = reject; });
  const current = () => active === token && !token.cancelled && token.generation === generation;
  token.worker.onmessage = event => {
    if (!current()) return;
    const message = event.data;
    if (!message || message.id !== `openmm-${token.generation}`) return;
    if (message.type === 'error') {
      const error = new Error(String(message.message || 'OpenMM calculation failed.').slice(0, 320));
      dispose(token);
      setStatus(`Calculation failed: ${error.message}`, 'failed');
      token.reject(error);
      return;
    }
    if (message.type !== 'result') return;
    const result = message.result;
    const expectedEnergy = result?.expectedEnergyKjMol;
    const rightForce = result?.forcesKjMolNm?.[3];
    if (!Number.isFinite(result?.energyKjMol) || !Number.isFinite(expectedEnergy) || !Number.isFinite(rightForce)) {
      const error = new Error('OpenMM returned incomplete or non-finite energy/force data.');
      dispose(token); setStatus(error.message, 'failed'); token.reject(error); return;
    }
    if (Math.abs(result.energyErrorKjMol) > 1e-7 || Math.abs(result.forceRightXErrorKjMolNm) > 1e-6) {
      const error = new Error('OpenMM result exceeded the analytical LJ energy or force tolerance.');
      dispose(token); setStatus(error.message, 'failed'); token.reject(error); return;
    }
    if (result.positionsAngstrom?.length !== 6 || result.positionsAngstrom.some((value, index) => Math.abs(value - result.inputPositionsAngstrom[index]) > 1e-8)) {
      const error = new Error('OpenMM returned coordinates that differ from the supplied single-point geometry.');
      dispose(token); setStatus(error.message, 'failed'); token.reject(error); return;
    }
    renderGeometry(result.positionsAngstrom, request);
    resultBox.textContent = JSON.stringify(result, null, 2);
    setStatus(`Completed · ${result.openmmVersion} · energy and force match the analytical LJ oracle.`, 'completed');
    dispose(token);
    token.resolve(result);
  };
  token.worker.onerror = event => {
    if (!current()) return;
    const error = new Error(String(event.message || 'OpenMM worker failed.').slice(0, 320));
    dispose(token); setStatus(`Calculation failed: ${error.message}`, 'failed'); token.reject(error);
  };
  token.timer = setTimeout(() => {
    if (!current()) return;
    const error = new Error('Calculation exceeded the 30-second pilot limit.');
    dispose(token); setStatus(error.message, 'failed'); token.reject(error);
  }, 30000);
  token.worker.postMessage({ type: 'run', id: `openmm-${token.generation}`, request });
  return promise;
}

async function runHuman() {
  let input;
  try { input = JSON.parse(requestBox.value); }
  catch (error) { setStatus(`Invalid JSON: ${String(error.message).slice(0, 240)}`, 'failed'); throw error; }
  try { return await run(input); }
  catch (error) { if (error?.name !== 'AbortError') setStatus(`Calculation failed: ${String(error?.message || error).slice(0, 320)}`, 'failed'); throw error; }
}

function clearOutput() {
  cancel();
  generation++;
  resultBox.textContent = '{}';
  $('#viewer').replaceChildren();
  setStatus('Output cleared.', 'cleared');
}

runButton.addEventListener('click', () => { void runHuman().catch(() => {}); });
cancelButton.addEventListener('click', cancel);
clearButton.addEventListener('click', clearOutput);
window.OpenMMPilot = Object.freeze({ run, cancel, clear: clearOutput, validate: validateRequest });
