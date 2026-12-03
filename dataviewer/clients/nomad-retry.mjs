const FIRST_POINTER_TIMEOUT_MS = 30_000;
const RETRY_POINTER_TIMEOUT_MS = 15_000;
const POINTER_BACKOFF_MS = 500;
const DOWNSTREAM_RESERVE_MS = 4_000;

function abortError(signal) {
  return signal?.reason ?? new DOMException('NOMAD request aborted', 'AbortError');
}

function waitAbortably(ms, signal) {
  if (signal?.aborted) return Promise.reject(abortError(signal));
  return new Promise((resolve, reject) => {
    const finish = callback => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      callback();
    };
    const onAbort = () => finish(() => reject(abortError(signal)));
    const timer = setTimeout(() => finish(resolve), ms);
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

/**
 * Run the read-only reference-discovery request, with exactly one abortable
 * retry for its own bounded timeout. `request(timeoutMs)` must issue the same
 * exact endpoint/payload on both calls. Other error classes never retry.
 */
export async function initialPointerQueryWithRetry({ request, signal, remainingMs, wait = waitAbortably,
  isRetryableTimeout, backoffMs = POINTER_BACKOFF_MS, retryTimeoutMs = RETRY_POINTER_TIMEOUT_MS,
  totalTimeoutMs = FIRST_POINTER_TIMEOUT_MS }) {
  const firstBudget = Math.min(totalTimeoutMs, Math.floor(remainingMs()));
  if (signal?.aborted) throw abortError(signal);
  if (firstBudget <= 0) throw new DOMException('NOMAD total load deadline exceeded', 'TimeoutError');
  try {
    return await request(firstBudget);
  } catch (error) {
    if (signal?.aborted || !isRetryableTimeout(error)) throw error;
    const remainingBeforeWait = Math.floor(remainingMs());
    if (remainingBeforeWait <= backoffMs + DOWNSTREAM_RESERVE_MS) throw error;
    await wait(backoffMs, signal);
    if (signal?.aborted) throw abortError(signal);
    const retryBudget = Math.min(retryTimeoutMs, Math.floor(remainingMs()) - DOWNSTREAM_RESERVE_MS);
    if (retryBudget <= 0) throw error;
    return request(retryBudget);
  }
}

/** Divide the remaining hard load budget across phases that still need to run. */
export function timeoutForRemainingPhases(remainingMs, phasesRemaining, phaseCapMs = 30_000) {
  if (!Number.isFinite(remainingMs) || !Number.isInteger(phasesRemaining) || phasesRemaining < 1) return 0;
  return Math.min(phaseCapMs, Math.floor(remainingMs / phasesRemaining));
}
