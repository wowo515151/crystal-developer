const DEFAULT_TIMEOUT_MS = 12_000;
const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;

export class DataSourceError extends Error {
  constructor(source, message, { status, kind = 'unknown', cause, retryAfterMs, rateLimit } = {}) {
    super(`${source}: ${message}`, { cause });
    this.name = 'DataSourceError';
    this.source = source;
    this.status = status;
    this.kind = kind;
    this.retryAfterMs = Number.isFinite(retryAfterMs) && retryAfterMs >= 0 ? retryAfterMs : null;
    this.rateLimit = rateLimit ? Object.freeze(rateLimit) : null;
  }
}

function header(headers, name) {
  try { return headers?.get?.(name) ?? null; }
  catch { return null; }
}

function parseRetryAfter(value, now = Date.now()) {
  if (typeof value !== 'string') return null;
  const clean = value.trim();
  if (/^\d+$/u.test(clean)) return Math.min(Number(clean) * 1000, 7 * 24 * 60 * 60 * 1000);
  const date = Date.parse(clean);
  return Number.isFinite(date) ? Math.max(0, Math.min(date - now, 7 * 24 * 60 * 60 * 1000)) : null;
}

function parseRateReset(value, now = Date.now()) {
  if (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/u.test(value.trim())) return null;
  const number = Number(value.trim());
  if (!Number.isFinite(number) || number < 0) return null;
  const delay = number >= 1_000_000_000 ? number * 1000 - now : number * 1000;
  return Math.max(0, Math.min(delay, 7 * 24 * 60 * 60 * 1000));
}

function rateLimitMetadata(headers) {
  const limit = header(headers, 'ratelimit-limit') ?? header(headers, 'x-ratelimit-limit');
  const remaining = header(headers, 'ratelimit-remaining') ?? header(headers, 'x-ratelimit-remaining');
  const reset = header(headers, 'ratelimit-reset') ?? header(headers, 'x-ratelimit-reset');
  const throttling = header(headers, 'x-throttling-control');
  const metadata = {};
  if (limit && /^\d+$/u.test(limit.trim())) metadata.limit = Number(limit);
  if (remaining && /^\d+$/u.test(remaining.trim())) metadata.remaining = Number(remaining);
  if (reset && reset.length <= 80) metadata.reset = reset;
  if (throttling && throttling.length <= 240) metadata.throttlingControl = throttling;
  return Object.keys(metadata).length ? metadata : null;
}

function isPubChemThrottled(headers) {
  const value = header(headers, 'x-throttling-control') ?? '';
  return /request\s+(?:count|time)\s+status:\s*black\b/iu.test(value);
}

function httpError(source, response) {
  const status = Number(response.status);
  const retryAfterMs = parseRetryAfter(header(response.headers, 'retry-after')) ?? parseRateReset(header(response.headers, 'ratelimit-reset') ?? header(response.headers, 'x-ratelimit-reset'));
  const rateLimit = rateLimitMetadata(response.headers);
  let kind = 'http';
  let summary = `HTTP ${status}`;
  if (status === 429 || (source === 'pubchem' && status === 503 && isPubChemThrottled(response.headers))) {
    kind = 'rate-limit';
    summary = `rate limit reached (HTTP ${status}); slow requests before trying again`;
  } else if (status === 503 || status >= 500) {
    kind = 'temporarily-unavailable';
    summary = `service temporarily unavailable (HTTP ${status}); try again later`;
  } else if (status === 401) {
    kind = 'authentication';
    summary = 'authentication required (HTTP 401); this client does not manage API credentials';
  } else if (status === 403) {
    kind = 'access-denied';
    summary = 'access denied (HTTP 403); the provider rejected this request';
  } else if (status === 404) {
    kind = 'not-found';
    summary = 'record or endpoint not found (HTTP 404)';
  }
  if (retryAfterMs != null) summary += `; retry after ${Math.ceil(retryAfterMs / 1000)} seconds`;
  return new DataSourceError(source, summary, { status, kind, retryAfterMs, rateLimit });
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

async function readBounded(response, maxBytes, source, binary) {
  const headerLength = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(headerLength) && headerLength > maxBytes) {
    throw new DataSourceError(source, `response exceeds ${maxBytes} byte limit`, { kind: 'response-too-large' });
  }
  if (!response.body?.getReader) {
    if (binary) throw new DataSourceError(source, 'streaming binary response is unavailable', { kind: 'unavailable' });
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) throw new DataSourceError(source, `response exceeds ${maxBytes} byte limit`, { kind: 'response-too-large' });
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
        throw new DataSourceError(source, `response exceeds ${maxBytes} byte limit`, { kind: 'response-too-large' });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock?.();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return binary ? bytes : new TextDecoder().decode(bytes);
}

async function fetchBounded(url, {
  source,
  allowedOrigins,
  signal,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxBytes = DEFAULT_MAX_BYTES,
  expectedMediaType,
  fetchImpl = globalThis.fetch,
  ...init
}, binary) {
  let parsed;
  try { parsed = new URL(url); } catch { throw new DataSourceError(source, 'invalid request URL', { kind: 'invalid-request' }); }
  if (parsed.protocol !== 'https:' || !allowedOrigins.includes(parsed.origin)) {
    throw new DataSourceError(source, 'request host is not allowlisted', { kind: 'invalid-request' });
  }
  if (typeof fetchImpl !== 'function') throw new DataSourceError(source, 'Fetch API is unavailable', { kind: 'unavailable' });
  const bounded = signalFor(signal, timeoutMs);
  try {
    const response = await fetchImpl(parsed.href, { ...init, credentials: 'omit', redirect: 'error', signal: bounded.signal });
    if (!response.ok) throw httpError(source, response);
    if (expectedMediaType && header(response.headers, 'content-type')?.split(';')[0].trim().toLowerCase() !== expectedMediaType) {
      await response.body?.cancel?.();
      throw new DataSourceError(source, 'unexpected response media type', { kind: 'invalid-response' });
    }
    const data = await readBounded(response, maxBytes, source, binary);
    return { data, response };
  } catch (error) {
    if (error instanceof DataSourceError) throw error;
    if (bounded.signal.aborted) {
      const reason = bounded.signal.reason;
      const timedOut = reason?.name === 'TimeoutError';
      throw new DataSourceError(source, timedOut ? 'request timed out; provider response is slow or unavailable' : 'request aborted', { kind: timedOut ? 'timeout' : 'aborted', cause: reason });
    }
    throw new DataSourceError(source, 'network request failed; connectivity and browser CORS causes cannot be distinguished', { kind: 'network', cause: error });
  } finally {
    bounded.dispose();
  }
}

export function boundedFetch(url, options) { return fetchBounded(url, options, false); }
export function boundedBytes(url, options) { return fetchBounded(url, options, true); }

export async function boundedJson(url, options) {
  const { data } = await boundedFetch(url, options);
  try { return JSON.parse(data); }
  catch (error) { throw new DataSourceError(options.source, 'invalid JSON response', { kind: 'invalid-response', cause: error }); }
}

export function queryText(value, label = 'query', max = 120) {
  if (typeof value !== 'string') throw new TypeError(`${label} must be text`);
  const normalized = value.trim();
  if (!normalized || normalized.length > max || /[\u0000-\u001f\u007f]/u.test(normalized)) {
    throw new TypeError(`${label} must contain 1–${max} printable characters`);
  }
  return normalized;
}
