import { getSolver, publicSolverList } from '../../../dataviewer/solvers/registry.mjs';

const check = (ok, code) => { if (!ok) throw Error(code); };
const allowed = new Set(['REGISTRY','INVALID','REFERENCE','BINDING','CANCEL','GPUJS_UNAVAILABLE',
  'GPUJS_INPUT','GPUJS_RUNTIME','GPUJS_FALLBACK','GPUJS_RESULT','GPUJS_COMPUTE','OTHER']);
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
  check(result.provenance.backend === 'webgpu' && result.provenance.size === 2
    && ['dispatches','submissions','readbacks'].every(k => result.provenance[k] > 0), 'BINDING');
  const controller = new AbortController();
  const pending = solver.run({ a: [[1, 0], [0, 1]], b: [[1, 0], [0, 1]] }, { signal: controller.signal })
    .then(() => false, error => error.code === 'CANCELLED');
  controller.abort();
  check(await pending, 'CANCEL');
  code = 'PASS';
} catch (error) {
  const candidate = error?.code ?? error?.message;
  code = allowed.has(candidate) ? candidate : 'OTHER';
}
await fetch('/__gpujs_result', { method: 'POST', headers: { 'content-type': 'application/json',
  'x-probe-nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify({ code }) });
