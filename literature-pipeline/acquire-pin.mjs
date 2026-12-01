import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from '../scripts/acquisition.mjs';
import { assertNoRootExtensions } from '../scripts/bootstrap-policy.mjs';
import { publicationFetch } from '../scripts/publication-fetch.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const files = ['literature-pipeline/sources.json', 'literature-pipeline/facts.json', 'literature-pipeline/acquire-pin.mjs', '.github/workflows/literature-pin.yml', 'docs/literature-reference.md'];
const identity = { sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT };
const report = { schema: 1, ...identity, state: 'running', task: 'CD-053-literature-source-pin-proposal', httpRetries: [],
  limitations: ['PDF bytes are opaque, read only in memory on the approved hosted runner, and never uploaded or published.',
    'The publisher rights notice was manually reviewed. PDF signature/content-type/hash checks do not prove copyright ownership or validate every extracted fact.',
    'No source pin is adopted automatically. The parent must approve this exact byte hash before any reference pack is generated.',
    'Facts, reported quantities, derived nominal chemistry and scenario assumptions remain distinct. This step issues no scientific capability or public data-pack update.'] };
const save = () => { mkdirSync('literature-pin-evidence', { recursive: true }); writeFileSync('literature-pin-evidence/report.json', JSON.stringify(report, null, 2) + '\n'); };
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer'); assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch'); assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/);
  assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, '0');
  const source = JSON.parse(readFileSync(files[0], 'utf8')), facts = JSON.parse(readFileSync(files[1], 'utf8'));
  assert.equal(source.schema, 1); assert.equal(facts.schema, 1); assert.equal(source.id, facts.sourceId);
  assert.equal(source.pdfURL, 'https://mdpi-res.com/d_attachment/materials/materials-14-07674/article_deploy/materials-14-07674.pdf');
  assert.equal(source.doi, '10.3390/ma14247674'); assert.equal(source.license, 'CC BY 4.0'); assert.equal(source.licenseURL, 'https://creativecommons.org/licenses/by/4.0/');
  assert.equal(source.acquisition.maximumBytes, 8388608); assert.equal(facts.samples.length, 2); assert.deepEqual(facts.scenarioAssumptions, []);
  report.phase = 'fetch-primary-pdf'; save();
  const response = await publicationFetch(source.pdfURL, 'ma14247674-primary-pdf', retry => { report.httpRetries.push(retry); save(); });
  assert.equal(response.url, source.pdfURL); assert.equal(response.headers.get('content-type')?.split(';')[0].trim().toLowerCase(), 'application/pdf');
  const length = response.headers.get('content-length'); if (length !== null) { assert.match(length, /^[0-9]+$/); assert.ok(Number(length) <= source.acquisition.maximumBytes); }
  assert.ok(response.body); const reader = response.body.getReader(), chunks = []; let bytes = 0;
  try { for (;;) { const next = await reader.read(); if (next.done) break; bytes += next.value.length; assert.ok(bytes <= source.acquisition.maximumBytes); chunks.push(next.value); } }
  finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  const opaque = Buffer.concat(chunks, bytes); assert.ok(bytes > 1024);
  assert.equal(opaque.subarray(0, 5).toString('ascii'), '%PDF-'); assert.ok(opaque.subarray(-2048).includes(Buffer.from('%%EOF')));
  const pdfSHA256 = sha(opaque), retrievedAt = new Date().toISOString(); opaque.fill(0); for (const chunk of chunks) chunk.fill(0);
  report.sourceHashes = Object.fromEntries(files.map(file => [file, sha(readFileSync(file))]));
  const proposal = { schema: 1, ...identity, state: 'proposed-not-adopted', id: source.id,
    source: { url: source.pdfURL, doi: source.doi, sha256: pdfSHA256, bytes, retrievedAt, mediaType: 'application/pdf', acquisition: 'Approved hosted runner; opaque memory-only hash; no retained PDF body.' },
    rights: { license: source.license, licenseURL: source.licenseURL, evidence: source.rightsEvidence },
    facts: { path: files[1], sha256: report.sourceHashes[files[1]], samples: facts.samples.map(sample => ({ id: sample.id, phaseId: sample.phaseId, sourceLabel: sample.sourceLabel })) },
    specificationSHA256: report.sourceHashes[files[0]], adoption: 'Requires exact parent adoption before generation; this proposal is not an active pack or scientific authority.' };
  writeFileSync('literature-pin-evidence/pin-proposal.json', JSON.stringify(proposal, null, 2) + '\n');
  report.pinProposal = { sha256: sha(readFileSync('literature-pin-evidence/pin-proposal.json')), bytes: readFileSync('literature-pin-evidence/pin-proposal.json').length, pdfSHA256, pdfBytes: bytes, samples: facts.samples.length };
  report.state = 'succeeded'; report.phase = 'proposal-only'; save();
} catch (error) {
  report.state = 'failed'; report.failure = { name: ['AssertionError', 'TypeError', 'Error', 'TimeoutError', 'PublicationFetchError'].includes(error?.name) ? error.name : 'UnclassifiedError',
    code: typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(error.code) ? error.code : 'UNCLASSIFIED' };
  if (Number.isSafeInteger(error?.status)) report.failure.httpStatus = error.status;
  save(); process.exitCode = 1;
}
