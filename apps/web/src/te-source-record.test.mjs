import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { loadTeSourceRecord, parseTeSourceRecord, TE_SOURCE_RECORD_SHA256, TE_SOURCE_RECORD_SHA256_BY_SAMPLE } from './te-source-record.mjs';

const assetURL = new URL('./data/teMatDb-v1.1.6a-source-16.json', import.meta.url);
const assetBytes = await readFile(assetURL);
const assetText = new TextDecoder('utf-8', { fatal: true }).decode(assetBytes);
const record = parseTeSourceRecord(assetText);
const asset13URL = new URL('./data/teMatDb-v1.1.6a-source-13.json', import.meta.url);
const asset13Bytes = await readFile(asset13URL);
const asset13Text = new TextDecoder('utf-8', { fatal: true }).decode(asset13Bytes);
const record13 = parseTeSourceRecord(asset13Text);

test('actual mirrored production asset has 33 exact raw source points and independent cells', () => {
  assert.equal(createHash('sha256').update(assetBytes).digest('hex'), TE_SOURCE_RECORD_SHA256);
  assert.equal(assetText.includes('\r'), false, 'sheet #00016 asset follows the repository LF convention');
  assert.equal(record.series.reduce((count, series) => count + series.points.length, 0), 33);
  assert.deepEqual(record.series.map(series => [series.id, series.points.length]), [
    ['conductivity', 11], ['seebeck', 11], ['thermalConductivityUnspecified', 11],
  ]);
  const [sigma, seebeck, tc] = record.series;
  assert.deepEqual(sigma.points[0], { sourceRow: 9, temperatureCell: 'B9', valueCell: 'C9', temperatureRaw: '322.36799999999999', valueRaw: '1.39351' });
  assert.deepEqual(seebeck.points[0], { sourceRow: 9, temperatureCell: 'F9', valueCell: 'G9', temperatureRaw: '322.815', valueRaw: '-144.911' });
  assert.deepEqual(tc.points[0], { sourceRow: 9, temperatureCell: 'H9', valueCell: 'I9', temperatureRaw: '322.08100000000002', valueRaw: '1.3022199999999999' });
  assert.deepEqual(tc.points.at(-1), { sourceRow: 19, temperatureCell: 'H19', valueCell: 'I19', temperatureRaw: '572.58900000000006', valueRaw: '1.28444' });
  assert.equal(sigma.sourceUnit, '10^3 S/cm'); assert.equal(seebeck.sourceUnit, 'μV/K'); assert.equal(tc.sourceUnit, 'W/m K');
  assert.equal(record.identity.linkage, 'dataset-index-only'); assert.equal(record.identity.physicalSpecimenId, null);
  assert.equal(record.quality.thermalBasis, 'unclassified'); assert.equal(record.quality.scientificAdmission, false);
  assert.equal(record.quality.reportedZTIncluded, false);
  assert.equal(record.series.some(series => series.id === 'resistivity'), false, 'sheet #00016 has no raw resistivity series');
  assert.equal(record.source.workbookSHA256, '3cba497e3b70cee8dd7f6fe16f6e3302ec15899e1f1e24819fd304b3f36c424f');
  assert.equal(record.source.workbookBytes, 300632); assert.equal(record.source.license, 'CC BY 4.0');
  assert.equal(record.source.primaryPaperDOI, '10.1038/am.2016.67');
  assert.match(record.source.attribution, /Byungki Ryu \(2025\).*CC BY 4\.0/);
  assert.doesNotMatch(assetText, /\.runtime|[A-Z]:\\|Users\\|inbox/i);
  assert.equal(Object.isFrozen(record.series[0].points[0]), true);
});

