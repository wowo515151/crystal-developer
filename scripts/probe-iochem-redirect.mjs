import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';

// One public, one-byte range request to learn the ioChem bitstream route. The
// redirect is recorded but never followed; no source payload is accepted.
assertHostedEnvironment();
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.equal(process.env.HOSTED_EXECUTION_AUTHORIZED, 'true');

const itemId = '000010270';
const bitstreamId = '870788fa-6055-4ecc-b24d-bee1b36e7b0e';
const parentUrl = `https://iochem-bd.bsc.es/browse/bitstream/100/7732/3/${itemId}-Density.cube.gz`;
const initialUrl = `https://iochem-bd.bsc.es/browse/bitstreams/${bitstreamId}/download`;
const maxElapsedMs = 15_000;
const evidencePath = path.resolve('dataviewer-evidence/iochem-redirect-diagnostic.json');
const startedAt = new Date().toISOString();
const started = performance.now();
const evidence = {
  schema: 1,
  state: 'running',
  startedAt,
  itemId,
  parentRedirect: { sourceOrigin: new URL(parentUrl).origin, sourcePath: new URL(parentUrl).pathname,
    discoveredOrigin: new URL(initialUrl).origin, discoveredPath: new URL(initialUrl).pathname,
    priorStatus: 301, credentials: 'none', queryPresent: false },
  request: { method: 'GET', initialOrigin: new URL(initialUrl).origin, initialPath: new URL(initialUrl).pathname,
    range: 'bytes=0-0', redirect: 'manual; target not followed', tlsVerification: 'platform default; no override',
    credentials: 'none', responseBody: 'canceled without reading' },
  response: null,
  run: { id: process.env.GITHUB_RUN_ID || null, attempt: process.env.GITHUB_RUN_ATTEMPT || null,
    commit: process.env.GITHUB_SHA || null },
};
function save() {
  mkdirSync(path.dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
}
function safeLocation(raw) {
  if (!raw) return null;
  const target = new URL(raw, initialUrl);
  return { protocol: target.protocol, origin: target.origin, path: target.pathname,
    hasQuery: Boolean(target.search), hasFragment: Boolean(target.hash), hasCredentials: Boolean(target.username || target.password) };
}

save();
try {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), maxElapsedMs);
  let response;
  try {
    response = await fetch(initialUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
      headers: { Range: 'bytes=0-0', Accept: 'application/gzip, application/octet-stream;q=0.9' },
    });
    const location = response.headers.get('location');
    const details = {
      status: response.status,
      responseUrl: { origin: new URL(response.url).origin, path: new URL(response.url).pathname },
      location: safeLocation(location),
      contentType: response.headers.get('content-type'),
      contentLength: response.headers.get('content-length'),
      contentRange: response.headers.get('content-range'),
      acceptRanges: response.headers.get('accept-ranges'),
      elapsedMs: Math.round(performance.now() - started),
      bytesRead: 0,
    };
    evidence.response = details;
    await response.body?.cancel();
    assert.equal(new URL(response.url).href, initialUrl, 'manual redirect diagnostic must not follow the response Location');
    assert.ok(details.elapsedMs <= maxElapsedMs, 'bounded redirect request exceeded its 15-second budget');
    evidence.state = 'completed';
    evidence.finishedAt = new Date().toISOString();
    save();
  } finally {
    clearTimeout(timer);
    if (response?.body) await response.body.cancel().catch(() => {});
  }
} catch (error) {
  evidence.state = 'failed';
  evidence.finishedAt = new Date().toISOString();
  evidence.error = { name: error?.name || 'Error', message: String(error?.message || error).slice(0, 400), elapsedMs: Math.round(performance.now() - started) };
  save();
  throw error;
}
