// Fixed, project-owned kernel. Input data can never supply kernel source.
self.onmessage = async ({ data }) => {
  let gpu, response;
  try {
    if (!navigator.gpu) throw Error('GPUJS_UNAVAILABLE');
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
    if (!await navigator.gpu.requestAdapter()) throw Error('GPUJS_UNAVAILABLE');
    const n = data?.n;
    if (!Number.isInteger(n) || n < 2 || n > 8 || ![data.a, data.b].every(m =>
      Array.isArray(m) && m.length === n && m.every(r => Array.isArray(r) && r.length === n
        && r.every(v => Number.isFinite(v) && Math.abs(v) <= 16)))) throw Error('GPUJS_INPUT');
    importScripts(new URL('./gpujs-runtime/gpu-browser.min.js', self.location.href).href);
    if (typeof self.GPU !== 'function') throw Error('GPUJS_RUNTIME');
    let dispatches = 0, submissions = 0, readbacks = 0;
    const track = (prototype, key, count) => {
      const original = prototype[key];
      prototype[key] = function (...args) { count(); return original.apply(this, args); };
    };
    track(GPUComputePassEncoder.prototype, 'dispatchWorkgroups', () => dispatches++);
    track(GPUQueue.prototype, 'submit', () => submissions++);
    track(GPUBuffer.prototype, 'mapAsync', () => readbacks++);
    gpu = new self.GPU({ mode: 'webgpu' });
    const kernel = gpu.createKernel(function (a, b) {
      let sum = 0;
      for (let i = 0; i < 8; i++) sum += a[this.thread.y][i] * b[i][this.thread.x];
      return sum;
    }).setOutput([8, 8]);
    const pad = matrix => Array.from({ length: 8 }, (_, y) =>
      Array.from({ length: 8 }, (_, x) => y < n && x < n ? matrix[y][x] : 0));
    const values = await kernel(pad(data.a), pad(data.b));
    if (!dispatches || !submissions || !readbacks || kernel.kernel?.constructor?.mode !== 'webgpu') {
      throw Error('GPUJS_FALLBACK');
    }
    const matrix = Array.from({ length: n }, (_, y) => Array.from(values[y]).slice(0, n));
    if (!matrix.every(row => row.every(Number.isFinite))) throw Error('GPUJS_RESULT');
    response = { ok: true, matrix, dispatches, submissions, readbacks };
  } catch (error) {
    const codes = ['GPUJS_UNAVAILABLE', 'GPUJS_INPUT', 'GPUJS_RUNTIME', 'GPUJS_FALLBACK', 'GPUJS_RESULT'];
    response = { ok: false, code: codes.includes(error?.message) ? error.message : 'GPUJS_COMPUTE' };
  } finally {
    try { await gpu?.destroy(); response.cleanup = 'completed'; }
    catch { response = { ok: false, code: 'GPUJS_CLEANUP', cleanup: 'unconfirmed' }; }
  }
  // The host releases its lease only after this cleanup acknowledgement.
  self.postMessage(response);
};
