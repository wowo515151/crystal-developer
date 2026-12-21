import { authoredOrtGraph, prepareOrtMatrix, ortRequestHash } from './ort-matrix-contract.mjs';

self.addEventListener('message', async ({ data }) => {
  let code = 'ORT_BIND', session, device, adapter, dispatches = 0, workers = 0, workerMessages = 0;
  try {
    const request = prepareOrtMatrix(data.request);
    if (await ortRequestHash(request) !== data.hash) throw Error();
    code = 'ORT_ISOLATION';
    if (!crossOriginIsolated || typeof SharedArrayBuffer !== 'function') throw Error();
    const RealWorker = self.Worker;
    self.Worker = class extends RealWorker {
      constructor(...args) { super(...args); workers++; this.addEventListener('message', () => workerMessages++); }
    };
    if (request.provider === 'webgpu') {
      code = 'ORT_ADAPTER';
      adapter = await navigator.gpu?.requestAdapter();
      if (!adapter) throw Error();
      code = 'ORT_DEVICE';
      const prototype = GPUComputePassEncoder.prototype, dispatch = prototype.dispatchWorkgroups;
      prototype.dispatchWorkgroups = function (...args) { dispatches++; return dispatch.apply(this, args); };
    }
    code = 'ORT_IMPORT';
    const ort = request.provider === 'wasm'
      ? await import('./ort-runtime/ort.wasm.min.mjs')
      : await import('./ort-runtime/ort.webgpu.min.mjs');
    code = 'ORT_FLAGS';
    ort.env.wasm.numThreads = request.provider === 'wasm' ? 2 : 1;
    ort.env.wasm.proxy = false;
    ort.env.wasm.wasmPaths = new URL('./ort-runtime/', import.meta.url).href;
    if (adapter) ort.env.webgpu.adapter = adapter;
    code = 'ORT_SESSION';
    session = await ort.InferenceSession.create(authoredOrtGraph(), {
      executionProviders: [request.provider], graphOptimizationLevel: 'disabled',
      extra: { session: { disable_cpu_ep_fallback: '1' } },
    });
    if (adapter) { code = 'ORT_DEVICE'; device = ort.env.webgpu.device; if (!device) throw Error(); }
    code = 'ORT_TENSOR';
    const feeds = { A: new ort.Tensor('float32', Float32Array.from(request.matrix), [2, 2]),
      I: new ort.Tensor('float32', Float32Array.from([1, 0, 0, 1]), [2, 2]) };
    code = 'ORT_RUN';
    const result = await session.run(feeds);
    code = 'ORT_OUTPUT';
    const y = result.Y;
    if (y.type !== 'float32' || String(y.dims) !== '2,2'
      || !request.matrix.every((n, i) => y.data[i] === n)) throw Error();
    if (request.provider === 'wasm') {
      code = 'ORT_WORKERS'; if (!workers || !workerMessages) throw Error();
    } else {
      code = 'ORT_DISPATCH'; if (!dispatches) throw Error();
    }
    code = 'ORT_RELEASE';
    await session.release(); session = null;
    device?.destroy();
    self.postMessage({ ok: true, hash: data.hash, values: [...y.data], workers, workerMessages, dispatches });
  } catch {
    try { await session?.release(); } catch {}
    try { device?.destroy(); } catch {}
    self.postMessage({ ok: false, code });
  }
}, { once: true });