test('retained sample 13 preview preserves its three separate unequal raw source series', () => {
  assert.equal(createHash('sha256').update(asset13Bytes).digest('hex'), TE_SOURCE_RECORD_SHA256_BY_SAMPLE['13']);
  assert.equal(asset13Text.includes('\r'), false, 'sheet #00013 asset follows the repository LF convention');
  assert.equal(TE_SOURCE_RECORD_SHA256_BY_SAMPLE['16'], TE_SOURCE_RECORD_SHA256);
  assert.equal(record13.recordId, 'teMatDb:sample-index:13');
  assert.deepEqual(record13.identity, { sampleIndex: '13', sheet: '#00013', linkage: 'source-local-index-and-figure-trace', physicalSpecimenId: null });
  assert.equal(record13.sampleContext.primaryPaperDOI, '10.1038/ncomms10287');
  assert.match(record13.sampleContext.scope, /no global physical specimen identity/);
  assert.deepEqual(record13.series.map(series => [series.id, series.points.length]), [
    ['resistivity', 14], ['seebeck', 20], ['thermalConductivityUnspecified', 8],
  ]);
  assert.deepEqual(record13.series[0].points[0], { sourceRow: 9, temperatureCell: 'D9', valueCell: 'E9', temperatureRaw: '300.02699999999999', valueRaw: '0.92199799999999998' });
  assert.deepEqual(record13.series[1].points[0], { sourceRow: 9, temperatureCell: 'F9', valueCell: 'G9', temperatureRaw: '305.30200000000002', valueRaw: '98.005600000000001' });
  assert.deepEqual(record13.series[2].points.at(-1), { sourceRow: 16, temperatureCell: 'H16', valueCell: 'I16', temperatureRaw: '650.54600000000005', valueRaw: '0.92323' });
  assert.deepEqual(record13.series[0].points.at(-1), { sourceRow: 22, temperatureCell: 'D22', valueCell: 'E22', temperatureRaw: '683.79600000000005', valueRaw: '5.4855099999999997' });
  assert.deepEqual(record13.series[1].points.at(-1), { sourceRow: 28, temperatureCell: 'F28', valueCell: 'G28', temperatureRaw: '675.94799999999998', valueRaw: '263.70600000000002' });
  assert.equal(record13.series.some(series => series.id === 'conductivity'), false);
  assert.equal(record13.series[2].id, 'thermalConductivityUnspecified');
  assert.equal(record13.quality.scientificAdmission, false);
  assert.equal(record13.quality.physicalSpecimenMatched, false);
  assert.equal(record13.quality.thermalBasis, 'unclassified');
  assert.equal(record13.source.license, 'CC BY 4.0');
  assert.match(record13.source.attribution, /10\.1038\/ncomms10287.*CC BY 4\.0/);
  assert.notDeepEqual(record13.series[0].points.map(point => point.temperatureRaw), record13.series[1].points.map(point => point.temperatureRaw).slice(0, 14));
});

test('fixed source loader fetches on invocation and verifies the actual bundled asset bytes', async () => {
  let calls = 0;
  const loaded = await loadTeSourceRecord({ fetchImpl: async (input, init) => {
    calls++;
    assert.equal(new URL(String(input)).pathname.endsWith('/data/teMatDb-v1.1.6a-source-16.json'), true);
    assert.equal(init.method, 'GET'); assert.equal(init.mode, 'same-origin'); assert.equal(init.credentials, 'omit'); assert.equal(init.redirect, 'error');
    return new Response(assetBytes, { status: 200 });
  } });
  assert.equal(calls, 1); assert.equal(loaded.recordId, 'teMatDb:sample-index:16');
});

test('fixed source loader can select retained sheet 13 without accepting arbitrary asset choices', async () => {
  let calls = 0;
  const loaded = await loadTeSourceRecord({ sampleIndex: '13', fetchImpl: async (input, init) => {
    calls++;
    assert.equal(new URL(String(input)).pathname.endsWith('/data/teMatDb-v1.1.6a-source-13.json'), true);
    assert.equal(init.redirect, 'error');
    return new Response(asset13Bytes, { status: 200 });
  } });
  assert.equal(calls, 1); assert.equal(loaded.recordId, 'teMatDb:sample-index:13');
  calls = 0;
  await assert.rejects(loadTeSourceRecord({ sampleIndex: '17', fetchImpl: async () => { calls++; return new Response(assetBytes); } }), { code: 'INVALID_RECORD' });
  assert.equal(calls, 0);
});

