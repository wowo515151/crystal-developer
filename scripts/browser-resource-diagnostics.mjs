const MAX_URL_LENGTH = 240;
const RESOURCE_TYPES = new Set(['http-error', 'request-failed', 'console-error-location']);

function safeHttpBaseOrigin(baseUrl) {
  const parsed = new URL(baseUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new TypeError('baseUrl must use HTTP or HTTPS');
  return parsed.origin;
}

export function sanitizeDiagnosticUrl(value, baseOrigin) {
  if (typeof value !== 'string' || value.length > 4096) return { scope: 'opaque', value: 'opaque:invalid-url' };
  let parsed;
  try { parsed = new URL(value); } catch { return { scope: 'opaque', value: 'opaque:invalid-url' }; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { scope: 'opaque', value: `opaque:${parsed.protocol.slice(0, 24) || 'unknown'}` };
  }
  if (parsed.origin === baseOrigin) {
    const pathname = parsed.pathname.slice(0, MAX_URL_LENGTH);
    return { scope: 'same-origin', pathname, pathnameTruncated: parsed.pathname.length > MAX_URL_LENGTH };
  }
  return { scope: 'external-origin', origin: parsed.origin };
}

function safeStatus(value) {
  return Number.isInteger(value) && value >= 400 && value <= 599 ? value : null;
}

function safeLine(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function failureCategory(value) {
  const text = typeof value === 'string' ? value.toUpperCase() : '';
  if (/ERR_ABORTED|ERR_CANCELED|ABORTED/u.test(text)) return 'aborted';
  if (/ERR_BLOCKED_BY_CLIENT/u.test(text)) return 'blocked';
  if (/ERR_NAME_NOT_RESOLVED|ERR_DNS/u.test(text)) return 'dns';
  if (/TIMED_OUT|TIMEOUT/u.test(text)) return 'timeout';
  if (/ERR_CONNECTION|CONNECTION/u.test(text)) return 'connection';
  if (/ERR_FAILED|FAILED/u.test(text)) return 'failed';
  return 'unknown';
}

export function createBrowserResourceDiagnostics({ baseUrl, maxSamplesPerKind = 16 } = {}) {
  const baseOrigin = safeHttpBaseOrigin(baseUrl);
  if (!Number.isSafeInteger(maxSamplesPerKind) || maxSamplesPerKind < 0 || maxSamplesPerKind > 16) throw new RangeError('maxSamplesPerKind must be an integer from 0 to 16');
  const counts = { httpErrors: 0, requestFailures: 0, consoleErrors: 0 };
  const samples = [];
  const samplesByKind = { httpErrors: 0, requestFailures: 0, consoleErrors: 0 };
  const sampleOverflow = { httpErrors: 0, requestFailures: 0, consoleErrors: 0 };
  let attachedPageCount = 0;

  function record(type, details, phase) {
    if (!RESOURCE_TYPES.has(type)) return;
    const kind = type === 'http-error' ? 'httpErrors' : type === 'request-failed' ? 'requestFailures' : 'consoleErrors';
    counts[kind]++;
    if (samplesByKind[kind] >= maxSamplesPerKind) { sampleOverflow[kind]++; return; }
    samplesByKind[kind]++;
    samples.push({ type, phaseAtObservation: safePhase(phase), ...details });
  }

  function attachPage(page) {
    attachedPageCount++;
    let phase = 'portal';
    page.on('response', response => {
      const status = safeStatus(response.status());
      if (status !== null) record('http-error', { url: sanitizeDiagnosticUrl(response.url(), baseOrigin), status }, phase);
    });
    page.on('requestfailed', request => {
      const failure = request.failure();
      record('request-failed', { url: sanitizeDiagnosticUrl(request.url(), baseOrigin), failureCategory: failureCategory(failure?.errorText) }, phase);
    });
    page.on('console', message => {
      if (message.type() !== 'error') return;
      const location = message.location() ?? {};
      record('console-error-location', { url: sanitizeDiagnosticUrl(location.url, baseOrigin),
        line: safeLine(location.lineNumber), column: safeLine(location.columnNumber) }, phase);
    });
    return { setPhase(next) { phase = safePhase(next); } };
  }

  function snapshot() {
    return {
      counts: { ...counts },
      sampleLimitPerKind: maxSamplesPerKind,
      maximumSampleRecords: maxSamplesPerKind * 3,
      samples: samples.map(item => ({ ...item, url: { ...item.url } })),
      sampleOverflow: { ...sampleOverflow },
      sampleOverflowTotal: Object.values(sampleOverflow).reduce((sum, count) => sum + count, 0),
      attachedPageCount,
      eventScope: { resourceDiagnostics: 'all-attached-pages', legacyConsoleErrors: 'desktop-page-only',
        requestFailureAndHttpErrorEventsMayReferToTheSameRequest: true },
    };
  }

  return { attachPage, snapshot };
}

function safePhase(value) {
  return ['portal', 'desktop', 'mobile', 'live-sources', 'workbench'].includes(value) ? value : 'unknown';
}
