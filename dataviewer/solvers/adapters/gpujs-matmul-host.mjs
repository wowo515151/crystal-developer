import { NativeScheduler, NativeTaskError } from '../../../packages/runner/src/scheduler.ts';
import { validateAdapter, validateSolverResult } from '../adapter-contract.mjs';

const scheduler = new NativeScheduler({ concurrency: 1, maxQueued: 8 });
let sequence = 0;
function matrix(value, n, limit = 16) {
  if (!Array.isArray(value) || value.length !== n || Reflect.ownKeys(value).length !== n + 1) throw TypeError('Expected a dense square matrix.');
  return Array.from({ length: n }, (_, y) => {
    const row = Object.getOwnPropertyDescriptor(value, String(y));
    if (!row || !Object.hasOwn(row, 'value') || !Array.isArray(row.value) || row.value.length !== n
      || Reflect.ownKeys(row.value).length !== n + 1) throw TypeError('Expected a dense square matrix.');
    return Array.from({ length: n }, (_, x) => {
      const cell = Object.getOwnPropertyDescriptor(row.value, String(x));
      if (!cell || !Object.hasOwn(cell, 'value') || !Number.isFinite(cell.value) || Math.abs(cell.value) > limit) {
        throw TypeError('Matrix entries must be finite and within ±16.');
      }
      return cell.value;
    });
  });
}

// A bounded correctness check, never a compute fallback. Inputs are rounded to
// the GPU's f32 representation. The tolerance covers 2n rounded operations plus
// a small absolute floor for near-zero results and subnormal handling.
export function checkGpuJsMatmulReference(left, right, output) {
  const n = left?.length;
  if (!Number.isInteger(n) || n < 2 || n > 8) throw Error('GPUJS_REFERENCE');
  const a = matrix(left, n), b = matrix(right, n), c = matrix(output, n, 2048);
  const u = 2 ** -24, gamma = (2 * n * u) / (1 - 2 * n * u);
  let maxAbsoluteError = 0;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let expected = 0, magnitude = 0;
    for (let k = 0; k < n; k++) {
      const term = Math.fround(a[y][k]) * Math.fround(b[k][x]);
      expected += term; magnitude += Math.abs(term);
    }
    const error = Math.abs(c[y][x] - expected);
    if (error > 1e-6 + gamma * magnitude) throw Error('GPUJS_REFERENCE');
    maxAbsoluteError = Math.max(maxAbsoluteError, error);
  }
  return maxAbsoluteError;
}

// Validate and snapshot the same bounded input for direct and chain consumers.
export function validateGpuJsMatmulInput(input) {
  if (!input || ![Object.prototype, null].includes(Object.getPrototypeOf(input))
    || Reflect.ownKeys(input).length !== 2) throw TypeError('Expected two matrices.');
  const fields = ['a', 'b'].map(k => Object.getOwnPropertyDescriptor(input, k));
  if (fields.some(f => !f || !Object.hasOwn(f, 'value'))) throw TypeError('Expected two matrices.');
  const n = fields[0].value?.length;
  if (!Number.isInteger(n) || n < 2 || n > 8) throw TypeError('Expected square matrices of size 2–8.');
  return { a: matrix(fields[0].value, n), b: matrix(fields[1].value, n) };
}

export function runGpuJsMatmulProduct(input, { signal } = {}) {
  let a, b, n;
  try {
    ({ a, b } = validateGpuJsMatmulInput(input));
    n = a.length;
  } catch (error) { return Promise.reject(error); }
  if (sequence === Number.MAX_SAFE_INTEGER) return Promise.reject(Error('RESOURCE_LIMIT'));
  return scheduler.scheduleTracked(active => new Promise((resolve, reject) => {
    if (active.aborted) { reject(new NativeTaskError('CANCELLED', 'Matrix product cancelled.')); return; }
    let worker, done = false;
    const finish = (error, result) => {
      if (done) return;
      done = true; active.removeEventListener('abort', abort);
      try { worker?.terminate(); } catch { /* already stopped */ }
      if (error) reject(error); else resolve(result);
    };
    const abort = () => finish(new NativeTaskError('CANCELLED', 'Matrix product cancelled.'));
    try { worker = new Worker(new URL('./gpujs-matmul-worker.js', import.meta.url)); }
    catch { finish(Error('GPUJS_RUNTIME')); return; }
    active.addEventListener('abort', abort, { once: true });
    worker.onerror = () => finish(Error('GPUJS_RUNTIME'));
    worker.onmessageerror = () => finish(Error('GPUJS_RESULT'));
    worker.onmessage = ({ data }) => {
      if (!data?.ok) { finish(Error(['GPUJS_UNAVAILABLE','GPUJS_INPUT','GPUJS_RUNTIME','GPUJS_FALLBACK',
        'GPUJS_RESULT','GPUJS_COMPUTE','GPUJS_CLEANUP'].includes(data?.code) ? data.code : 'GPUJS_RESULT')); return; }
      if (data.cleanup !== 'completed') { finish(Error('GPUJS_CLEANUP')); return; }
      if (![data.dispatches, data.submissions, data.readbacks].every(v => Number.isSafeInteger(v) && v > 0)) {
        finish(Error('GPUJS_FALLBACK')); return;
      }
      try {
        const result = matrix(data.matrix, n, 2048);
        const maxReferenceError = checkGpuJsMatmulReference(a, b, result);
        const provenance = { engine: 'GPU.js', version: '2.24.1', commit: '95c1d6922e8f14f1a9693193c9efe69cfd58dd48',
          backend: 'webgpu', cleanup: 'completed', size: n, dispatches: data.dispatches, submissions: data.submissions,
          readbacks: data.readbacks, reference: 'f32-input-dot-product', referencePolicy: '1e-6+gamma(2n)*sumAbs', maxReferenceError };
        finish(null, { kind: 'bounded-matrix-product@1', dimension: n, shape: [n,n],
          units: 'dimensionless', cells: result, provenance });
      } catch (error) { finish(Error(error?.message === 'GPUJS_REFERENCE' ? 'GPUJS_REFERENCE' : 'GPUJS_RESULT')); }
    };
    try { worker.postMessage({ n, a, b }); } catch { finish(Error('GPUJS_RUNTIME')); }
  }), { runId: 'gpujs-matmul-' + (++sequence), signal, timeoutMs: 30000 }).result;
}
// Preserve the DataViewer presentation contract over the same validated product.
export async function runGpuJsMatmul(input, context = {}) {
  const product = await runGpuJsMatmulProduct(input, context);
  try {
    return validateSolverResult({ summary: 'Bounded WebGPU matrix product checked against an f32-input reference.',
      metrics: product.cells.flatMap((row, y) => row.map((value, x) => ({ label: `C[${y},${x}]`, value, units: 'dimensionless' }))),
      provenance: product.provenance });
  } catch { throw Error('GPUJS_RESULT'); }
}
export const gpuJsMatmulAdapter = validateAdapter(Object.freeze({ id: 'gpujs-webgpu-matmul',
  evidence: [{ title: 'GPU.js 2.24.1 WebGPU compute', url: 'https://github.com/gpujs/gpu.js/tree/95c1d6922e8f14f1a9693193c9efe69cfd58dd48', checkedAt: '2026-12-22' }],
  run: runGpuJsMatmul }));
