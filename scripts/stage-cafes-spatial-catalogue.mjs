import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { buildCafesSpatialPayload } from './cafes-spatial-payload.mjs';
import { validateCafesSpatialCatalogue } from '../dataviewer/clients/cafes-spatial-catalogue.mjs';

const RECORD = 'https://zenodo.org/records/23068308';
const DOI = '10.5281/zenodo.23068308';
const LICENSE = 'CC BY 4.0';
const SHARD = 'dataset_part_01_of_05.h5';
const SHARD_SHA = '235936b82a65f8b7f6ae3baa9f563b9e1e7100f59bdbbd47171be5e40f844bb8';
const MAX_MANIFEST_BYTES = 1_000_000;
const MAX_TOTAL_ASSETS_BYTES = 100_000_000;
const MAX_SAMPLE_RAW_BYTES = 6 * 1024 * 1024;
const SAMPLE_ID = /^(qm9_\d{6}):frame-(\d{6})$/u;

function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function readJson(file, limit) {
  const stat = lstatSync(file);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size > 0 && stat.size <= limit,
    `Input ${path.basename(file)} must be a bounded regular file.`);
  return JSON.parse(readFileSync(file, 'utf8'));
}
function safeSampleName(sampleId) {
  const match = SAMPLE_ID.exec(sampleId || '');
  assert.ok(match, 'CAFES input sample ID is malformed.');
  return `${match[1]}__frame-${match[2]}.json.gz`;
}
function writeBounded(file, bytes, limit) {
  assert.ok(bytes.length > 0 && bytes.length <= limit, `${path.basename(file)} exceeds its staging bound.`);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, bytes, { flag: 'wx' });
}

function sampleRecordsFromRun(report, inputDir) {
  if (Array.isArray(report.completed_sample_records)) {
    return report.completed_sample_records.map(record => {
      const sourceBytes = Buffer.from(JSON.stringify(record), 'utf8');
      assert.ok(sourceBytes.length <= MAX_SAMPLE_RAW_BYTES, `Retained sample ${record.sample_id} exceeds the bounded source-record cap.`);
      return { record, sourceBytes, sourceCompressed: gzipSync(sourceBytes, { level: 9, mtime: 0 }), status: 'retained', reconstructedFromPartialReport: true };
    });
  }
  assert.ok(Array.isArray(report.samples), 'CAFES extraction report has no samples array.');
  return report.samples.map(entry => {
    const filename = safeSampleName(entry.sample_id);
    if (entry.status !== 'retained') return { entry, status: 'unsupported' };
    assert.equal(entry.artifact, `samples/${filename}`, 'CAFES sample artifact must use its exact source-bound relative name.');
    const file = path.join(inputDir, ...entry.artifact.split('/'));
    const stat = lstatSync(file);
    assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size === entry.gzip_bytes && stat.size <= MAX_SAMPLE_RAW_BYTES,
      `CAFES gzip source sample ${entry.sample_id} must be a bounded, singly linked regular file.`);
    const sourceCompressed = readFileSync(file);
    assert.equal(sha256(sourceCompressed), entry.gzip_sha256, `CAFES compressed source record ${entry.sample_id} hash mismatch.`);
    const sourceBytes = gunzipSync(sourceCompressed, { maxOutputLength: MAX_SAMPLE_RAW_BYTES });
    assert.equal(sourceBytes.length, entry.raw_json_bytes, `CAFES decoded source record ${entry.sample_id} byte count mismatch.`);
    assert.equal(sha256(sourceBytes), entry.raw_json_sha256, `CAFES decoded source record ${entry.sample_id} hash mismatch.`);
    let record;
    try { record = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(sourceBytes)); }
    catch { throw new TypeError(`CAFES source record ${entry.sample_id} is not valid UTF-8 JSON.`); }
    assert.equal(record.sample_id, entry.sample_id);
    assert.equal(record.molecule_id, entry.molecule_id);
    assert.equal(record.formula, entry.formula);
    return { entry, record, sourceBytes, sourceCompressed, status: 'retained' };
  });
}

