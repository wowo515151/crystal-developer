import { getSolver, publicSolverList } from '../../dataviewer/solvers/registry.mjs';
import { prepareJaxSystem } from '../../dataviewer/solvers/adapters/jax-webgpu-contract.mjs';

const check = (v, c) => { if (!v) throw Error(c); };
const model = { matrix: [[4, 1], [1, 3]], rhs: [1, 2] };
const id = 'jax-js-webgpu-linear';
let code = 'REGISTRY';
try {
  check(getSolver(id) === null && getSolver(id, { enableJaxWebgpu: true })
    && publicSolverList({ enableJaxWebgpu: true }).some(e => e.id === id), code);
  code = 'INVALID';
  for (const input of [
    { matrix: [[1, 2], [2, 4]], rhs: [1, 2] },
    { matrix: [[1, 0], [0, Infinity]], rhs: [1, 2] },
    { matrix: [[1, 0], [0, 1]], rhs: [1, 2], backend: 'cpu' },
  ]) {
    let rejected = false;
    try { prepareJaxSystem(input); } catch { rejected = true; }
    check(rejected, code);
  }
  code = 'GPU_SOLVE';
  const result = await getSolver(id, { enableJaxWebgpu: true }).run(model);
  const metric = label => result.metrics.find(m => m.label === label)?.value;
  code = 'REFERENCE';
  // Exact inverse of the authored 2x2 system gives [1/11, 7/11].
  check(Math.abs(metric('x1') - 1/11) <= 2e-5
    && Math.abs(metric('x2') - 7/11) <= 2e-5
    && metric('Residual infinity norm') <= 4e-5
    && result.provenance.backend === 'webgpu' && result.provenance.dispatches > 0, code);
  code = 'CANCEL';
  const controller = new AbortController(); controller.abort();
  let cancelled = false;
  try { await getSolver(id, { enableJaxWebgpu: true }).run(model, { signal: controller.signal }); }
  catch { cancelled = true; }
  check(cancelled, code);
  code = 'PASS';
} catch (error) {
  // Report only fixed phase labels, never external exception text.
  if (code === 'GPU_SOLVE' && ['JAX_BINDING','JAX_WEBGPU','JAX_IMPORT','JAX_SOLVE','JAX_HOST'].includes(error?.message))
    code = error.message;
}
await fetch('/result', { method: 'POST', headers: { 'content-type': 'application/json',
  'x-probe-nonce': new URL(location.href).searchParams.get('nonce') },
  body: JSON.stringify({ ok: code === 'PASS', code }) });
