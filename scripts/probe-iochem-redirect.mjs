import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';

// One bounded public range request, plus at most one request to a canonical
// path returned by the same HTTPS origin. Redirect targets are never followed
// automatically and no response body bytes are read.
assertHostedEnvironment();
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.equal(process.env.HOSTED_EXECUTION_AUTHORIZED, 'true');

const itemId = '000010270';
const sourceOrigin = 'https://iochem-bd.bsc.es';
const sourcePath = `/browse/bitstream/100/7732/5/${itemId}.out.gz`;
const initialUrl = new URL(sourcePath, sourceOrigin).href;
const expectedBytes = 717_603;
const maxElapsedMs = 15_000;
const evidencePath = path.resolve('dataviewer-evidence/iochem-redirect-diagnostic.json');
const startedAt = new Date().toISOString();
const evidence = {
  schema: 1,
  state: 'running',
  startedAt,
  itemId,
  sourceObject: 'Gaussian output; response body not read',
  expectedCompressedBytes: expectedBytes,
  requestPolicy: { method: 'GET', range: 'bytes=0-0', maxRequests: 2,
    redirect: 'manual; no automatic or off-origin follow', tlsVerification: 'platform default; no override',
    credentials: 'none', responseBody: 'canceled without reading', maxSecondsPerRequest: maxElapsedMs / 1000 },
  requests: [],
  run: { id: process.env.GITHUB_RUN_ID || null, attempt: process.env.GITHUB_RUN_ATTEMPT || null,
    commit: process.env.GITHUB_SHA || null },
};
function save() {
  mkdirSync(path.dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
}
function safeLocation(raw, baseUrl) {
  if (!raw) return null;
  const target = new URL(raw, baseUrl);
  return { protocol: target.protocol, origin: target.origin, path: target.pathname,
    hasQuery: Boolean(target.search), hasFragment: Boolean(target.hash), hasCredentials: Boolean(target.username || target.password) };
}
async function readOneByteRange(url, stage) {
  const controller = new AbortController();
  const started = performance.now();
  const timer = setTimeout(() => controller.abort(), maxElapsedMs);
  let response;
  try {
    response = await fetch(url, { method: 'GET', redirect: 'manual', signal: controller.signal,
      headers: { Range: 'bytes=0-0', Accept: 'application/gzip, application/octet-stream;q=0.9', 'Accept-Encoding': 'identity' } });
    const details = {
      stage,
      status: response.status,
      responseUrl: { origin: new URL(response.url).origin, path: new URL(response.url).pathname },
      location: safeLocation(response.headers.get('location'), url),
      contentType: response.headers.get('content-type'),
      contentLength: response.headers.get('content-length'),
      contentRange: response.headers.get('content-range'),
      acceptRanges: response.headers.get('accept-ranges'),
      elapsedMs: Math.round(performance.now() - started),
      bytesRead: 0,
    };
    evidence.requests.push(details);
    await response.body?.cancel();
    assert.equal(new URL(response.url).href, url, `${stage}: manual redirect diagnostic must not follow Location`);
    assert.ok(details.elapsedMs <= maxElapsedMs, `${stage}: bounded request exceeded its 15-second budget`);
    save();
    return details;
  } finally {
    clearTimeout(timer);
    if (response?.body) await response.body.cancel().catch(() => {});
  }
}

save();
try {
  const first = await readOneByteRange(initialUrl, 'legacy-handle-bitstream-path');
  const target = first.location;
  if (target && target.origin === sourceOrigin && target.protocol === 'https:' && !target.hasQuery
    && !target.hasFragment && !target.hasCredentials
    && /^\/browse\/bitstreams\/[a-f0-9-]{36}\/download$/iu.test(target.path)) {
    const canonical = await readOneByteRange(new URL(target.path, sourceOrigin).href, 'provider-returned-same-origin-canonical-bitstream-path');
    if (canonical.status === 206 && canonical.contentRange === `bytes 0-0/${expectedBytes}`) {
      evidence.canonicalRangeVerified = true;
    } else {
      evidence.canonicalRangeVerified = false;
    }
  } else {
    evidence.canonicalRangeVerified = false;
    evidence.canonicalPathFollowPolicy = 'not followed: target was not an HTTPS same-origin path matching the provider-returned bitstream route without query/credentials';
  }
  evidence.state = 'completed';
  evidence.finishedAt = new Date().toISOString();
  save();
} catch (error) {
  evidence.state = 'failed';
  evidence.finishedAt = new Date().toISOString();
  evidence.error = { name: error?.name || 'Error', message: String(error?.message || error).slice(0, 400) };
  save();
  throw error;
}
