import StandaloneWorker from './standalone.worker?worker';
import type { Adapter, Compilation } from './shared';

export async function createAdapter(): Promise<Adapter> {
  const worker = new StandaloneWorker();
  let nextId = 0;
  const pending = new Map<number, { resolve(value: Compilation): void; reject(error: Error): void; timeout: ReturnType<typeof setTimeout> }>();
  let readyResolve: (version: string) => void;
  let readyReject: (error: Error) => void;
  const ready = new Promise<string>((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  const readyTimer = setTimeout(() => readyReject(new Error('Standalone compiler startup timeout')), 60_000);
  worker.onerror = event => {
    clearTimeout(readyTimer);
    const error = new Error(event.message || 'Standalone worker failed');
    readyReject(error);
    for (const item of pending.values()) { clearTimeout(item.timeout); item.reject(error); }
    pending.clear();
  };
  worker.onmessage = event => {
    if (event.data.ready) { clearTimeout(readyTimer); readyResolve(event.data.compilerVersion); return; }
    const item = pending.get(event.data.id);
    if (!item) return;
    pending.delete(event.data.id);
    clearTimeout(item.timeout);
    if (event.data.error) item.reject(new Error(event.data.error));
    else item.resolve(event.data.result);
  };
  const compilerVersion = await ready;
  document.querySelector('#editor')!.textContent = 'Standalone compiler worker. Monaco is not loaded in this mode.';
  return {
    compilerVersion,
    compile(source) {
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        const timeout = setTimeout(() => { pending.delete(id); reject(new Error('Standalone compile timeout')); }, 30_000);
        pending.set(id, { resolve, reject, timeout });
        worker.postMessage({ id, source });
      });
    },
    dispose() {
      worker.terminate();
      for (const item of pending.values()) { clearTimeout(item.timeout); item.reject(new Error('Adapter disposed')); }
      pending.clear();
    }
  };
}
