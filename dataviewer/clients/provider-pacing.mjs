import { DataSourceError } from './http.mjs';

// One gate and backoff per supported provider in this module instance.
const providers = new Map([
  ['pubchem', { interval: 350, nextStart: 0, blockedUntil: 0, gate: Promise.resolve(), unavailable: 'Fetch API is unavailable' }],
  ['optimade-cod', { interval: 500, nextStart: 0, blockedUntil: 0, gate: Promise.resolve(), unavailable: 'Fetch API unavailable' }]
]);

function providerDelay(headers, now) {
  const retry = headers?.get('retry-after')?.trim();
  const reset = (headers?.get('ratelimit-reset') ?? headers?.get('x-ratelimit-reset'))?.trim();
  const ceiling = Number.MAX_SAFE_INTEGER - now;
  const bounded = value => Number.isFinite(value) ? Math.max(0, Math.min(ceiling, value)) : ceiling;
  if (retry) {
    if (/^\d+$/u.test(retry)) return bounded(Number(retry) * 1000);
    const date = Date.parse(retry);
    if (Number.isFinite(date)) return bounded(date - now);
  }
  if (reset && /^\d+(?:\.\d+)?$/u.test(reset)) {
    const value = Number(reset);
    return bounded(value >= 1_000_000_000 ? value * 1000 - now : value * 1000);
  }
  return 0;
}

function waitForStart(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

function waitForTurn(ready, signal) {
  if (!signal) return ready;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    ready.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

export function pacedProviderFetch(source, fetchImpl = globalThis.fetch) {
  const state = providers.get(source);
  if (!state) throw new TypeError('Unsupported paced provider.');
  const check = signal => {
    if (signal?.aborted) throw signal.reason;
    const remaining = state.blockedUntil - Date.now();
    if (remaining > 0) throw new DataSourceError(source, 'provider backoff is active',
      { kind: 'rate-limit', retryAfterMs: remaining });
  };
  return async (url, init) => {
    const signal = init?.signal;
    const ready = state.gate.then(async () => {
      check(signal);
      const delay = Math.max(0, state.nextStart - Date.now());
      if (delay) await waitForStart(delay, signal);
      check(signal);
      state.nextStart = Date.now() + state.interval;
    });
    state.gate = ready.catch(() => {});
    await waitForTurn(ready, signal);
    check(signal);
    if (typeof fetchImpl !== 'function') throw new DataSourceError(source, state.unavailable, { kind: 'unavailable' });
    const response = await fetchImpl(url, init);
    if (response.status === 429 || response.status === 503) {
      const now = Date.now(), delay = providerDelay(response.headers, now);
      state.blockedUntil = Math.max(state.blockedUntil, now + Math.max(1000, delay));
    }
    return response;
  };
}
