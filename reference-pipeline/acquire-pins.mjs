import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertHostedEnvironment } from '../scripts/acquisition.mjs';
import { assertNoRootExtensions } from '../scripts/bootstrap-policy.mjs';
import { publicationFetch } from '../scripts/publication-fetch.mjs';

const files = [
  'reference-pipeline/sources.json', 'reference-pipeline/facts.json', 'reference-pipeline/acquire-pins.mjs',
  'docs/r1-reference-extension.md', '.github/workflows/r1-reference-pins.yml',
];
const reviewed = [
  { id: 'reference:alumina-melting:jres071A038', doi: '10.6028/jres.071A.038', maximumBytes: 33554432,
    url: 'https://nvlpubs.nist.gov/nistpubs/jres/71A/jresv71An4p317_A1b.pdf',
    rights: 'US-government-employee-work-and-NIST-technical-series-reprint-grant' },
  { id: 'reference:zno-c4:pharmaceutics14122842', doi: '10.3390/pharmaceutics14122842', maximumBytes: 16777216,
    url: 'https://mdpi-res.com/d_attachment/pharmaceutics/pharmaceutics-14-02842/article_deploy/pharmaceutics-14-02842.pdf',
    rights: 'CC BY 4.0' },
];
const sha = value => createHash('sha256').update(value).digest('hex');
function object(value) { assert.ok(value && typeof value === 'object' && !Array.isArray(value)); }
function boundedText(value, maximum = 2048) { assert.equal(typeof value, 'string'); assert.ok(value.length > 0 && value.length <= maximum); }
function exact(value, keys) { object(value); assert.deepEqual(Object.keys(value).sort(), [...keys].sort()); }

