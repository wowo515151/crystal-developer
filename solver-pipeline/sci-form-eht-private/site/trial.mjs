import { normalizeResult, parseRequest, requestAt } from './result-contract.mjs';

const $ = selector => document.querySelector(selector);
const status = $('#status');
const output = $('#output');
const metrics = $('#metrics');
const distanceInput = $('#distance');
const kInput = $('#k');
let worker = null;
let readyPromise = null;
let readyTimer = null;
let sequence = 0;
let active = null;
const pending = new Map();

function setStatus(text, kind = '') {
  status.textContent = text;
  status.dataset.kind = kind;
}

function createWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./eht-worker.mjs', import.meta.url), { type: 'module', name: 'sci-form-eht-trial' });
  readyPromise = new Promise((resolve, reject) => {
    readyTimer = setTimeout(() => { readyTimer = null; reject(new Error('worker_initialization_timeout')); }, 20_000);
    worker.addEventListener('message', event => {
      const message = event.data;
      if (message?.type === 'ready') { clearTimeout(readyTimer); readyTimer = null; resolve(); }
      if (message?.type === 'init-error') { clearTimeout(readyTimer); readyTimer = null; reject(new Error('worker_initialization_failed')); }
    }, { once: false });
  });
  worker.addEventListener('message', event => {
    const message = event.data;
    if (!message || !Number.isSafeInteger(message.id)) return;
    const item = pending.get(message.id);
    if (!item) return;
    clearTimeout(item.timer);
    pending.delete(message.id);
    if (active?.id === message.id) active = null;
    if (message.type === 'result') item.resolve(message.result);
    else item.reject(new Error('engine_request_rejected'));
  });
  worker.addEventListener('error', () => failWorker());
  return worker;
}

function failWorker() {
  clearTimeout(readyTimer);
  readyTimer = null;
  for (const [id, item] of pending) {
    clearTimeout(item.timer);
    item.reject(new Error('worker_failed'));
    pending.delete(id);
  }
  worker?.terminate();
  worker = null;
  readyPromise = null;
  clearTimeout(readyTimer);
  readyTimer = null;
  active = null;
}

async function run(request) {
  const input = parseRequest(request);
  if (active) cancel();
  const currentWorker = createWorker();
  const id = ++sequence;
  active = { id };
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const item = pending.get(id);
      if (item) { pending.delete(id); active = null; item.reject(new Error('calculation_timeout')); failWorker(); }
    }, 20_000);
    pending.set(id, { resolve, reject, timer });
    (async () => {
      await readyPromise;
      if (!pending.has(id) || worker !== currentWorker) return;
      currentWorker.postMessage({ type: 'run', id, request: { elementsJson: input.elementsJson, coordsFlatJson: JSON.stringify(input.coordinates), k: input.k, api: input.api } });
    })().catch(() => {
      const item = pending.get(id);
      if (!item) return;
      clearTimeout(item.timer); pending.delete(id); active = null; item.reject(new Error('worker_initialization_failed'));
    });
  });
}

function cancel() {
  if (!worker) return false;
  const items = [...pending.values()];
  pending.clear();
  active = null;
  worker.terminate();
  worker = null;
  readyPromise = null;
  for (const item of items) { clearTimeout(item.timer); item.reject(new Error('calculation_cancelled')); }
  return true;
}

function renderGeometry(distanceAngstrom) {
  const viewer = window.__ehtViewer;
  if (!viewer) throw new Error('viewer_unavailable');
  viewer.removeAllModels();
  viewer.addModel(`2\nH2 ${distanceAngstrom.toFixed(3)} angstrom\nH 0 0 0\nH ${distanceAngstrom.toFixed(6)} 0 0\n`, 'xyz');
  viewer.setStyle({}, { sphere: { radius: 0.28, color: 0xf5f7fa } });
  viewer.zoomTo();
  viewer.render();
  $('#geometry-label').textContent = `Horizontal H₂ at ${distanceAngstrom.toFixed(3)} Å; input geometry is displayed without optimization.`;
}

function showResult(result) {
  const rows = [
    ['HOMO energy', result.homoEV, 'eV'],
    ['LUMO energy', result.lumoEV, 'eV'],
    ['Orbital gap', result.gapEV, 'eV'],
    ['Electron count', result.electronCount, 'electrons'],
    ['Input H–H distance', result.distanceAngstrom, 'Å'],
    ['Wolfsberg–Helmholtz K', result.k, 'dimensionless'],
  ];
  metrics.replaceChildren(...rows.map(([label, value, units]) => {
    const row = document.createElement('tr');
    for (const text of [label, typeof value === 'number' ? value.toPrecision(12) : String(value), units]) {
      const cell = document.createElement('td'); cell.textContent = text; row.append(cell);
    }
    return row;
  }));
  output.textContent = JSON.stringify(result, null, 2);
}

async function runHuman() {
  const request = requestAt(Number(distanceInput.value), Number(kInput.value), 'eht_calculate');
  setStatus('Running the pinned EHT calculation…');
  $('#run').disabled = true; $('#cancel').disabled = false;
  try {
    const result = await run(request);
    renderGeometry(result.distanceAngstrom);
    showResult(result);
    setStatus('Calculation complete.', 'success');
    return result;
  } catch (error) {
    setStatus(error.message === 'calculation_cancelled' ? 'Calculation cancelled.' : 'Calculation failed or input was rejected.', 'error');
    throw error;
  } finally {
    $('#run').disabled = false; $('#cancel').disabled = true;
  }
}

$('#run').addEventListener('click', () => { runHuman().catch(() => {}); });
$('#cancel').addEventListener('click', () => { cancel(); $('#cancel').disabled = true; setStatus('Calculation cancelled.', 'error'); });
$('#clear').addEventListener('click', () => {
  cancel(); output.textContent = '{}'; metrics.innerHTML = '<tr><td colspan="3">No calculation yet.</td></tr>';
  renderGeometry(Number(distanceInput.value)); setStatus('Result cleared.');
});
distanceInput.addEventListener('change', () => {
  const distance = Number(distanceInput.value);
  if (Number.isFinite(distance) && distance >= 0.5 && distance <= 1.5) renderGeometry(distance);
});

const viewer = window.$3Dmol?.createViewer($('#viewer'), { backgroundColor: '#0d1723', antialias: true });
window.__ehtViewer = viewer || null;
if (viewer) { renderGeometry(0.735); setStatus('Ready. The browser worker is created on first calculation.', 'success'); }
else setStatus('3D viewer could not be initialized.', 'error');

window.SciFormEHT = Object.freeze({ runAtDistance: (distance, k = 1.75, api = 'solve_eht') => run(requestAt(distance, k, api)), cancel, clear: () => $('#clear').click() });