test('source index cannot be promoted to physical identity or authority flags', () => {
  const physical = JSON.parse(assetText); physical.identity.physicalSpecimenId = 'specimen-16';
  assert.throws(() => parseTeSourceRecord(JSON.stringify(physical)), { code: 'INVALID_RECORD' });
  const authority = JSON.parse(assetText); authority.sourceReady = true;
  assert.throws(() => parseTeSourceRecord(JSON.stringify(authority)), { code: 'INVALID_RECORD' });
  const approved = JSON.parse(assetText); approved.quality.scientificAdmission = true;
  assert.throws(() => parseTeSourceRecord(JSON.stringify(approved)), { code: 'INVALID_RECORD' });
  const total = JSON.parse(assetText); total.series[2].id = 'kappa-total';
  assert.throws(() => parseTeSourceRecord(JSON.stringify(total)), { code: 'INVALID_RECORD' });
  const crossAsset = JSON.parse(asset13Text); crossAsset.identity.sampleIndex = '16'; crossAsset.identity.sheet = '#00016';
  assert.throws(() => parseTeSourceRecord(JSON.stringify(crossAsset)), { code: 'INVALID_RECORD' });
  const conductivity = JSON.parse(asset13Text); conductivity.series[0].id = 'conductivity';
  assert.throws(() => parseTeSourceRecord(JSON.stringify(conductivity)), { code: 'INVALID_RECORD' });
  const shortCurve = JSON.parse(asset13Text); shortCurve.series[1].points.pop();
  assert.throws(() => parseTeSourceRecord(JSON.stringify(shortCurve)), { code: 'INVALID_RECORD' });
  const unknown = JSON.parse(asset13Text); unknown.authority = true;
  assert.throws(() => parseTeSourceRecord(JSON.stringify(unknown)), { code: 'INVALID_RECORD' });
});

test('tampered asset bytes fail the fixed SHA-256 pin', async () => {
  const changed = new Uint8Array(assetBytes); changed[changed.length - 2] ^= 1;
  await assert.rejects(loadTeSourceRecord({ fetchImpl: async () => new Response(changed, { status: 200 }) }), { code: 'HASH_MISMATCH' });
});

test('sample 13 has its own fixed SHA-256 pin', async () => {
  const changed = new Uint8Array(asset13Bytes); changed[changed.length - 2] ^= 1;
  await assert.rejects(loadTeSourceRecord({ sampleIndex: '13', fetchImpl: async () => new Response(changed, { status: 200 }) }), { code: 'HASH_MISMATCH' });
});

test('actual stream length is bounded even when Content-Length is misleading', async () => {
  let canceled = false;
  const body = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(32769)); },
    cancel() { canceled = true; },
  });
  await assert.rejects(loadTeSourceRecord({ fetchImpl: async () => new Response(body, { status: 200, headers: { 'content-length': '1' } }) }), { code: 'RESOURCE_LIMIT' });
  assert.equal(canceled, true);
});

test('pre-abort stops before fetch; failed responses do not yield preview data', async () => {
  const controller = new AbortController(); controller.abort(); let calls = 0;
  await assert.rejects(loadTeSourceRecord({ signal: controller.signal, fetchImpl: async () => { calls++; return new Response(assetBytes); } }), { code: 'ABORTED' });
  assert.equal(calls, 0);
  await assert.rejects(loadTeSourceRecord({ fetchImpl: async () => new Response('missing', { status: 404 }) }), { code: 'INVALID_RESPONSE' });
  await assert.rejects(loadTeSourceRecord({ fetchImpl: async () => ({ status: 200, redirected: true, headers: new Headers(), body: new ReadableStream() }) }), { code: 'INVALID_RESPONSE' });
});

test('abort while waiting for more source bytes cancels the response reader', async () => {
  const controller = new AbortController(); let canceled = false;
  const promise = loadTeSourceRecord({ signal: controller.signal, fetchImpl: async () => {
    setTimeout(() => controller.abort(), 0);
    return new Response(new ReadableStream({ start(stream) { stream.enqueue(new Uint8Array([123])); }, cancel() { canceled = true; } }), { status: 200 });
  } });
  await assert.rejects(promise, { code: 'ABORTED' });
  assert.equal(canceled, true);
});
