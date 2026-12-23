const check = (ok, code) => { if (!ok) throw Error(code); };
const allowed = new Set(['PAGE','WORKER','CANCEL_STATUS','CANCEL_OUTPUT','STALE_STATUS','STALE_OUTPUT','REUSE','RESULT']);
let code = 'OTHER';
const frame = document.createElement('iframe');
const until = async predicate => {
  const deadline = performance.now() + 30000;
  while (performance.now() < deadline) {
    try { if (predicate(frame.contentDocument)) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw Error('PAGE');
};
try {
  document.body.append(frame);
  frame.src = '/dataviewer/solvers/index.html?solver=gpujs-webgpu-matmul&optIn=gpujs-webgpu';
  await until(doc => doc?.querySelector('#solver-title')?.textContent === 'GPU.js \u00b7 WebGPU matrix product'
    && !doc.querySelector('#run-button').disabled);
  const win = frame.contentWindow, doc = frame.contentDocument;
  const field = doc.querySelector('#input-json'), run = doc.querySelector('#run-button');
  const cancel = doc.querySelector('#cancel-button'), status = doc.querySelector('#run-status');
  const raw = doc.querySelector('#raw-output'), exp = doc.querySelector('#export-button');
  const input = value => { field.value = JSON.stringify(value); field.dispatchEvent(new win.Event('input', { bubbles: true })); };
  const identity = [[1,0],[0,1]], first = { a: [[1,2],[3,4]], b: identity };
  const next = { a: [[2,0],[0,-3]], b: identity };
  const NativeWorker = win.Worker;
  let received = 0, terminated = 0, actionError = false;
  win.Worker = class extends NativeWorker {
    constructor(...args) {
      super(...args);
      this.addEventListener('message', ({ data }) => {
        if (!data?.ok || data.cleanup !== 'completed' ||
          !['dispatches','submissions','readbacks'].every(k => Number.isSafeInteger(data[k]) && data[k] > 0)) {
          actionError = true; return;
        }
        received++;
        if (received === 1) cancel.click();
        else if (received === 2) input(next);
      });
    }
    terminate() { terminated++; return super.terminate(); }
  };
  input(first); run.click();
  await until(() => status.textContent === 'Run cancelled.');
  check(received === 1 && terminated === 1 && !actionError, 'WORKER');
  check(!run.disabled && cancel.disabled, 'CANCEL_STATUS');
  check(raw.textContent === '{}' && exp.disabled, 'CANCEL_OUTPUT');
  input(first); run.click();
  await until(() => status.textContent.startsWith('Input changed.') && !run.disabled);
  check(received === 2 && terminated === 2 && !actionError, 'WORKER');
  check(status.textContent === 'Input changed. The previous result was cleared; run the solver for the edited input.', 'STALE_STATUS');
  check(raw.textContent === '{}' && exp.disabled, 'STALE_OUTPUT');
  run.click();
  await until(() => status.textContent === 'Run completed.');
  const result = JSON.parse(raw.textContent);
  check(received === 3 && terminated === 3 && !actionError && !exp.disabled, 'REUSE');
  check(JSON.stringify(result.metrics.map(m => m.value)) === JSON.stringify([2,0,0,-3])
    && result.provenance.backend === 'webgpu' && result.provenance.cleanup === 'completed'
    && result.provenance.reference === 'f32-input-dot-product', 'RESULT');
  code = 'PASS';
} catch (error) {
  code = allowed.has(error?.message) ? error.message : 'OTHER';
} finally { frame.remove(); }
await fetch('/__gpujs_cancel_result', { method: 'POST', headers: { 'content-type': 'application/json',
  'x-probe-nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify({ code }) });
