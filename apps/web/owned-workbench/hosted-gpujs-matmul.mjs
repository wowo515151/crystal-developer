import { getSolver, publicSolverList } from '../../../dataviewer/solvers/registry.mjs';

const check = (ok, code) => { if (!ok) throw Error(code); };
const allowed = new Set(['REGISTRY','PAGE','INVALID','REFERENCE','BINDING','CANCEL','GPUJS_UNAVAILABLE',
  'GPUJS_INPUT','GPUJS_RUNTIME','GPUJS_FALLBACK','GPUJS_RESULT','GPUJS_COMPUTE','GPUJS_CLEANUP','OTHER']);
let code = 'OTHER';
try {
  const id = 'gpujs-webgpu-matmul', options = { enableGpuJsMatmul: true };
  const solver = getSolver(id, options);
  check(!getSolver(id) && solver && publicSolverList(options).some(x => x.id === id), 'REGISTRY');
  for (const input of [{ a: [[1, 2], [3, NaN]], b: [[1, 0], [0, 1]] },
    { a: [[1]], b: [[1]] }, { a: [[1, 2], [3, 4]], b: [[1, 2], [3]] }]) {
    check(await solver.run(input).then(() => false, () => true), 'INVALID');
  }
  const result = await solver.run({ a: [[1, 2], [3, 4]], b: [[5, 6], [7, 8]] });
  // Exact independently calculated integer products for this bounded fixture.
  check(JSON.stringify(result.metrics.map(x => x.value)) === JSON.stringify([19, 22, 43, 50]), 'REFERENCE');
  check(result.provenance.backend === 'webgpu' && result.provenance.cleanup === 'completed' && result.provenance.size === 2
    && ['dispatches','submissions','readbacks'].every(k => result.provenance[k] > 0), 'BINDING');
  const controller = new AbortController();
  const pending = solver.run({ a: [[1, 0], [0, 1]], b: [[1, 0], [0, 1]] }, { signal: controller.signal })
    .then(() => false, error => error.code === 'CANCELLED');
  controller.abort();
  check(await pending, 'CANCEL');
  // Exercise the actual DataViewer page and explicit opt-in, in addition to
  // the direct adapter checks above. The browser still requires WebGPU compute.
  const frame = document.createElement('iframe'); document.body.append(frame);
  const until = async predicate => {
    const deadline = performance.now() + 30000;
    while (performance.now() < deadline) {
      try { if (predicate(frame.contentDocument)) return; } catch {}
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error('PAGE');
  };
  try {
    const page = '/dataviewer/solvers/index.html?solver=' + id;
    frame.src = page;
    await until(doc => doc?.querySelector('#solver-state')?.textContent === 'NOT AVAILABLE');
    check(frame.contentDocument.querySelector('#run-button').disabled, 'PAGE');
    check(frame.contentDocument.querySelector('#gpujs-opt-in')?.getAttribute('href') === '?solver=gpujs-webgpu-matmul&optIn=gpujs-webgpu', 'PAGE');
    frame.contentDocument.querySelector('#gpujs-opt-in').click();
    await until(doc => doc?.querySelector('#solver-title')?.textContent === 'GPU.js \u00b7 WebGPU matrix product'
      && !doc.querySelector('#run-button').disabled);
    const doc = frame.contentDocument, field = doc.querySelector('#input-json');
    field.value = JSON.stringify({ a: [[1, 2], [3, 4]], b: [[5, 6], [7, 8]] });
    field.dispatchEvent(new Event('input', { bubbles: true }));
    doc.querySelector('#run-button').click();
    await until(d => d?.querySelector('#run-status')?.textContent === 'Run completed.');
    const displayed = JSON.parse(doc.querySelector('#raw-output').textContent);
    check(JSON.stringify(displayed.metrics.map(x => x.value)) === JSON.stringify([19, 22, 43, 50])
      && displayed.provenance.backend === 'webgpu' && displayed.provenance.cleanup === 'completed'
      && ['dispatches', 'submissions', 'readbacks'].every(k => displayed.provenance[k] > 0), 'PAGE');
    field.value = JSON.stringify({ a: [[1]], b: [[1]] });
    field.dispatchEvent(new Event('input', { bubbles: true }));
    doc.querySelector('#run-button').click();
    await until(d => d?.querySelector('#run-status')?.textContent.startsWith('Run failed:'));
  } finally { frame.remove(); }
  code = 'PASS';
} catch (error) {
  const candidate = error?.code ?? error?.message;
  code = allowed.has(candidate) ? candidate : 'OTHER';
}
await fetch('/__gpujs_result', { method: 'POST', headers: { 'content-type': 'application/json',
  'x-probe-nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify({ code }) });