/** Convert only already-retained inert CAFES JSON sample records into viewer payloads. */
export function stageCafesSpatialCatalogue({ inputDir, outputDir }) {
  const inputRoot = path.resolve(inputDir);
  const outputRoot = path.resolve(outputDir);
  assert.notEqual(inputRoot, outputRoot, 'CAFES staging input and output must be distinct directories.');
  const reportPath = path.join(inputRoot, 'report.json');
  assert.ok(existsSync(reportPath), 'CAFES extraction report is required.');
  const report = readJson(reportPath, MAX_MANIFEST_BYTES + 100_000_000);
  assert.equal(report.record || report.source?.record, RECORD);
  assert.equal(report.doi || report.source?.doi, DOI);
  assert.equal(report.license || report.source?.license, LICENSE);
  if (report.shard_sha256) assert.equal(report.shard_sha256, SHARD_SHA);
  if (report.shardSha256) assert.equal(report.shardSha256, SHARD_SHA);
  if (report.shard_key) assert.equal(report.shard_key, SHARD);
  if (report.selection?.shard_sha256) assert.equal(report.selection.shard_sha256, SHARD_SHA);
  const inputs = sampleRecordsFromRun(report, inputRoot);
  assert.ok(inputs.length > 0 && inputs.length <= 100, 'CAFES source sample selection must be finite and within 100 IDs.');
  const seenMolecules = new Set();
  const entries = [];
  const payloadRows = [];
  let sourceGzipBytes = 0;
  let payloadGzipBytes = 0;
  for (const item of inputs) {
    const id = item.record?.molecule_id || item.entry?.molecule_id;
    const sampleId = item.record?.sample_id || item.entry?.sample_id;
    const match = SAMPLE_ID.exec(sampleId || '');
    assert.ok(match && match[1] === id, 'Each staged row must bind the molecule ID to its exact source frame.');
    assert.ok(!seenMolecules.has(id), `CAFES molecule ${id} was selected more than once.`);
    seenMolecules.add(id);
    if (item.status === 'unsupported') {
      entries.push({ ...item.entry, status: 'unsupported' });
      continue;
    }
    const recordWithSourceDigest = { ...item.record,
      source: { ...(item.record.source && typeof item.record.source === 'object' ? item.record.source : {}), raw_json_sha256: sha256(item.sourceBytes) } };
    const converted = buildCafesSpatialPayload(recordWithSourceDigest);
    const payloadRaw = Buffer.from(JSON.stringify(converted.payload), 'utf8');
    const payloadGzip = gzipSync(payloadRaw, { level: 9, mtime: 0 });
    const filename = safeSampleName(sampleId);
    const sourceArtifact = `samples/${filename}`;
    const payloadArtifact = `payloads/${filename}`;
    const sourceOut = path.join(outputRoot, ...sourceArtifact.split('/'));
    const payloadOut = path.join(outputRoot, ...payloadArtifact.split('/'));
    writeBounded(sourceOut, item.sourceCompressed, MAX_SAMPLE_RAW_BYTES);
    writeBounded(payloadOut, payloadGzip, MAX_SAMPLE_RAW_BYTES);
    sourceGzipBytes += item.sourceCompressed.length;
    payloadGzipBytes += payloadGzip.length;
    const sourceEntry = item.entry?.status === 'retained'
      ? { ...item.entry, artifact: sourceArtifact }
      : { sample_id: sampleId, molecule_id: id, formula: converted.formula, status: 'retained', artifact: sourceArtifact,
        raw_json_bytes: item.sourceBytes.length, raw_json_sha256: sha256(item.sourceBytes),
        gzip_bytes: item.sourceCompressed.length, gzip_sha256: sha256(item.sourceCompressed),
        reconstructed_from_partial_report: item.reconstructedFromPartialReport === true };
    entries.push(sourceEntry);
    payloadRows.push({ sampleId, moleculeId: id, formula: converted.formula, artifact: payloadArtifact,
      rawBytes: payloadRaw.length, rawSHA256: sha256(payloadRaw), gzipBytes: payloadGzip.length, gzipSHA256: sha256(payloadGzip),
      geometryFrameSHA256: converted.geometryFrameSHA256, basisFunctions: converted.payload.basisFunctions,
      molecularOrbitalCount: converted.payload.molecularOrbitals.length });
  }
  assert.ok(sourceGzipBytes + payloadGzipBytes <= MAX_TOTAL_ASSETS_BYTES, 'Staged CAFES sample and viewer payload assets exceed the combined 100 MB bound.');
  const sourceCatalogue = { record: RECORD, doi: DOI, license: LICENSE, shardKey: SHARD, shardSHA256: SHARD_SHA,
    sourceRunStatus: report.status || report.state || 'retained-source-subset',
    sourceRunId: report.workflowRunId || report.runId || null,
    sourceSelection: report.selection || null,
    sampleCount: entries.length, retainedSampleCount: entries.filter(item => item.status === 'retained').length,
    unsupportedSampleCount: entries.filter(item => item.status === 'unsupported').length,
    samples: entries };
  validateCafesSpatialCatalogue(sourceCatalogue);
  const manifestRaw = Buffer.from(`${JSON.stringify(sourceCatalogue, null, 2)}\n`, 'utf8');
  assert.ok(manifestRaw.length <= MAX_MANIFEST_BYTES, 'Staged CAFES source manifest exceeds its 1 MB bound.');
  writeBounded(path.join(outputRoot, 'catalogue.json'), manifestRaw, MAX_MANIFEST_BYTES);
  const output = { schema: 1, sourceCatalogue: 'catalogue.json', record: RECORD, doi: DOI, license: LICENSE,
    shardKey: SHARD, shardSHA256: SHARD_SHA,
    sourceRunStatus: sourceCatalogue.sourceRunStatus, sourceRunId: sourceCatalogue.sourceRunId,
    selectedSampleCount: entries.length, retainedSampleCount: sourceCatalogue.retainedSampleCount,
    unsupportedSampleCount: sourceCatalogue.unsupportedSampleCount,
    distinctRetainedMoleculeCount: new Set(entries.filter(item => item.status === 'retained').map(item => item.molecule_id)).size,
    distinctRetainedFormulaCount: new Set(entries.filter(item => item.status === 'retained').map(item => item.formula)).size,
    sourceSamplesGzipBytes: sourceGzipBytes, viewerPayloadsGzipBytes: payloadGzipBytes,
    combinedSampleAssetsGzipBytes: sourceGzipBytes + payloadGzipBytes,
    payloads: payloadRows, samples: entries };
  const reportBytes = Buffer.from(`${JSON.stringify(output, null, 2)}\n`, 'utf8');
  assert.ok(reportBytes.length <= MAX_MANIFEST_BYTES, 'Staged CAFES payload report exceeds its 1 MB bound.');
  writeBounded(path.join(outputRoot, 'stage-report.json'), reportBytes, MAX_MANIFEST_BYTES);
  return Object.freeze(output);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const inputDir = path.resolve(process.env.CAFES_EXTRACTION_DIR || 'cafes-molecular-catalogue-evidence');
  const outputDir = path.resolve(process.env.CAFES_STAGING_DIR || 'electronic-pipeline/fixtures/cafes-qm9/catalogue');
  const result = stageCafesSpatialCatalogue({ inputDir, outputDir });
  console.log(JSON.stringify({ state: 'staged', outputDir, retainedSampleCount: result.retainedSampleCount,
    unsupportedSampleCount: result.unsupportedSampleCount, distinctRetainedMoleculeCount: result.distinctRetainedMoleculeCount,
    distinctRetainedFormulaCount: result.distinctRetainedFormulaCount, combinedSampleAssetsGzipBytes: result.combinedSampleAssetsGzipBytes }));
}