/** Pure metadata review checks. No fetch, dependency or file mutation. */
export function validateSpecifications(sources, facts) {
  exact(sources, ['schema', 'id', 'state', 'reviewedDate', 'sources', 'adoption']);
  assert.equal(sources.schema, 1); assert.equal(sources.id, 'r1-reference-extension-source-candidates');
  assert.equal(sources.state, 'reviewed-source-candidates-not-pinned-or-adopted');
  assert.match(sources.reviewedDate, /^2026-12-01$/);
  assert.ok(Array.isArray(sources.sources)); assert.equal(sources.sources.length, reviewed.length);
  for (const [index, source] of sources.sources.entries()) {
    object(source); const expected = reviewed[index];
    assert.equal(source.id, expected.id); assert.equal(source.doi, expected.doi); assert.equal(source.pdfURL, expected.url);
    const url = new URL(source.pdfURL); assert.equal(url.protocol, 'https:'); assert.equal(url.search + url.hash + url.username + url.password, '');
    assert.equal(source.rights.kind, expected.rights); boundedText(source.rights.policyURL); boundedText(source.rights.attribution);
    assert.ok(Array.isArray(source.authors) && source.authors.length > 0 && source.authors.length <= 16);
    for (const author of source.authors) boundedText(author, 128);
    assert.equal(source.acquisition.maximumBytes, expected.maximumBytes);
    assert.equal(source.acquisition.allowedMediaType, 'application/pdf'); assert.equal(source.acquisition.redirects, 'refused');
  }
  assert.deepEqual(sources.sources[0].rights.articleAuthorCheck.appliesToAuthors, sources.sources[0].authors);
  assert.equal(sources.sources[0].rights.policyURL, 'https://www.nist.gov/open/copyright-fair-use-and-licensing-statements-srd-data-software-and-technical-series-publications');
  assert.equal(sources.sources[1].rights.policyURL, 'https://creativecommons.org/licenses/by/4.0/');
  exact(facts, ['schema', 'state', 'sourceCollectionId', 'records', 'scenarioAssumptions', 'derivedQuantities', 'nativeProducers', 'availability']);
  assert.equal(facts.schema, 1); assert.equal(facts.sourceCollectionId, sources.id);
  assert.equal(facts.state, 'compact-source-facts-pending-byte-pins-and-native-mapping');
  assert.equal(facts.availability, 'unavailable-pending-exact-pins-mapping-and-independent-native-validation');
  assert.deepEqual(facts.scenarioAssumptions, []); assert.deepEqual(facts.derivedQuantities, []); assert.deepEqual(facts.nativeProducers, []);
  assert.ok(Array.isArray(facts.records)); assert.equal(facts.records.length, 2);
  const [alumina, zinc] = facts.records;
  assert.equal(alumina.sourceId, reviewed[0].id); assert.equal(zinc.sourceId, reviewed[1].id);
  assert.equal(alumina.kind, 'condition-qualified-property-reference');
  assert.equal(alumina.reported.value, '2051'); assert.equal(alumina.reported.temperatureScale, 'IPTS-1948');
  assert.equal(alumina.reported.container, 'tungsten'); assert.equal(alumina.reported.environment, 'vacuum');
  assert.equal(alumina.reported.pressure.value, '6.5e-5'); assert.equal(alumina.reported.pressure.unit, 'Torr');
  assert.equal(alumina.uncertainty.kind, 'source-estimated-overall-maximum');
  assert.equal(alumina.uncertainty.minus, '6'); assert.equal(alumina.uncertainty.plus, '6');
  assert.equal(alumina.uncertainty.confidenceLevel, null); assert.equal(alumina.uncertainty.standardDeviation, null);
  assert.equal(zinc.kind, 'reported-process-description-not-executable-producer'); assert.equal(zinc.subject.sourceLabel, 'ZnO_C4');
  assert.equal(zinc.reportedInputs[0].quantity.value, '5.000'); assert.equal(zinc.reportedInputs[0].supplierPurity.assayBasis, 'unknown');
  assert.equal(zinc.reportedInputs[1].name, '1-butanol'); assert.equal(zinc.reportedInputs[1].quantity.value, '50');
  assert.equal(zinc.reportedProcessMetadata[0].temperature.value, '60'); assert.equal(zinc.reportedProcessMetadata[0].elapsed.value, '24');
  assert.equal(zinc.reportedProcessMetadata[1].elapsed.value, '24'); assert.equal(zinc.reportedProcessMetadata[1].temperature.numericValue, null);
  assert.equal(zinc.reportedProcessMetadata[3].repetitions, 3);
  assert.equal(zinc.reportedProcessMetadata[4].temperature.value, '80'); assert.equal(zinc.reportedProcessMetadata[4].elapsed, null);
  assert.equal(zinc.reportedYield.value, '97'); assert.equal(zinc.reportedYield.denominator, 'unknown for this row');
  for (const name of ['conversion', 'recovery', 'acceptance', 'chemicalPurity', 'productMass']) assert.equal(zinc.reportedYield[name], null);
  const footnote = zinc.ambiguities.find(item => item.kind === 'yield-denominator'); assert.ok(footnote);
  assert.equal(footnote.sourceFootnoteQuantity.value, '1.845'); assert.equal(footnote.ZnO_C4Starred, false);
  assert.equal(footnote.appliesToZnO_C4, 'unresolved'); assert.deepEqual(footnote.starredRows, ['ZnO_sC3', 'ZnO_sC4', 'ZnO_tC4']);
  const thermal = zinc.ambiguities.find(item => item.kind === 'thermal-wording'); assert.ok(thermal);
  assert.equal(thermal.methodsTemperature, '60 degC'); assert.equal(thermal.discussionTerm, 'reflux');
  for (const record of facts.records) {
    boundedText(record.id, 200); assert.equal(record.subject.nativePhaseId, null); assert.equal(record.subject.nativeSpecimenId, null);
    assert.ok(Array.isArray(record.locators) && record.locators.length > 0 && record.locators.length <= 16);
  }
  return { sources: sources.sources.length, facts: facts.records.length };
}

async function opaquePDF(source, onRetry) {
  const response = await publicationFetch(source.pdfURL, source.id, onRetry);
  const chunks = [];
  let bytes = 0, opaque, reader;
  try {
    assert.equal(response.url, source.pdfURL);
    assert.equal(response.headers.get('content-type')?.split(';')[0].trim().toLowerCase(), 'application/pdf');
    const contentLength = response.headers.get('content-length');
    if (contentLength !== null) { assert.match(contentLength, /^[0-9]+$/); assert.ok(Number.isSafeInteger(Number(contentLength)) && Number(contentLength) <= source.acquisition.maximumBytes); }
    assert.ok(response.body); reader = response.body.getReader();
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > source.acquisition.maximumBytes) { part.value.fill(0); throw Object.assign(new Error(), { code: 'PDF_BYTE_BOUND' }); }
      chunks.push(part.value);
    }
    assert.ok(bytes > 1024); opaque = Buffer.concat(chunks, bytes);
    assert.match(opaque.subarray(0, 8).toString('ascii'), /^%PDF-[12]\.[0-9]/);
    assert.ok(opaque.subarray(-2048).includes(Buffer.from('%%EOF')));
    return { sha256: sha(opaque), bytes, retrievedAt: new Date().toISOString(), mediaType: 'application/pdf' };
  } finally {
    if (reader) { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    else await response.body?.cancel().catch(() => {});
    opaque?.fill(0); for (const chunk of chunks) chunk.fill(0);
  }
}

