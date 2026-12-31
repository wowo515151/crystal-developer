self.onmessage = async ({ data }) => {
  let gpu, response, actualAdapter, actualDevice, dispatches = 0, submissions = 0, readbacks = 0, deviceLost = false;
  let cleanupStarted = false;
  const restorers = [];
  const fail = code => { throw Object.assign(Error(code), { code }); };
  const track = (prototype, key, count) => {
    const original = prototype?.[key];
    if (typeof original !== 'function') fail('GPUJS_RUNTIME');
    prototype[key] = function (...args) { count(); return original.apply(this, args); };
    restorers.push(() => { prototype[key] = original; });
  };
  const digest = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))].
    map(byte => byte.toString(16).padStart(2, '0')).join('');
  const cleanText = value => typeof value === 'string' ? value.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 96) : '';
  const denseArray = value => Array.isArray(value) && Reflect.ownKeys(value).length === value.length + 1 &&
    Array.from({ length: value.length }, (_, index) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      return Boolean(descriptor && Object.hasOwn(descriptor, 'value') && descriptor.enumerable);
    }).every(Boolean);
  try {
    const rows = data?.rows, coefficients = data?.coefficients, source = data?.source;
    if (!navigator.gpu) fail('GPUJS_UNAVAILABLE');
    if (!denseArray(rows) || rows.length < 1 || rows.length > 2048 || !denseArray(coefficients) || coefficients.length < 1 || coefficients.length > 256 ||
      !rows.every(denseArray) ||
      !rows.every(row => Array.isArray(row) && row.length === coefficients.length && row.every(v => Number.isFinite(v) && Math.abs(v) <= 1e5)) ||
      !coefficients.every(v => Number.isFinite(v) && Math.abs(v) <= 1e5) || !source || source.aoConvention !== 'qh9' ||
      !/^qm9_\d{6}:frame-\d{6}$/.test(source.sampleId || '') || source.moleculeId !== source.sampleId?.slice(0, 10) ||
      !Number.isSafeInteger(source.sourceIndex) || source.sourceIndex < 1 || !/^[a-f0-9]{64}$/.test(source.geometryFrameSHA256 || '') ||
      !/^[a-f0-9]{64}$/.test(source.shardSHA256 || '')) fail('GPUJS_INPUT');
    const selectedAdapters = new WeakSet();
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
    Object.defineProperty(navigator.gpu, 'requestAdapter', {
      configurable: true,
      async value(options) {
        const adapter = await requestIntelAdapter(options);
        if (adapter) selectedAdapters.add(adapter);
        return adapter;
      }
    });
    if (!await navigator.gpu.requestAdapter()) fail('GPUJS_UNAVAILABLE');
    const adapterPrototype = globalThis.GPUAdapter?.prototype;
    if (!adapterPrototype || typeof adapterPrototype.requestDevice !== 'function') fail('GPUJS_RUNTIME');
    const originalRequestDevice = adapterPrototype.requestDevice;
    adapterPrototype.requestDevice = function (...args) {
      if (!selectedAdapters.has(this)) fail('GPUJS_UNAVAILABLE');
      actualAdapter = this;
      return originalRequestDevice.apply(this, args).then(device => { actualDevice = device;
        device.lost.then(info => {
          if (!cleanupStarted || info?.reason !== 'destroyed') deviceLost = true;
        }, () => { deviceLost = true; });
        return device; });
    };
    restorers.push(() => { adapterPrototype.requestDevice = originalRequestDevice; });
    track(GPUComputePassEncoder.prototype, 'dispatchWorkgroups', () => dispatches++);
    track(GPUQueue.prototype, 'submit', () => submissions++);
    track(GPUBuffer.prototype, 'mapAsync', () => readbacks++);
    importScripts(new URL('./gpujs-runtime/gpu-browser.min.js', self.location.href).href);
    if (typeof self.GPU !== 'function') fail('GPUJS_RUNTIME');
    gpu = new self.GPU({ mode: 'webgpu' });
    const kernel = gpu.createKernel(function (aoRows, moCoefficients, aoCount) {
      let value = 0;
      for (let i = 0; i < 256; i++) if (i < aoCount) value += aoRows[this.thread.x][i] * moCoefficients[i];
      return value;
    }).setOutput([rows.length]);
    const values = await kernel(rows, coefficients, coefficients.length);
    if (deviceLost) fail('GPUJS_DEVICE_LOST');
    if (kernel.kernel?.constructor?.mode !== 'webgpu' || !actualAdapter || !actualDevice) fail('GPUJS_FALLBACK');
    if (![dispatches, submissions, readbacks].every(value => Number.isSafeInteger(value) && value > 0)) fail('GPUJS_FALLBACK');
    const requiredBytes = rows.length * coefficients.length * Float32Array.BYTES_PER_ELEMENT + coefficients.length * Float32Array.BYTES_PER_ELEMENT;
    const limits = actualDevice.limits;
    if (!limits || requiredBytes > limits.maxBufferSize || requiredBytes > limits.maxStorageBufferBindingSize) fail('GPUJS_LIMIT');
    const info = actualAdapter.info ?? (typeof actualAdapter.requestAdapterInfo === 'function' ? await actualAdapter.requestAdapterInfo() : null);
    const fallback = info?.isFallbackAdapter ?? actualAdapter.isFallbackAdapter;
    const fallbackAdapterStatus = typeof fallback === 'boolean'
      ? (fallback ? 'reported-fallback' : 'reported-not-fallback') : 'not-exposed';
    const adapter = { vendor: cleanText(info?.vendor), architecture: cleanText(info?.architecture), device: cleanText(info?.device), description: cleanText(info?.description),
      fallbackAdapterStatus };
    const identityFields = [adapter.vendor, adapter.architecture, adapter.device, adapter.description];
    if (!identityFields.some(value => value.length > 0)) fail('GPUJS_DEVICE_IDENTITY_UNAVAILABLE');
    const identityMaterial = [...identityFields, fallbackAdapterStatus].join('\n');
    const deviceIdentitySHA256 = await digest(identityMaterial);
    const lowerIdentity = identityMaterial.toLowerCase();
    const adapterClass = fallbackAdapterStatus === 'reported-fallback' ? 'reported-fallback'
      : /swiftshader|llvmpipe|lavapipe|software|warp|mesa.*soft/.test(lowerIdentity) ? 'software'
      : /nvidia|amd|advanced micro devices|intel|apple|qualcomm|arm|imagination/.test(lowerIdentity)
        ? 'physical-candidate-unverified' : 'unclassified';
    const deviceLimits = Object.fromEntries(['maxBufferSize','maxStorageBufferBindingSize','maxComputeWorkgroupSizeX',
      'maxComputeInvocationsPerWorkgroup','maxComputeWorkgroupsPerDimension'].map(key => [key, Number(limits[key])]));
    if (Object.values(deviceLimits).some(value => !Number.isSafeInteger(value) || value <= 0)) fail('GPUJS_LIMIT');
    const inputSHA256 = await digest(JSON.stringify({ rows, coefficients, source }));
    const valuesArray = Array.from(values);
    if (valuesArray.length !== rows.length || valuesArray.some(value => !Number.isFinite(value) || Math.abs(value) > 3.4e38)) fail('GPUJS_RESULT');
    response = { ok: true, backend: 'webgpu', values: valuesArray, deviceIdentitySHA256, adapter, adapterClass, fallbackAdapterStatus,
      hardwareGainEligible: false, limits: deviceLimits,
      requiredBytes, dispatches, submissions, readbacks, inputSHA256 };
  } catch (error) {
    const codes = ['GPUJS_UNAVAILABLE','GPUJS_INPUT','GPUJS_RUNTIME','GPUJS_FALLBACK','GPUJS_LIMIT','GPUJS_DEVICE_IDENTITY_UNAVAILABLE',
      'GPUJS_DEVICE_LOST','GPUJS_RESULT','GPUJS_COMPUTE'];
    const code = codes.includes(error?.code) ? error.code
      : !actualAdapter && dispatches === 0 && submissions === 0 ? 'GPUJS_UNAVAILABLE' : 'GPUJS_COMPUTE';
    response = { ok: false, code, dispatches, submissions, readbacks };
  } finally {
    for (let i = restorers.length - 1; i >= 0; i--) { try { restorers[i](); } catch {} }
    cleanupStarted = true;
    try { await gpu?.destroy(); response.cleanup = 'completed'; }
    catch { response = { ok: false, code: 'GPUJS_CLEANUP', cleanup: 'unconfirmed', dispatches, submissions, readbacks }; }
  }
  // Adapter lookup, hashing and cleanup all yield after the kernel check.
  // A late loss also overrides an apparent pre-dispatch fallback. An
  // unconfirmed teardown must still quarantine the host's slot.
  if (deviceLost && response.cleanup === 'completed') {
    response = { ok: false, code: 'GPUJS_DEVICE_LOST', cleanup: 'completed', dispatches, submissions, readbacks };
  }
  self.postMessage(response);
};
