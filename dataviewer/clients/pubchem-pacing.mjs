import { DataSourceError } from './http.mjs';

let nextStart = 0, blockedUntil = 0, startGate = Promise.resolve();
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
export function pacedPubChemFetch(fetchImpl = globalThis.fetch) {
  return async (url, init) => {
    const ready = startGate.then(async () => {
      if (Date.now() < blockedUntil) throw new DataSourceError('pubchem', 'provider backoff is active',
        { kind: 'rate-limit', retryAfterMs: blockedUntil - Date.now() });
      const delay = Math.max(0, nextStart - Date.now());
      if (delay) await waitForStart(delay, init.signal);
      if (init.signal?.aborted) throw init.signal.reason;
      if (Date.now() < blockedUntil) throw new DataSourceError('pubchem', 'provider backoff is active',
        { kind: 'rate-limit', retryAfterMs: blockedUntil - Date.now() });
      // Shared across all PubChem calls. Keep below the NCBI scripting limit of 3/s.
      nextStart = Date.now() + 350;
    });
    startGate = ready.catch(() => {});
    await ready;
    if (typeof fetchImpl !== 'function') throw new DataSourceError('pubchem', 'Fetch API is unavailable', { kind: 'unavailable' });
    const response = await fetchImpl(url, init);
    if (response.status === 429 || response.status === 503) {
      const now = Date.now(), delay = providerDelay(response.headers, now);
      blockedUntil = Math.max(blockedUntil, now + Math.max(1000, delay));
    }
    return response;
  };
}
