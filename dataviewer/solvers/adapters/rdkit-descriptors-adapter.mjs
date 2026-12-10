import { validateRDKitDescriptorInput, RDKitDescriptorLimits } from './rdkit-descriptors-contract.mjs';

export function bindRDKitWorkerVersion(url) {
  if (!(url instanceof URL)) throw new TypeError('RDKit worker URL must be a URL object.');
  url.searchParams.set('engine', '2026.9.3');
  return url;
}

export function createRDKitDescriptorRunner({ WorkerConstructor, timeoutMs = RDKitDescriptorLimits.workerRequestDeadlineMs } = {}) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > RDKitDescriptorLimits.workerRequestDeadlineMs) {
    throw new RangeError('RDKit worker timeout must be from 1 to 15000 milliseconds.');
  }
  let active = false;
  return function runRDKitDescriptors(input, { signal } = {}) {
    let checked;
    try { checked = validateRDKitDescriptorInput(input); }
    catch (error) { return Promise.reject(error); }
    if (signal?.aborted) return Promise.reject(new DOMException('Run cancelled.', 'AbortError'));
    if (active) return Promise.reject(new DOMException('An RDKit descriptor request is already active.', 'InvalidStateError'));

    return new Promise((resolve, reject) => {
      active = true;
      const WorkerType = WorkerConstructor ?? globalThis.Worker;
      let worker;
      let settled = false;
      let timer = null;
      const cleanup = () => {
        signal?.removeEventListener('abort', abort);
        if (timer !== null) { clearTimeout(timer); timer = null; }
        try { worker?.terminate(); } catch { /* termination failure cannot keep the request lock held */ }
        active = false;
      };
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        callback(value);
      };
      const abort = () => finish(reject, new DOMException('Run cancelled.', 'AbortError'));
      try {
        if (typeof WorkerType !== 'function') throw new Error('Web Worker support is unavailable.');
        const workerUrl = bindRDKitWorkerVersion(new URL('./rdkit-descriptors-worker.js', import.meta.url));
        worker = new WorkerType(workerUrl, {
          name: 'rdkitjs-structural-descriptors',
        });
        worker.addEventListener('message', event => {
          if (event.data?.ok === true) finish(resolve, event.data.result);
          else finish(reject, new Error(typeof event.data?.error === 'string' ? event.data.error : 'RDKit descriptor worker failed.'));
        }, { once: true });
        worker.addEventListener('error', event => finish(reject, new Error(event.message || 'RDKit descriptor worker failed to load.')), { once: true });
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) { abort(); return; }
        timer = setTimeout(() => finish(reject, new DOMException('RDKit descriptor request exceeded its 15 second limit.', 'TimeoutError')), timeoutMs);
        worker.postMessage({ type: 'calculate', input: { molBlock: checked.molBlock } });
      } catch (error) {
        finish(reject, error instanceof Error ? error : new Error('RDKit descriptor worker request could not be started.'));
      }
    });
  };
}

export const runRDKitDescriptors = createRDKitDescriptorRunner();
