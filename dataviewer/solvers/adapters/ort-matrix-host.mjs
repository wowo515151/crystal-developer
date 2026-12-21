import { NativeScheduler } from '../../../packages/runner/src/scheduler.ts';
import { validateAdapter, validateSolverResult } from '../adapter-contract.mjs';
import { ORT_CODES, prepareOrtMatrix, ortRequestHash } from './ort-matrix-contract.mjs';

const scheduler = new NativeScheduler({ concurrency: 2, maxQueued: 4 });
let sequence = 0;
export function runOrtMatrix(input, { signal } = {}) {
  if (scheduler.snapshot().closed) return Promise.reject(Error('ORT_HOST_UNAVAILABLE'));
  let request;
  try { request = prepareOrtMatrix(input); } catch (e) { return Promise.reject(e); }
  // Only the dated WASM lane passed. The GPU session remains unqualified.
  if (request.provider !== 'wasm') return Promise.reject(Error('ORT_PROVIDER_UNQUALIFIED'));
  if (sequence === Number.MAX_SAFE_INTEGER) return Promise.reject(Error('RESOURCE_LIMIT'));
  const id = ++sequence;
  const task = scheduler.scheduleTracked(async active => {
    const hash = await ortRequestHash(request);
    if (active.aborted) throw Error('ORT_BIND');
    return await new Promise((resolve, reject) => {
      let worker;
      try { worker = new Worker(new URL('./ort-matrix-worker.mjs', import.meta.url), { type: 'module' }); }
      catch { scheduler.close(); reject(Error('ORT_HOST_UNAVAILABLE')); return; }
      const quarantine = () => { scheduler.close(); try { worker.terminate(); } catch {} };
      worker.addEventListener('error', quarantine, { once: true });
      worker.addEventListener('messageerror', quarantine, { once: true });
      worker.addEventListener('message', ({ data }) => {
        if (data?.ok === false && ORT_CODES.includes(data.code)) {
          worker.terminate(); reject(Error(data.code)); return;
        }
        if (data?.ok !== true || data.hash !== hash || !Array.isArray(data.values) || data.values.length !== 4
          || !request.matrix.every((n, i) => data.values[i] === n)
          || ![data.workers, data.workerMessages, data.dispatches].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 1000)
          || (request.provider === 'wasm' ? !data.workers || !data.workerMessages : !data.dispatches)) {
          quarantine(); return;
        }
        const result = validateSolverResult({
          summary: 'ONNX Runtime Web fixed MatMul identity diagnostic.',
          metrics: data.values.map((value, i) => ({ label: 'Y' + i, value, units: 'dimensionless' })),
          provenance: { solver: 'ONNX Runtime Web', version: '1.31.1', provider: request.provider, requestHash: hash,
            requestedThreads: request.provider === 'wasm' ? 2 : 1, nestedWorkers: data.workers,
            workerMessages: data.workerMessages, gpuDispatches: data.dispatches },
        });
        worker.terminate(); resolve(result);
      });
      try { worker.postMessage({ request, hash }); } catch { quarantine(); }
    });
  }, { runId: 'ort-matrix-' + id, signal, timeoutMs: 45000 });
  return task.result.catch(e => { if (scheduler.snapshot().closed) throw Error('ORT_HOST_UNAVAILABLE'); throw e; });
}
export const ortMatrixAdapter = validateAdapter(Object.freeze({
  id: 'onnx-runtime-web-matrix', evidence: [{ title: 'ONNX Runtime Web 1.31.1',
    url: 'https://github.com/microsoft/onnxruntime/tree/v1.31.1/js/web', checkedAt: '2026-12-21' }], run: runOrtMatrix,
}));
