import { NativeScheduler, NativeTaskError } from '../../../packages/runner/src/scheduler.ts';

const scheduler = new NativeScheduler({ concurrency: 1, maxQueued: 2 });
let sequence = 0, workersStarted = 0, cleanupAcknowledged = 0, awaitingCleanup = 0, quarantined = 0;
const fail = code => { throw Object.assign(Error(code), { code }); };

export function gpuJsQh9OrbitalLifecycleSnapshot() {
  return Object.freeze({ ...scheduler.snapshot(), workersStarted, cleanupAcknowledged, awaitingCleanup, quarantined });
}

function denseArray(value, length) {
  if (!Array.isArray(value) || value.length !== length || Reflect.ownKeys(value).length !== length + 1) return false;
  for (let i = 0; i < length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, String(i));
    if (!d || !Object.hasOwn(d, 'value') || !d.enumerable) return false;
  }
  return true;
}

export function validateGpuJsQh9OrbitalBatch(value) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
      Reflect.ownKeys(value).sort().join(',') !== 'coefficients,rows,source') fail('GPUJS_INPUT');
  const { rows, coefficients, source } = value;
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 2048 || !denseArray(rows, rows.length) || !Array.isArray(coefficients) ||
      coefficients.length < 1 || coefficients.length > 256 || !denseArray(coefficients, coefficients.length) ||
      !source || ![Object.prototype, null].includes(Object.getPrototypeOf(source)) ||
      Reflect.ownKeys(source).sort().join(',') !== 'aoConvention,geometryFrameSHA256,moleculeId,sampleId,shardSHA256,sourceIndex' ||
      source.aoConvention !== 'qh9' || !/^qm9_\d{6}:frame-\d{6}$/.test(source.sampleId) ||
      source.moleculeId !== source.sampleId.slice(0, 10) || !Number.isSafeInteger(source.sourceIndex) || source.sourceIndex < 1 ||
      !/^[a-f0-9]{64}$/.test(source.geometryFrameSHA256) || !/^[a-f0-9]{64}$/.test(source.shardSHA256)) fail('GPUJS_INPUT');
  const n = coefficients.length;
  if (rows.some(row => !denseArray(row, n) || row.some(value => !Number.isFinite(value) || Math.abs(value) > 1e5)) ||
      coefficients.some(value => !Number.isFinite(value) || Math.abs(value) > 1e5)) fail('GPUJS_INPUT');
  return { rows: rows.map(row => [...row]), coefficients: [...coefficients], source: { ...source } };
}

function reference(values, coefficients) {
  const u = 2 ** -24, gamma = (coefficients.length * u) / (1 - coefficients.length * u);
  const expected = [], terms = [];
  for (const row of values) {
    let sum = 0, magnitude = 0;
    for (let i = 0; i < coefficients.length; i++) {
      const term = Math.fround(row[i]) * Math.fround(coefficients[i]);
      sum += term; magnitude += Math.abs(term);
    }
    expected.push(sum); terms.push(magnitude);
  }
  return { expected, terms, gamma };
}

export function checkGpuJsQh9OrbitalReference(rows, coefficients, values) {
  const input = validateGpuJsQh9OrbitalBatch({ rows, coefficients, source: {
    aoConvention: 'qh9', geometryFrameSHA256: '0'.repeat(64), moleculeId: 'qm9_000001',
    sampleId: 'qm9_000001:frame-000001', shardSHA256: '0'.repeat(64), sourceIndex: 1 } });
  if (!denseArray(values, input.rows.length) ||
      values.some(value => !Number.isFinite(value) || Math.abs(value) > 3.4e38)) fail('GPUJS_RESULT');
  const { expected, terms, gamma } = reference(input.rows, input.coefficients);
  let maxAbsoluteError = 0;
  for (let i = 0; i < values.length; i++) {
    const error = Math.abs(values[i] - expected[i]);
    if (error > 1e-6 + gamma * terms[i]) fail('GPUJS_REFERENCE');
    maxAbsoluteError = Math.max(maxAbsoluteError, error);
  }
  return maxAbsoluteError;
}

function cpuFallback(input, reason) {
  const started = performance.now();
  const { expected } = reference(input.rows, input.coefficients);
  const values = expected.map(value => Math.fround(value));
  return { values, receipt: { backend: 'cpu-fallback', fallbackReason: reason,
    deviceIdentitySHA256: null, adapterClass: 'not-used', hardwareGainEligible: false,
    dispatches: 0, submissions: 0, readbacks: 0, maxReferenceError: 0, elapsedMs: performance.now() - started } };
}

