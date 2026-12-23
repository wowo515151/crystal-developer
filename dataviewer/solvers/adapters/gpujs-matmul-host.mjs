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
export function runGpuJsMatmul(input, { signal } = {}) {
  let a, b, n;
  try {
    if (!input || ![Object.prototype, null].includes(Object.getPrototypeOf(input))
      || Reflect.ownKeys(input).length !== 2) throw TypeError('Expected two matrices.');
    const fields = ['a', 'b'].map(k => Object.getOwnPropertyDescriptor(input, k));
    if (fields.some(f => !f || !Object.hasOwn(f, 'value'))) throw TypeError('Expected two matrices.');
    n = fields[0].value?.length;
    if (!Number.isInteger(n) || n < 2 || n > 8) throw TypeError('Expected square matrices of size 2–8.');
    a = matrix(fields[0].value, n); b = matrix(fields[1].value, n);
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
        finish(null, validateSolverResult({ summary: 'Bounded WebGPU matrix product.',
          metrics: result.flatMap((row, y) => row.map((value, x) => ({ label: `C[${y},${x}]`, value, units: 'dimensionless' }))),
          provenance: { engine: 'GPU.js', version: '2.24.1', commit: '95c1d6922e8f14f1a9693193c9efe69cfd58dd48',
            backend: 'webgpu', cleanup: 'completed', size: n, dispatches: data.dispatches, submissions: data.submissions, readbacks: data.readbacks } }));
      } catch { finish(Error('GPUJS_RESULT')); }
    };
    try { worker.postMessage({ n, a, b }); } catch { finish(Error('GPUJS_RUNTIME')); }
  }), { runId: 'gpujs-matmul-' + (++sequence), signal, timeoutMs: 30000 }).result;
}
export const gpuJsMatmulAdapter = validateAdapter(Object.freeze({ id: 'gpujs-webgpu-matmul',
  evidence: [{ title: 'GPU.js 2.24.1 WebGPU compute', url: 'https://github.com/gpujs/gpu.js/tree/95c1d6922e8f14f1a9693193c9efe69cfd58dd48', checkedAt: '2026-12-22' }],
  run: runGpuJsMatmul }));
