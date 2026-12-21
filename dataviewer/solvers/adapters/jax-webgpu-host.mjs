import { NativeScheduler } from '../../../packages/runner/src/scheduler.ts';
import { validateAdapter } from '../adapter-contract.mjs';
import { prepareJaxSystem, inspectJaxSolution } from './jax-webgpu-contract.mjs';

const scheduler = new NativeScheduler({ concurrency: 2, maxQueued: 16 });
export function runJaxWebgpu(input, { signal } = {}) {
  let model;
  try { model = prepareJaxSystem(input); } catch (e) { return Promise.reject(e); }
  return scheduler.scheduleTracked(async active => {
    if (active.aborted) throw Error('CANCELLED');
    return await new Promise((resolve, reject) => {
      let worker;
      try { worker = new Worker(new URL('./jax-webgpu-worker.mjs', import.meta.url), { type: 'module' }); }
      catch { reject(Error('JAX_HOST')); return; }
      const fault = () => { scheduler.close(); try { worker.terminate(); } catch {} };
      worker.addEventListener('error', fault, { once: true });
      worker.addEventListener('messageerror', fault, { once: true });
      worker.addEventListener('message', ({ data }) => {
        if (data?.type === 'error' && ['JAX_BINDING','JAX_WEBGPU','JAX_IMPORT','JAX_SOLVE'].includes(data.code)) {
          worker.terminate(); reject(Error(data.code)); return;
        }
        try {
          if (data?.type !== 'result') throw Error();
          const result = inspectJaxSolution(data.result, model);
          worker.terminate(); resolve(result);
        } catch { fault(); }
      }, { once: true });
      try { worker.postMessage(model); } catch { fault(); }
    });
  }, { runId: 'jax-webgpu', signal, timeoutMs: 30000 }).result;
}
export const jaxWebgpuAdapter = validateAdapter(Object.freeze({
  id: 'jax-js-webgpu-linear', evidence: [{ title: 'JAX-js 0.1.30 solve',
    url: 'https://jax-js.com/docs/_jax-js/jax/numpy/linalg/solve', checkedAt: '2026-12-21' }],
  run: runJaxWebgpu,
}));
