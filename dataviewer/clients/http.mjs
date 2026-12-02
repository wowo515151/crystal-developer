const DEFAULT_TIMEOUT_MS = 12_000;
const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;

export class DataSourceError extends Error {
  constructor(source, message, { status, cause } = {}) {
    super(`${source}: ${message}`, { cause });
    this.name = 'DataSourceError';
    this.source = source;
    this.status = status;
  }
}

function signalFor(signal, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), timeoutMs);
  const abort = () => controller.abort(signal.reason ?? new DOMException('Request aborted', 'AbortError'));
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  return {
    signal: controller.signal,
    dispose() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    },
  };
}

async function readBounded(response, maxBytes, source) {
  const headerLength = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(headerLength) && headerLength > maxBytes) {
    throw new DataSourceError(source, `response exceeds ${maxBytes} byte limit`);
  }
  if (!response.body?.getReader) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) throw new DataSourceError(source, `response exceeds ${maxBytes} byte limit`);
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new DataSourceError(source, `response exceeds ${maxBytes} byte limit`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock?.();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

export async function boundedFetch(url, {
  source,
  allowedOrigins,
  signal,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxBytes = DEFAULT_MAX_BYTES,
  fetchImpl = globalThis.fetch,
  ...init
}) {
  let parsed;
  try { parsed = new URL(url); } catch { throw new DataSourceError(source, 'invalid request URL'); }
  if (parsed.protocol !== 'https:' || !allowedOrigins.includes(parsed.origin)) {
    throw new DataSourceError(source, 'request host is not allowlisted');
  }
  if (typeof fetchImpl !== 'function') throw new DataSourceError(source, 'Fetch API is unavailable');
  const bounded = signalFor(signal, timeoutMs);
  try {
    const response = await fetchImpl(parsed.href, { ...init, credentials: 'omit', redirect: 'error', signal: bounded.signal });
    if (!response.ok) throw new DataSourceError(source, `HTTP ${response.status}`, { status: response.status });
    const data = await readBounded(response, maxBytes, source);
    return { data, response };
  } catch (error) {
    if (error instanceof DataSourceError) throw error;
    if (bounded.signal.aborted) {
      const reason = bounded.signal.reason;
      throw new DataSourceError(source, reason?.name === 'TimeoutError' ? 'request timed out' : 'request aborted', { cause: reason });
    }
    throw new DataSourceError(source, 'network request failed', { cause: error });
  } finally {
    bounded.dispose();
  }
}

export async function boundedJson(url, options) {
  const { data } = await boundedFetch(url, options);
  try { return JSON.parse(data); }
  catch (error) { throw new DataSourceError(options.source, 'invalid JSON response', { cause: error }); }
}

export function queryText(value, label = 'query', max = 120) {
  if (typeof value !== 'string') throw new TypeError(`${label} must be text`);
  const normalized = value.trim();
  if (!normalized || normalized.length > max || /[\u0000-\u001f\u007f]/u.test(normalized)) {
    throw new TypeError(`${label} must contain 1–${max} printable characters`);
  }
  return normalized;
}
