import { prepareJaxSystem } from './jax-webgpu-contract.mjs';

self.addEventListener('message', async ({ data }) => {
  let code = 'JAX_BINDING';
  try {
    const model = prepareJaxSystem(data);
    code = 'JAX_WEBGPU';
    if (!navigator.gpu || !globalThis.GPUComputePassEncoder) throw Error();
    const requestNativeAdapter = navigator.gpu.requestAdapter.bind(navigator.gpu);
    // Hardware trials use Intel. Hosted SwiftShader is a software control only.
    async function requestIntelAdapter(options = {}) {
      const adapter = await requestNativeAdapter({ ...options, powerPreference: 'low-power' });
      const info = adapter?.info ?? await adapter?.requestAdapterInfo?.();
      const identity = [info?.vendor, info?.architecture, info?.device, info?.description].join(' ');
      const fallback = info?.isFallbackAdapter ?? adapter?.isFallbackAdapter;
      if (/nvidia|geforce|\brtx\b|\bamd\b|advanced micro devices|apple|qualcomm|\barm\b/i.test(identity)) return null;
      // The pinned headless GitHub controls serve software-only fixtures on loopback.
      if (fallback === true && /swiftshader/i.test(identity) && self.location.hostname === '127.0.0.1') return adapter;
      if (fallback !== false || /swiftshader|software|llvmpipe|lavapipe|\bwarp\b/i.test(identity)) return null;
      return /\bintel\b|\b0x8086\b/i.test(identity) ? adapter : null;
    }
    Object.defineProperty(navigator.gpu, 'requestAdapter', { value: requestIntelAdapter, configurable: true });
    if (!await navigator.gpu.requestAdapter()) throw Error();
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