/** Fixed GPU.js WebGPU kernel for the stored CAFES-QM9 RHF MO AO contraction. */
export async function projectGpuJsQh9OrbitalBatch(raw, { signal } = {}) {
  const started = performance.now();
  let input;
  try { input = validateGpuJsQh9OrbitalBatch(raw); } catch (error) { return Promise.reject(error); }
  if (signal?.aborted) return Promise.reject(new NativeTaskError('CANCELLED', 'CAFES orbital projection cancelled.'));
  if (typeof Worker !== 'function' || !globalThis.navigator?.gpu)
    return cpuFallback(input, typeof Worker !== 'function' ? 'browser-worker-unavailable' : 'webgpu-api-unavailable');
  if (sequence === Number.MAX_SAFE_INTEGER) return Promise.reject(Object.assign(Error('RESOURCE_LIMIT'), { code: 'RESOURCE_LIMIT' }));
  let notifyFailure;
  const failureNotice = new Promise((_, reject) => { notifyFailure = reject; });
  const tracked = scheduler.scheduleTracked(active => new Promise((resolve, reject) => {
    if (active.aborted) { reject(new NativeTaskError('CANCELLED', 'CAFES orbital projection cancelled.')); return; }
    let worker, cleanupTimer, done = false, waiting = false;
    const detach = () => { active.removeEventListener('abort', onAbort); if (cleanupTimer !== undefined) clearTimeout(cleanupTimer);
      if (waiting) { waiting = false; awaitingCleanup--; } };
    const complete = (error, value) => { if (done) return; done = true; detach(); try { worker?.terminate(); } catch {}
      if (error) reject(error); else resolve(value); };
    const quarantineHost = code => { if (done) return; done = true; detach(); quarantined++;
      try { worker?.terminate(); } catch {} notifyFailure(Object.assign(Error(code), { code })); scheduler.close(); };
    const onAbort = () => { if (!done && !waiting) { waiting = true; awaitingCleanup++;
      cleanupTimer = setTimeout(() => quarantineHost('GPUJS_CLEANUP'), 30000); } };
    try { worker = new Worker(new URL('./gpujs-qh9-orbital-worker.js', import.meta.url)); workersStarted++; }
    catch { complete(null, cpuFallback(input, 'gpu-worker-construction-unavailable')); return; }
    active.addEventListener('abort', onAbort, { once: true });
    worker.onerror = () => quarantineHost('GPUJS_RUNTIME');
    worker.addEventListener('messageerror', () => quarantineHost('GPUJS_RESULT'));
    worker.onmessage = ({ data }) => {
      if (done) return;
      if (!data || data.cleanup !== 'completed' || typeof data.ok !== 'boolean') { quarantineHost('GPUJS_CLEANUP'); return; }
      cleanupAcknowledged++;
      if (active.aborted) { complete(new NativeTaskError('CANCELLED', 'CAFES orbital projection cancelled.')); return; }
      if (!data.ok) {
        if (['GPUJS_UNAVAILABLE','GPUJS_RUNTIME','GPUJS_FALLBACK'].includes(data.code) &&
            data.submissions === 0 && data.dispatches === 0 && data.readbacks === 0) {
          complete(null, cpuFallback(input, data.code.toLowerCase().replaceAll('_','-'))); return;
        }
        complete(Object.assign(Error(['GPUJS_LIMIT','GPUJS_DEVICE_IDENTITY_UNAVAILABLE','GPUJS_DEVICE_LOST',
          'GPUJS_RUNTIME','GPUJS_RESULT','GPUJS_COMPUTE','GPUJS_CLEANUP'].includes(data.code) ? data.code : 'GPUJS_COMPUTE'),
          { code: data.code })); return;
      }
      try {
        if (data.backend !== 'webgpu' || !/^[a-f0-9]{64}$/.test(data.deviceIdentitySHA256) ||
            !['reported-fallback','reported-not-fallback','not-exposed'].includes(data.fallbackAdapterStatus) ||
            !['reported-fallback','software','physical-candidate-unverified','unclassified'].includes(data.adapterClass) ||
            ![data.dispatches, data.submissions, data.readbacks].every(v => Number.isSafeInteger(v) && v > 0)) fail('GPUJS_RESULT');
        const maxReferenceError = checkGpuJsQh9OrbitalReference(input.rows, input.coefficients, data.values);
        complete(null, { values: data.values, receipt: { backend: 'webgpu', deviceIdentitySHA256: data.deviceIdentitySHA256,
          limits: data.limits, dispatches: data.dispatches, submissions: data.submissions,
          readbacks: data.readbacks, maxReferenceError, cleanup: data.cleanup, inputSHA256: data.inputSHA256,
          adapterClass: data.adapterClass, fallbackAdapterStatus: data.fallbackAdapterStatus,
          hardwareGainEligible: false, elapsedMs: performance.now() - started } });
      } catch (error) { complete(Object.assign(Error(error?.code ?? 'GPUJS_RESULT'), { code: error?.code ?? 'GPUJS_RESULT' })); }
    };
    try { worker.postMessage({ rows: input.rows, coefficients: input.coefficients, source: input.source }); }
    catch { quarantineHost('GPUJS_RUNTIME'); }
  }), { runId: 'gpujs-qh9-orbital-' + (++sequence), signal, timeoutMs: 30000 });
  return Promise.race([tracked.result, failureNotice]);
}

export const cafesQh9GpuJsProjector = Object.freeze({ id: 'cafes-qh9-gpujs-projector@1', project: projectGpuJsQh9OrbitalBatch });
