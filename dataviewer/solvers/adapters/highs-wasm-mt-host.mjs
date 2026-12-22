import { NativeScheduler, NativeTaskError } from '../../../packages/runner/src/scheduler.ts';
import { validateAdapter, validateSolverResult } from '../adapter-contract.mjs';
import { prepareHighsLP, highsModelHash, validateHighsLPResult } from './highs-lp-contract.mjs';

const scheduler = new NativeScheduler({ concurrency: 2, maxQueued: 4 });
const codes = ['HMT_BIND','HMT_ISOLATION','HMT_ASSET','HMT_IMPORT','HMT_INIT','HMT_SOLVE','HMT_RESULT','HMT_RELEASE'];
let sequence = 0;
export function runHighsWasmMT(input, { signal } = {}) {
  if (scheduler.snapshot().closed) return Promise.reject(Error('HMT_HOST_UNAVAILABLE'));
  let model;
  try { model = prepareHighsLP(input); } catch (e) { return Promise.reject(e); }
  if (sequence === Number.MAX_SAFE_INTEGER) return Promise.reject(Error('RESOURCE_LIMIT'));
  const id = ++sequence;
  const task = scheduler.scheduleTracked(async active => {
    const hash = await highsModelHash(model);
    if (active.aborted) throw new NativeTaskError('CANCELLED', 'Cancelled before worker start.');
    return await new Promise((resolve, reject) => {
      let worker;
      try { worker = new Worker(new URL('./highs-wasm-mt-worker.mjs', import.meta.url), { type: 'module' }); }
      catch { scheduler.close(); reject(Error('HMT_HOST_UNAVAILABLE')); return; }
      const fault = () => { scheduler.close(); try { worker.terminate(); } catch {} };
      worker.addEventListener('error', fault, { once: true });
      worker.addEventListener('messageerror', fault, { once: true });
      worker.addEventListener('message', ({ data }) => {
        if (data?.id !== id) { fault(); return; }
        if (data.ok === false && codes.includes(data.code)) { worker.terminate(); reject(Error(data.code)); return; }
        if (data.ok !== true || data.shared !== true || ![data.workers, data.messages]
          .every(n => Number.isSafeInteger(n) && n > 0 && n <= 1000)) { fault(); return; }
        let result;
        try {
          const checked = validateHighsLPResult(data.raw, model, hash);
          result = validateSolverResult({ ...checked, provenance: { solver: 'highs-wasm', version: '2.0.0', modelHash: hash,
            variant: 'mt', requestedThreads: 2, sharedMemoryObserved: true, nestedWorkers: data.workers, workerMessages: data.messages } });
          worker.terminate();
        }
        catch { fault(); return; }
        resolve(result);
      });
      try { worker.postMessage({ id, model, hash }); } catch { fault(); }
    });
  }, { runId: 'highs-wasm-mt-' + id, signal, timeoutMs: 30000 });
  return task.result.catch(e => { if (scheduler.snapshot().closed && !signal?.aborted) throw Error('HMT_HOST_UNAVAILABLE'); throw e; });
}
export const highsWasmMTAdapter = validateAdapter(Object.freeze({ id: 'highs-wasm-mt-lp',
  evidence: [{ title: 'highs-wasm 2.0.0 source',
    url: 'https://github.com/the-aiway/highs-wasm/tree/b76a69ac4e582d4ddff7e1be30548b34f62f905c', checkedAt: '2026-12-22' }],
  run: runHighsWasmMT,
}));
