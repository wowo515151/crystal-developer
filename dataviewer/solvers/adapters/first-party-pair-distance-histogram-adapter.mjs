import { startBrowserHistogram } from './first-party-pair-distance-histogram-pool.mjs';

const TIMEOUT_MS = 30_000;
function abortError(message, name = 'AbortError') {
  if (typeof DOMException === 'function') return new DOMException(message, name);
  const error = new Error(message); error.name = name; return error;
}

/** Public response may cancel immediately; the pool keeps the computation lease. */
export function runFirstPartyPairDistanceHistogram(input, { signal } = {}) {
  const controller = new AbortController();
  let timedOut = false, task, timer;
  const abort = () => controller.abort();
  if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
  try {
    task = startBrowserHistogram(input, controller.signal);
    timer = setTimeout(() => { timedOut = true; controller.abort(); }, TIMEOUT_MS);
  } catch (error) {
    signal?.removeEventListener('abort', abort);
    return Promise.reject(controller.signal.aborted && error.code === 'CANCELLED'
      ? abortError('Pair-distance histogram run cancelled.') : error);
  }
  return task.result.then(({ normalized }) => normalized, error => {
    if (controller.signal.aborted && error.code === 'CANCELLED') {
      throw timedOut ? abortError('Pair-distance histogram run exceeded its 30 second limit.', 'TimeoutError')
        : abortError('Pair-distance histogram run cancelled.');
    }
    throw error;
  }).finally(() => { clearTimeout(timer); signal?.removeEventListener('abort', abort); });
}
