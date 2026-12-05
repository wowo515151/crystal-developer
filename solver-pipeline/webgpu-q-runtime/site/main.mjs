import { parseRequest, requestAtDistance } from './input.mjs';

const requestField = document.querySelector('#request');
const output = document.querySelector('#output');
const status = document.querySelector('#status');
const geometryLabel = document.querySelector('#geometry-label');
let viewer = null;
let activeWorker = null;
let activeCancel = null;
let sequence = 0;

function showGeometry(request) {
  const parsed = parseRequest(request);
  if (!globalThis.$3Dmol) throw new Error('local 3Dmol renderer did not load');
  if (!viewer) viewer = globalThis.$3Dmol.createViewer(document.querySelector('#viewer'), { backgroundColor: '#0b1119' });
  viewer.removeAllModels();
  viewer.addModel(parsed.xyzText, 'xyz');
  viewer.setStyle({}, { sphere: { radius: 0.34 }, stick: { radius: 0.12 } });
  viewer.zoomTo();
  viewer.render();
  geometryLabel.textContent = `Supplied H₂ coordinates · ${parsed.distanceAngstrom.toFixed(3)} Å · single point only`;
}

function run(request, { timeoutMs = 30000, signal } = {}) {
  parseRequest(request);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000) throw new RangeError('timeoutMs must be within [1000, 60000]');
  if (signal?.aborted) return Promise.reject(new DOMException('calculation cancelled', 'AbortError'));
  activeCancel?.();
  activeWorker?.terminate();
  const worker = new Worker(new URL('./compute-worker.mjs', import.meta.url), { type: 'module', name: 'webgpu-q-cpu' });
  activeWorker = worker;
  const requestId = `wq-${++sequence}`;
  return new Promise((resolve, reject) => {
    const finish = (fn, value) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
      if (activeWorker === worker) activeWorker = null;
      if (activeCancel === onAbort) activeCancel = null;
      fn(value);
    };
    const onAbort = () => finish(reject, new DOMException('calculation cancelled', 'AbortError'));
    activeCancel = onAbort;
    const timer = setTimeout(() => finish(reject, new DOMException('calculation timed out', 'TimeoutError')), timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    worker.addEventListener('message', event => {
      if (event.data?.requestId !== requestId) return;
      if (event.data.error) finish(reject, new Error(event.data.error.message));
      else finish(resolve, event.data.result);
    });
    worker.addEventListener('error', () => finish(reject, new Error('calculation worker failed')), { once: true });
    worker.postMessage({ requestId, request });
  });
}

globalThis.WebgpuQTrial = Object.freeze({ run, requestAtDistance });
requestField.value = JSON.stringify(requestAtDistance(0.735), null, 2);
showGeometry(JSON.parse(requestField.value));

document.querySelector('#run').addEventListener('click', async () => {
  try {
    const request = JSON.parse(requestField.value);
    showGeometry(request);
    status.textContent = 'Running in the same-origin CPU worker…';
    const result = await run(request);
    output.textContent = JSON.stringify(result, null, 2);
    status.textContent = result.converged ? 'Completed; check the private trial evidence for the independent comparison.' : 'SCF did not converge.';
  } catch (error) {
    output.textContent = JSON.stringify({ status: 'error', error: error.message }, null, 2);
    status.textContent = 'Run failed or was cancelled.';
  }
});

document.querySelector('#cancel').addEventListener('click', () => {
  activeCancel?.();
  status.textContent = 'Worker terminated.';
});
