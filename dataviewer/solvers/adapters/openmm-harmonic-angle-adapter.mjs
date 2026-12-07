import { validateOpenMMHarmonicAngleInput, validateOpenMMHarmonicAngleReply } from './openmm-harmonic-angle-contract.mjs';

const TIMEOUT_MS = 30_000;

function dataEnvelope(value, fields) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return false;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== fields.length || keys.some(key => typeof key !== 'string' || !fields.includes(key))) return false;
  return fields.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor && Object.hasOwn(descriptor, 'value') && descriptor.enumerable;
  });
}

export function createOpenMMHarmonicAngleAdapterForTest({ WorkerClass = globalThis.Worker,
  setTimer = globalThis.setTimeout, clearTimer = globalThis.clearTimeout, runLimitMs = TIMEOUT_MS } = {}) {
  if (typeof setTimer !== 'function' || typeof clearTimer !== 'function'
    || !Number.isFinite(runLimitMs) || runLimitMs <= 0 || runLimitMs > TIMEOUT_MS) throw new TypeError('OpenMM harmonic-angle adapter timer configuration is invalid.');
  return Object.freeze({ run(input, { signal } = {}) {
    let request;
    try { request = validateOpenMMHarmonicAngleInput(input); }
    catch (error) { return Promise.reject(error); }
    if (signal?.aborted) return Promise.reject(new DOMException('OpenMM harmonic-angle run cancelled.', 'AbortError'));
    if (typeof WorkerClass !== 'function') return Promise.reject(new Error('OpenMM harmonic-angle mode requires a module Worker.'));
    return new Promise((resolve, reject) => {
      let worker, timer, settled = false;
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimer(timer);
        signal?.removeEventListener('abort', abort);
        try { worker?.terminate(); } catch {}
        callback(value);
      };
      const abort = () => finish(reject, new DOMException('OpenMM harmonic-angle run cancelled.', 'AbortError'));
      try {
        worker = new WorkerClass(new URL('./openmm-harmonic-angle-worker.mjs', import.meta.url), {
          type: 'module', name: 'openmm-explicit-harmonic-angle-reference-v1',
        });
        worker.addEventListener('message', event => {
          const message = event.data;
          // Ignore unrelated request identities without reading accessor values.
          const identity = message && typeof message === 'object' ? Object.getOwnPropertyDescriptor(message, 'requestId') : null;
          if (!identity || !Object.hasOwn(identity, 'value') || identity.value !== 1) return;
          if (dataEnvelope(message, ['type', 'requestId', 'result']) && message.type === 'result') {
            try { finish(resolve, validateOpenMMHarmonicAngleReply(message.result, request)); }
            catch (error) { finish(reject, error); }
          } else if (dataEnvelope(message, ['type', 'requestId', 'message']) && message.type === 'error') {
            finish(reject, new Error(typeof message.message === 'string' ? message.message.slice(0, 320) : 'OpenMM harmonic-angle worker returned an invalid error.'));
          } else finish(reject, new TypeError('OpenMM harmonic-angle worker returned an invalid request envelope.'));
        });
        worker.addEventListener('error', event => finish(reject, new Error(`OpenMM harmonic-angle worker-load failure: ${typeof event.message === 'string' ? event.message.slice(0, 240) : 'unknown error'}`)), { once: true });
        worker.addEventListener('messageerror', () => finish(reject, new Error('OpenMM harmonic-angle worker result could not be decoded.')), { once: true });
        signal?.addEventListener('abort', abort, { once: true });
        timer = setTimer(() => finish(reject, new DOMException('OpenMM harmonic-angle calculation exceeded its 30 second limit.', 'TimeoutError')), runLimitMs);
        if (settled) { clearTimer(timer); return; }
        if (signal?.aborted) abort();
        else worker.postMessage({ type: 'run', requestId: 1, request });
      } catch (error) { finish(reject, error); }
    });
  } });
}

export function runOpenMMHarmonicAngle(input, options) {
  return createOpenMMHarmonicAngleAdapterForTest().run(input, options);
}
