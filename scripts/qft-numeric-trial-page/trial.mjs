const DEFAULT = {
  xyzText: '2\nH2 at 0.735 angstrom\nH 0.000000 0.000000 0.000000\nH 0.000000 0.000000 0.735000',
  charge: 0, multiplicity: 1, basis: 'STO-3G',
};
const status = document.querySelector('#status');
const input = document.querySelector('#input');
const output = document.querySelector('#output');
const metrics = document.querySelector('#metrics');
const runButton = document.querySelector('#run');
const cancelButton = document.querySelector('#cancel');
let active = null;
let sequence = 0;
let viewer = null;

function validateRequest(value) {
  if (typeof value === 'string') {
    if (value.length > 4096) throw new TypeError('JSON input exceeds the 4 KB limit.');
    value = JSON.parse(value);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Request must be a JSON object.');
  const allowed = new Set(['xyzText', 'charge', 'multiplicity', 'basis']);
  if (Object.keys(value).length !== 4 || Object.keys(value).some(key => !allowed.has(key))) throw new TypeError('Request must contain only xyzText, charge, multiplicity, and basis.');
  if (value.charge !== 0 || value.multiplicity !== 1 || value.basis !== 'STO-3G') throw new TypeError('This trial accepts neutral singlet H2 with STO-3G only.');
  if (typeof value.xyzText !== 'string' || value.xyzText.length > 2048) throw new TypeError('XYZ input must be a bounded string.');
  const lines = value.xyzText.replace(/\r\n?/gu, '\n').trim().split('\n');
  if (lines.length !== 4 || lines[0].trim() !== '2') throw new TypeError('XYZ input must contain exactly two hydrogen atoms.');
  const coordinates = lines.slice(2).map(line => {
    const columns = line.trim().split(/\s+/u);
    if (columns.length !== 4 || columns[0] !== 'H') throw new TypeError('Only H2 coordinates are accepted.');
    const xyz = columns.slice(1).map(Number);
    if (!xyz.every(Number.isFinite) || xyz.some(number => Math.abs(number) > 5)) throw new TypeError('Coordinates must be finite and bounded.');
    return xyz;
  });
  const distance = Math.hypot(...coordinates[0].map((value, index) => value - coordinates[1][index]));
  if (distance < 0.5 || distance > 1.5) throw new TypeError('H–H distance must be between 0.5 Å and 1.5 Å.');
  return { xyzText: `${lines[0].trim()}\n${lines[1].slice(0, 120)}\n${lines[2].trim()}\n${lines[3].trim()}`, charge: 0, multiplicity: 1, basis: 'STO-3G', distanceAngstrom: distance };
}
function cancelActive(reason = 'Calculation cancelled.') {
  if (!active) return;
  const previous = active; active = null; clearTimeout(previous.timer); previous.worker.terminate();
  runButton.disabled = false; cancelButton.disabled = true;
  status.dataset.kind = ''; status.textContent = reason.includes('newer') ? 'Replacing the calculation…' : 'Calculation cancelled.';
  previous.reject(new DOMException(reason, 'AbortError'));
}
function renderGeometry(xyzText) {
  if (!viewer) {
    if (!globalThis.$3Dmol?.createViewer) throw new Error('The existing same-origin 3Dmol viewer failed to initialize.');
    viewer = globalThis.$3Dmol.createViewer(document.querySelector('#viewer'), { backgroundColor: '#0d1723', antialias: true });
  }
  viewer.clear(); viewer.addModel(xyzText, 'xyz');
  viewer.setStyle({}, { stick: { radius: 0.11, colorscheme: 'Jmol' }, sphere: { scale: 0.28, colorscheme: 'Jmol' } });
  viewer.zoomTo(); viewer.zoom(2.4, 0); viewer.render();
}
function showResult(result) {
  output.textContent = JSON.stringify(result, null, 2);
  const rows = result.scfScalars.map(item => {
    const row = document.createElement('tr');
    const meaning = item.path === result.identifiedTotalEnergy?.path ? 'RHF total energy (Hartree)' : 'units/meaning not yet identified';
    for (const value of [item.path, String(item.value), meaning]) { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); }
    return row;
  });
  if (!rows.length) { const row = document.createElement('tr'); row.innerHTML = '<td colspan="3">No finite SCF scalar fields were returned.</td>'; rows.push(row); }
  metrics.replaceChildren(...rows); renderGeometry(result.inputGeometry);
}
function run(raw) {
  let request;
  try { request = validateRequest(raw); }
  catch (error) { status.dataset.kind = 'error'; status.textContent = `Input error: ${error.message}`; return Promise.reject(error); }
  cancelActive('Replaced by a newer calculation.');
  const id = ++sequence, worker = new Worker('./qft-worker.js');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (active?.id !== id) return;
      const current = active; active = null; current.worker.terminate();
      runButton.disabled = false; cancelButton.disabled = true;
      status.dataset.kind = 'error'; status.textContent = 'Calculation stopped after the 45 second worker limit.';
      reject(new DOMException('Worker time limit exceeded.', 'TimeoutError'));
    }, 45000);
    active = { id, worker, timer, reject };
    runButton.disabled = true; cancelButton.disabled = false; status.dataset.kind = ''; status.textContent = 'Computing locally in the owned worker…';
    worker.onmessage = event => {
      const message = event.data;
      if (!message || message.id !== id) return;
      if (message.type === 'progress') { status.textContent = `Computing locally… (${message.count} progress callbacks)`; return; }
      const current = active; active = null; clearTimeout(timer); worker.terminate();
      runButton.disabled = false; cancelButton.disabled = true;
      if (message.type === 'error') {
        const detail = `${message.name || 'Error'}: ${message.message || message.category}`.slice(0, 220);
        status.dataset.kind = 'error'; status.textContent = `Calculation error (${message.phase || 'worker'}): ${detail}`;
        reject(new Error(`${message.phase || 'worker'}: ${detail}`)); return;
      }
      showResult(message.result); status.dataset.kind = 'success'; status.textContent = 'Calculation completed in the local worker.';
      resolve(message.result);
    };
    worker.onerror = event => {
      if (active?.id !== id) return;
      active = null; clearTimeout(timer); worker.terminate(); runButton.disabled = false; cancelButton.disabled = true;
      const detail = String(event?.message || 'No worker error message supplied').replace(/[^A-Za-z0-9 _.,:;()/-]/gu, '?').slice(0, 180);
      status.dataset.kind = 'error'; status.textContent = `Worker error (worker-start-or-runtime): ${detail}`; reject(new Error(`worker-start-or-runtime: ${detail}`));
    };
    const workerRequest = { xyzText: request.xyzText, charge: request.charge, multiplicity: request.multiplicity, basis: request.basis };
    worker.postMessage({ type: 'run', id, request: workerRequest });
  });
}

input.value = JSON.stringify(DEFAULT, null, 2);
try { renderGeometry(DEFAULT.xyzText); status.textContent = 'Ready. Fixed example is neutral singlet H2 at 0.735 Å.'; }
catch (error) { status.dataset.kind = 'error'; status.textContent = error.message; }
runButton.addEventListener('click', () => { void run(input.value).catch(() => {}); });
cancelButton.addEventListener('click', () => cancelActive());
window.QFTTrial = Object.freeze({ run: request => run(request) });
window.addEventListener('pagehide', () => { cancelActive('Page closed.'); viewer?.clear(); });