export async function main() {
  const identity = { sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA,
    sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT };
  const report = { schema: 1, ...identity, task: 'R1-reference-extension-pin-proposals', state: 'running',
    phase: 'hosted-policy', httpRetries: [], sourceHashes: {}, observed: [],
    limitations: ['No local acquisition; approved disposable hosted Linux runner only. No third-party dependency installation or execution.',
      'PDF bytes are opaque and memory-only; never interpreted, written to disk, uploaded or published.',
      'Rights and fact locators were manually reviewed. Signature/hash/media checks do not prove authorship, rights or scientific interpretation.',
      'No pin adoption, active pack, native phase/specimen mapping, recipe, conditional yield, price scenario or executable producer is created.',
      'NIST employee-work/foreign-rights/third-party caveats and article-specific MDPI CC BY4 attribution remain explicit.'] };
  const save = () => {
    const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 1048576);
    mkdirSync('r1-reference-pin-evidence', { recursive: true }); writeFileSync('r1-reference-pin-evidence/report.json', text);
  };
  try {
    assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
    assert.equal(process.argv.length, 2); assert.equal(process.version, 'v24.22.3');
    assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer'); assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
    assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch'); assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/);
    for (const name of ['GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT']) assert.match(process.env[name] ?? '', /^[1-9][0-9]*$/);
    assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, '0'); assert.equal(process.env.NODE_OPTIONS ?? '', '');
    report.sourceHashes = Object.fromEntries(files.map(file => [file, sha(readFileSync(file))]));
    const read = file => { const bytes = readFileSync(file); assert.ok(bytes.length > 0 && bytes.length <= 131072); return JSON.parse(bytes); };
    const sources = read(files[0]), facts = read(files[1]); report.specificationChecks = validateSpecifications(sources, facts);
    const proposals = [];
    for (const [index, source] of sources.sources.entries()) {
      report.phase = index === 0 ? 'opaque-primary-alumina-pdf' : 'opaque-primary-zno-pdf'; save();
      const observed = await opaquePDF(source, retry => { assert.ok(report.httpRetries.length < 16); report.httpRetries.push(retry); save(); });
      report.observed.push({ id: source.id, ...observed });
      proposals.push({ id: source.id, state: 'proposed-not-adopted', source: { url: source.pdfURL, doi: source.doi, ...observed },
        rights: source.rights, facts: { path: files[1], sha256: report.sourceHashes[files[1]],
          recordIds: facts.records.filter(record => record.sourceId === source.id).map(record => record.id) } });
    }
    const proposal = { schema: 1, ...identity, state: 'proposed-not-adopted', sourceHashes: report.sourceHashes, proposals,
      adoption: 'Requires separate parent review of exact bytes, rights and fact mapping. No source, producer or data-pack availability is activated.' };
    const text = JSON.stringify(proposal, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 1048576);
    writeFileSync('r1-reference-pin-evidence/pin-proposals.json', text);
    report.pinProposals = { sha256: sha(text), bytes: Buffer.byteLength(text), sources: proposals.length };
    report.state = 'succeeded'; report.phase = 'proposal-only'; save();
  } catch (error) {
    report.state = 'failed'; report.failure = {
      name: ['AssertionError', 'TypeError', 'Error', 'TimeoutError', 'PublicationFetchError'].includes(error?.name) ? error.name : 'UnclassifiedError',
      code: typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(error.code) ? error.code : 'UNCLASSIFIED',
    };
    if (Number.isSafeInteger(error?.status) && error.status >= 100 && error.status <= 599) report.failure.httpStatus = error.status;
    save(); process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
