const runButton = document.querySelector('#run');
const cancelButton = document.querySelector('#cancel');
const clearButton = document.querySelector('#clear');
const output = document.querySelector('#output');
const TIMEOUT_MS = 60_000;
let worker = null;
let timeout = null;
const cspViolations = [];

document.addEventListener('securitypolicyviolation', event => {
  if (cspViolations.length >= 32) return;
  const blocked = event.blockedURI || '';
  const blockedClass = blocked === 'inline' ? 'inline'
    : blocked === 'eval' ? 'eval'
      : blocked.startsWith('data:') ? 'data'
        : blocked.startsWith('blob:') ? 'blob'
          : blocked.startsWith(window.location.origin) ? 'same-origin' : blocked ? 'other' : 'none';
  cspViolations.push({ effectiveDirective: event.effectiveDirective, disposition: event.disposition, blockedClass });
});
Object.defineProperty(window, '__oclProbeCspViolations', { value: cspViolations });

function finish() {
  if (timeout !== null) clearTimeout(timeout);
  timeout = null;
  worker?.terminate();
  worker = null;
  runButton.disabled = false;
  cancelButton.disabled = true;
}

runButton.addEventListener('click', () => {
  if (worker) return;
  output.textContent = 'Running the fixed two-geometry probe…';
  runButton.disabled = true;
  cancelButton.disabled = false;
  worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module', name: 'ocl-coordinate-reference' });
  worker.addEventListener('message', event => {
    output.textContent = JSON.stringify(event.data, null, 2);
    finish();
  }, { once: true });
  worker.addEventListener('error', () => {
    output.textContent = JSON.stringify({ ok: false, error: 'worker-load-or-runtime-error' });
    finish();
  }, { once: true });
  timeout = setTimeout(() => {
    output.textContent = JSON.stringify({ ok: false, error: 'probe-timeout' });
    finish();
  }, TIMEOUT_MS);
  worker.postMessage({ type: 'run-fixed-probe' });
});

cancelButton.addEventListener('click', () => {
  finish();
  output.textContent = JSON.stringify({ ok: false, state: 'cancelled' });
});

clearButton.addEventListener('click', () => {
  finish();
  output.textContent = 'No probe output.';
});
