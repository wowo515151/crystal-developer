import { NativeScheduler, NativeTaskError } from '../../../packages/runner/src/scheduler.ts';
import { validateAdapter } from '../adapter-contract.mjs';
import { prepareHighsLP, highsModelHash, validateHighsLPResult } from './highs-lp-contract.mjs';

// The existing tracked scheduler holds a slot until computation acknowledgment.
const scheduler = new NativeScheduler({ concurrency: 2, maxQueued: 16 });
let sequence = 0;
export const highsLPWorkerSnapshot = () => Object.freeze({ ...scheduler.snapshot(), capacity: 2 });
export function runHighsLP(input, { signal } = {}) {
  let model;
  try { model = prepareHighsLP(input); } catch (error) { return Promise.reject(error); }
  if (sequence === Number.MAX_SAFE_INTEGER) return Promise.reject(Error('RESOURCE_LIMIT'));
  const id = ++sequence;
  const task = scheduler.scheduleTracked(async active => {
    const hash = await highsModelHash(model);
    if (active.aborted) throw new NativeTaskError('CANCELLED', 'HiGHS LP cancelled before worker start.');
    return await new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./highs-lp-worker.mjs', import.meta.url), { type: 'module', name: 'highs-lp-1.16.1' });
      let started = false;
      // A worker failure does not acknowledge completion. Retain the lease.
      const quarantine = () => { worker.terminate(); };
      worker.addEventListener('error', quarantine, { once: true });
      worker.addEventListener('messageerror', quarantine, { once: true });
      worker.addEventListener('message', ({ data }) => {
        if (data?.id !== id) { quarantine(); return; }
        if (data.type === 'started' && !started) { started = true; return; }
        if ((!started && data.type !== 'error') || !['result', 'error'].includes(data.type)) { quarantine(); return; }
        worker.terminate();
        if (data.type === 'error') {
          const codes = ['HIGHS_BINDING', 'HIGHS_ASSET', 'HIGHS_IMPORT', 'HIGHS_INIT', 'HIGHS_SOLVE', 'HIGHS_RESULT'];
          reject(Error(codes.includes(data.code) ? data.code : 'HIGHS_CALCULATION_FAILED')); return;
        }
        try { resolve(validateHighsLPResult(data.result, model, hash)); } catch (error) { reject(error); }
      });
      try { worker.postMessage({ id, model, hash }); } catch { quarantine(); }
    });
  }, { runId: 'highs-lp-' + id, signal, timeoutMs: 30000 });
  return task.result;
}

// Explicit opt-in only. The host must provision the two pinned release assets.
export const highsLPAdapter = validateAdapter(Object.freeze({
  id: 'highs-js-bounded-lp',
  evidence: [{ title: 'HiGHS-JS 1.16.1 release',
    url: 'https://github.com/ERGO-Code/highs-js/releases/tag/v1.16.1', checkedAt: '2026-12-21' }],
  run: runHighsLP,
}));
