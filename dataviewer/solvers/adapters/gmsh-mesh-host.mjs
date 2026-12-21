import { NativeScheduler, NativeTaskError } from '../../../packages/runner/src/scheduler.ts';
import { prepareGmshMesh, gmshRequestHash, validateGmshMeshResult } from './gmsh-mesh-contract.mjs';
import { validateAdapter } from '../adapter-contract.mjs';

const scheduler = new NativeScheduler({ concurrency: 1, maxQueued: 4 });
let sequence = 0;
export const gmshMeshSnapshot = () => Object.freeze(scheduler.snapshot());
export function runGmshMesh(input, { signal } = {}) {
  let request;
  try { request = prepareGmshMesh(input); } catch (error) { return Promise.reject(error); }
  if (sequence === Number.MAX_SAFE_INTEGER) return Promise.reject(Error('RESOURCE_LIMIT'));
  const id = ++sequence;
  const task = scheduler.scheduleTracked(async active => {
    const hash = await gmshRequestHash(request);
    if (active.aborted) throw new NativeTaskError('CANCELLED', 'Mesh cancelled before worker start.');
    return await new Promise((resolve, reject) => {
      let worker;
      try { worker = new Worker(new URL('./gmsh-mesh-worker.mjs', import.meta.url), { type: 'module' }); }
      catch { scheduler.close(); reject(Error('GMSH_HOST_UNAVAILABLE')); return; }
      const quarantine = () => { scheduler.close(); try { worker.terminate(); } catch {} };
      worker.addEventListener('error', quarantine, { once: true });
      worker.addEventListener('messageerror', quarantine, { once: true });
      let started = false;
      worker.addEventListener('message', ({ data }) => {
        if (data?.id !== id) { quarantine(); return; }
        if (data.type === 'started' && !started) { started = true; return; }
        if (data.type === 'error' && ['GMSH_BINDING', 'GMSH_RUNTIME', 'GMSH_MESH', 'GMSH_RESULT'].includes(data.code)) {
          worker.terminate(); reject(Error(data.code)); return;
        }
        if (!started || data.type !== 'result') { quarantine(); return; }
        let result;
        try { result = validateGmshMeshResult(data.result, request, hash); worker.terminate(); }
        catch { quarantine(); return; }
        resolve(result);
      });
      try { worker.postMessage({ id, request, hash }); } catch { quarantine(); }
    });
  }, { runId: 'gmsh-mesh-' + id, signal, timeoutMs: 90000 });
  return task.result;
}
export const gmshMeshAdapter = validateAdapter(Object.freeze({ id: 'gmsh-unit-cube-mesh',
  evidence: [{ title: 'gmsh-wasm 0.4.0 browser guide', url: 'https://loumalouomega.github.io/GMSH-JS/guide/browser/', checkedAt: '2026-12-21' }],
  run: runGmshMesh }));
