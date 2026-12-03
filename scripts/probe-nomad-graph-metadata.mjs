import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';

// Single credential-free, metadata-only check of NOMAD's documented Graph API.
// It never reads an archive payload or follows redirects. TLS remains native.
assertHostedEnvironment();
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, '0');

const entryId = '1EJK0UuAd17kH1qdaTkAR_ISH9nc';
const endpoint = 'https://nomad-lab.eu/prod/v1/api/v1/graph/query';
const plain = { m_request: { directive: 'plain' } };
const payload = JSON.stringify({ entries: { [entryId]: { archive: { metadata: {
  entry_id: plain, upload_id: plain, mainfile: plain,
} } } } });
const timeoutMs = 20_000;
const maxResponseBytes = 64 * 1024;
const reportPath = path.resolve('.runtime/nomad-graph-metadata-diagnostic.json');
const report = {
  schema: 1,
  state: 'running',
  observedAt: new Date().toISOString(),
  source: { repository: process.env.GITHUB_REPOSITORY, ref: process.env.GITHUB_REF,
    commit: process.env.GITHUB_SHA, workflowRunId: process.env.GITHUB_RUN_ID },
  request: { method: 'POST', host: 'nomad-lab.eu', path: '/prod/v1/api/v1/graph/query',
    entryId, selectedFields: ['metadata.entry_id', 'metadata.upload_id', 'metadata.mainfile'],
    requestBytes: Buffer.byteLength(payload), timeoutMs, maxResponseBytes,
    authorizationHeaderSent: false, archiveOrArrayFieldsRequested: false },
  safety: { tls: 'Node built-in certificate and hostname verification; no TLS overrides',
    redirectPolicy: 'manual; response body is not followed', retries: 0,
    responseContentRetained: false, credentialsUsed: false },
  response: null,
};
function save() {
  mkdirSync(path.dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
}
function boundedString(value, max = 240) {
  return typeof value === 'string' && value.length <= max ? value : null;
}
save();

const controller = new AbortController();
const started = performance.now();
let timedOut = false;
const timer = setTimeout(() => { timedOut = true; controller.abort(new Error('Graph metadata deadline exceeded')); }, timeoutMs);
try {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: payload,
    signal: controller.signal,
    redirect: 'manual',
  });
  report.response = {
    status: response.status,
    headersElapsedMs: Math.round(performance.now() - started),
    headers: Object.fromEntries(['content-type', 'content-length', 'date', 'retry-after', 'location', 'x-request-id']
      .map(name => [name, response.headers.get(name)])),
    bodyBytes: null,
    bodyElapsedMs: null,
    envelope: null,
  };
  save();
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel().catch(() => {});
  } else if (response.ok) {
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Graph response body is missing');
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxResponseBytes) {
        await reader.cancel().catch(() => {});
        throw new Error('Graph metadata response exceeded the 64 KiB limit');
      }
      chunks.push(value);
    }
    report.response.bodyBytes = size;
    report.response.bodyElapsedMs = Math.round(performance.now() - started);
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    const archive = parsed?.entries?.[entryId]?.archive;
    const metadata = archive?.metadata;
    report.response.envelope = {
      shape: archive && metadata ? 'entries[requestedId].archive.metadata' : 'unexpected-or-missing',
      identityMatches: metadata?.entry_id === entryId,
      entryId: boundedString(metadata?.entry_id),
      uploadId: boundedString(metadata?.upload_id),
      mainfile: boundedString(metadata?.mainfile),
      returnedEntryKeys: parsed?.entries && typeof parsed.entries === 'object' ? Object.keys(parsed.entries).slice(0, 5) : [],
      archiveIncluded: Boolean(archive),
      selectedMetadataFieldsOnly: metadata && Object.keys(metadata).every(key => ['entry_id', 'upload_id', 'mainfile'].includes(key)),
    };
  } else {
    await response.body?.cancel().catch(() => {});
  }
  report.state = 'diagnostic-complete';
} catch (error) {
  report.state = 'diagnostic-error';
  report.error = { name: boundedString(error?.name, 80), message: boundedString(error?.message, 300),
    timedOut, elapsedMs: Math.round(performance.now() - started) };
} finally {
  clearTimeout(timer);
  save();
}
