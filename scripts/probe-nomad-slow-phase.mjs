import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';

// This is a single read-only timing measurement of the exact first archive
// projection used by the visible client. It neither retries nor saves archive
// content, and it fails closed on redirects, invalid TLS, or oversized bodies.
assertHostedEnvironment();
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, '0', 'TLS verification must remain enabled');

const entryId = '1EJK0UuAd17kH1qdaTkAR_ISH9nc';
const url = `https://nomad-lab.eu/prod/v1/api/v1/entries/${encodeURIComponent(entryId)}/archive/query`;
const body = JSON.stringify({ required: {
  metadata: { entry_id: '*', upload_id: '*', mainfile: '*', license: '*' },
  results: { material: { chemical_formula_descriptive: '*', chemical_formula_reduced: '*', chemical_formula_hill: '*' }, method: { simulation: { program_name: '*' } }, properties: {
    electronic: {
      band_structure_electronic: { segment: '*', energy_fermi: '*' },
      dos_electronic: { energies: '*', total: '*', energy_fermi: '*' },
    },
  } },
} });
const maxBytes = 8 * 1024 * 1024;
const timeoutMs = 60_000;
const evidencePath = path.resolve('.runtime/nomad-slow-phase-diagnostic.json');
const evidence = {
  schema: 1,
  state: 'running',
  observedAt: new Date().toISOString(),
  source: { repository: process.env.GITHUB_REPOSITORY, ref: process.env.GITHUB_REF, commit: process.env.GITHUB_SHA, workflowRunId: process.env.GITHUB_RUN_ID },
  request: { method: 'POST', host: 'nomad-lab.eu', path: new URL(url).pathname, entryId, payloadBytes: Buffer.byteLength(body), limitBytes: maxBytes, timeoutMs,
    projection: 'same current narrow archive-pointer/Fermi projection; no resolve-inplace; no array or scalar payload requested' },
  safety: { tls: 'Node built-in HTTPS verification; NODE_TLS_REJECT_UNAUTHORIZED is not disabled', redirects: 'manual; never followed', retries: 0, retryAfter: 'captured if present; no retry', responseContentSaved: false },
  response: null,
};
function save() {
  mkdirSync(path.dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
}
save();

const controller = new AbortController();
const startedAt = performance.now();
let timerExpired = false;
const timer = setTimeout(() => { timerExpired = true; controller.abort(new Error('single 60-second diagnostic deadline')); }, timeoutMs);
try {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body,
    signal: controller.signal,
    redirect: 'manual',
  });
  const headersAtMs = Math.round(performance.now() - startedAt);
  const retryAfter = response.headers.get('retry-after');
  evidence.response = {
    httpStatus: response.status,
    headersElapsedMs: headersAtMs,
    contentType: response.headers.get('content-type'),
    contentLength: response.headers.get('content-length'),
    date: response.headers.get('date'),
    retryAfter,
    requestId: response.headers.get('x-request-id') ?? response.headers.get('x-nomad-request-id'),
    redirectLocation: response.status >= 300 && response.status < 400 ? response.headers.get('location') : null,
    bodyBytes: null,
    bodyElapsedMs: null,
    entryIdentityMatches: null,
    programName: null,
    reducedFormula: null,
    bandStructureCount: null,
    bandSegmentPointerCount: null,
    dosCount: null,
    dosPointerCount: null,
    bodyDisposition: null,
  };
  save();
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel().catch(() => {});
    evidence.response.bodyDisposition = 'redirect-not-followed';
  } else if (response.body == null) {
    evidence.response.bodyDisposition = 'no-body';
  } else {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    let tooLarge = false;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        tooLarge = true;
        await reader.cancel('diagnostic response byte cap exceeded').catch(() => {});
        break;
      }
      chunks.push(Buffer.from(value));
    }
    evidence.response.bodyBytes = total;
    evidence.response.bodyElapsedMs = Math.round(performance.now() - startedAt) - headersAtMs;
    if (tooLarge) evidence.response.bodyDisposition = 'rejected-over-8-MiB-cap';
    else if (response.status !== 200) evidence.response.bodyDisposition = 'non-200-body-read-bounded-no-retry';
    else {
      try {
        const json = JSON.parse(Buffer.concat(chunks, total).toString('utf8'));
        const archive = json?.data?.archive;
        const initialEntry = json?.data?.entry_id;
        const metadata = archive?.metadata;
        const electronic = archive?.results?.properties?.electronic;
        const bands = Array.isArray(electronic?.band_structure_electronic) ? electronic.band_structure_electronic : [];
        const dos = Array.isArray(electronic?.dos_electronic) ? electronic.dos_electronic : [];
        evidence.response.entryIdentityMatches = initialEntry === entryId && metadata?.entry_id === entryId;
        evidence.response.programName = archive?.results?.method?.simulation?.program_name ?? null;
        evidence.response.reducedFormula = archive?.results?.material?.chemical_formula_reduced ?? null;
        evidence.response.bandStructureCount = bands.length;
        evidence.response.bandSegmentPointerCount = bands.reduce((sum, item) => sum + (Array.isArray(item?.segment) ? item.segment.filter(value => typeof value === 'string' && value.startsWith('#/')).length : 0), 0);
        evidence.response.dosCount = dos.length;
        evidence.response.dosPointerCount = dos.reduce((sum, item) => sum + Number(typeof item?.energies === 'string' && item.energies.startsWith('#/'))
          + (Array.isArray(item?.total) ? item.total.filter(value => typeof value === 'string' && value.startsWith('#/')).length : 0), 0);
        evidence.response.bodyDisposition = 'parsed-in-memory-summary-only';
      } catch (error) {
        evidence.response.bodyDisposition = 'http-200-body-not-valid-json';
        evidence.response.bodyParseError = String(error?.message ?? error).slice(0, 160);
      }
    }
  }
  evidence.state = evidence.response.httpStatus === 200 && evidence.response.entryIdentityMatches === true
    ? 'completed-valid-response'
    : evidence.response.httpStatus === 200 ? 'completed-200-invalid-response' : 'completed-http-response';
} catch (error) {
  evidence.state = timerExpired ? 'aborted-at-60-second-diagnostic-deadline'
    : evidence.response ? 'response-body-read-or-parse-error' : 'request-error-before-response';
  evidence.error = String(error?.message ?? error).slice(0, 300);
  evidence.elapsedMs = Math.round(performance.now() - startedAt);
} finally {
  clearTimeout(timer);
  save();
}
process.stdout.write(`${JSON.stringify({ state: evidence.state, elapsedMs: evidence.response?.headersElapsedMs ?? evidence.elapsedMs ?? null,
  status: evidence.response?.httpStatus ?? null, bodyBytes: evidence.response?.bodyBytes ?? null, evidencePath }, null, 2)}\n`);
