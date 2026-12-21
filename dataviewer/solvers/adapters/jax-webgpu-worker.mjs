import { prepareJaxSystem } from './jax-webgpu-contract.mjs';

self.addEventListener('message', async ({ data }) => {
  let code = 'JAX_BINDING';
  try {
    const model = prepareJaxSystem(data);
    code = 'JAX_WEBGPU';
    if (!navigator.gpu || !globalThis.GPUComputePassEncoder) throw Error();
    // Count real dispatches in this isolated worker, including lazy realization.
    const proto = GPUComputePassEncoder.prototype, dispatch = proto.dispatchWorkgroups;
    let dispatches = 0;
    proto.dispatchWorkgroups = function(...args) { dispatches++; return dispatch.apply(this, args); };
    code = 'JAX_IMPORT';
    const { numpy: np, init } = await import('./jax-runtime/index.js');
    code = 'JAX_WEBGPU';
    if (!(await init('webgpu')).includes('webgpu')) throw Error();
    const a = np.array(model.matrix.map(r => [...r]), { device: 'webgpu', dtype: np.float32 });
    const b = np.array([...model.rhs], { device: 'webgpu', dtype: np.float32 });
    code = 'JAX_SOLVE';
    const x = np.linalg.solve(a, b);
    if (x.device !== 'webgpu') throw Error();
    const values = Array.from(await x.data());
    x.dispose();
    if (dispatches < 1) throw Error();
    self.postMessage({ type: 'result', result: { solution: values, dispatches, device: 'webgpu' } });
  } catch { self.postMessage({ type: 'error', code }); }
});
