const ASSETS = Object.freeze({
  '16': Object.freeze({ url: new URL('./data/teMatDb-v1.1.6a-source-16.json', import.meta.url), sha256: '39b1aa923a53a38fe5969d903b6b0036ff0dfff99e0c549c2982b347fea303fe' }),
  '13': Object.freeze({ url: new URL('./data/teMatDb-v1.1.6a-source-13.json', import.meta.url), sha256: '1c9fdd19ecd66a9a2bc23965baf4b654e63ddd0e3e87c98cab7eefd6caa17928' }),
});
export const TE_SOURCE_RECORD_SHA256 = ASSETS['16'].sha256;
export const TE_SOURCE_RECORD_SHA256_BY_SAMPLE = Object.freeze({ '13': ASSETS['13'].sha256, '16': ASSETS['16'].sha256 });
const MAX_ASSET_BYTES = 32768;
const DECIMAL = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const SERIES = Object.freeze([
  Object.freeze({ id: 'conductivity', quantityLabel: 'electrical conductivity', sourceLabel: 'cond', sourceHeaderUnit: '[10^3 S/cm]', sourceUnit: '10^3 S/cm', column: 'C', temperatureColumn: 'B' }),
  Object.freeze({ id: 'seebeck', quantityLabel: 'Seebeck coefficient', sourceLabel: 'seeb', sourceHeaderUnit: '[μV/K]', sourceUnit: 'μV/K', column: 'G', temperatureColumn: 'F' }),
  Object.freeze({ id: 'thermalConductivityUnspecified', quantityLabel: 'thermal conductivity (basis unspecified)', sourceLabel: 'TC', sourceHeaderUnit: '[W/m K]', sourceUnit: 'W/m K', column: 'I', temperatureColumn: 'H' }),
]);
const SERIES_13 = Object.freeze([
  Object.freeze({ id: 'resistivity', quantityLabel: 'electrical resistivity', sourceLabel: 'resi', sourceHeaderUnit: '[mOhm cm]', sourceUnit: 'mOhm cm', column: 'E', temperatureColumn: 'D' }),
  Object.freeze({ id: 'seebeck', quantityLabel: 'Seebeck coefficient', sourceLabel: 'seeb', sourceHeaderUnit: '[μV/K]', sourceUnit: 'μV/K', column: 'G', temperatureColumn: 'F' }),
  Object.freeze({ id: 'thermalConductivityUnspecified', quantityLabel: 'thermal conductivity (basis unspecified)', sourceLabel: 'TC', sourceHeaderUnit: '[W/m K]', sourceUnit: 'W/m K', column: 'I', temperatureColumn: 'H' }),
]);
const RECORDS = Object.freeze({
  '16': Object.freeze({ recordId: 'teMatDb:sample-index:16', identity: { sampleIndex: '16', sheet: '#00016', linkage: 'dataset-index-only', physicalSpecimenId: null }, sample: { label: 'TP460-3', composition: 'Bi2Te2.2Se0.8', primaryPaperDOI: '10.1038/am.2016.67', scope: 'Compilation metadata associated by sample index; not verified physical specimen identity, measurement method, or cross-property co-measurement.' }, primaryPaperDOI: '10.1038/am.2016.67', selectedRange: 'Worksheet #00016, raw cells B/C, F/G and H/I, rows 9-19.', series: SERIES }),
  '13': Object.freeze({ recordId: 'teMatDb:sample-index:13', identity: { sampleIndex: '13', sheet: '#00013', linkage: 'source-local-index-and-figure-trace', physicalSpecimenId: null }, sample: { label: 'Source-local Figure 3 measured trace, 2.65e19 cm^-3', primaryPaperDOI: '10.1038/ncomms10287', scope: 'Worksheet index and source-local figure trace only; no global physical specimen identity, workbook-to-specimen chain of custody, measurement method, or cross-property co-measurement is established.' }, primaryPaperDOI: '10.1038/ncomms10287', selectedRange: 'Worksheet #00013, raw cells D/E, F/G and H/I, rows 9-28; only populated source pairs retained.', series: SERIES_13 }),
});

export class TeSourcePreviewError extends Error {
  constructor(code) { super('The retained thermoelectric source preview is unavailable.'); this.name = 'TeSourcePreviewError'; this.code = code; }
}

function fail(code) { throw new TeSourcePreviewError(code); }
function cancelQuietly(stream) {
  try { const pending = stream?.cancel?.(); if (pending && typeof pending.catch === 'function') void pending.catch(() => {}); } catch { /* Preserve the original bounded-read outcome. */ }
}
function exactKeys(value, expected) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('INVALID_RECORD');
  const keys = Object.keys(value).sort(), wanted = [...expected].sort();
  if (keys.length !== wanted.length || keys.some((key, index) => key !== wanted[index])) fail('INVALID_RECORD');
}
function literal(value, expected) { if (value !== expected) fail('INVALID_RECORD'); }
function decimal(value) { if (typeof value !== 'string' || value.length > 32 || !DECIMAL.test(value)) fail('INVALID_RECORD'); }
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function readChunk(reader, signal) {
  if (!signal) return reader.read();
  if (signal.aborted) return Promise.reject(new TeSourcePreviewError('ABORTED'));
  let onAbort;
  const aborted = new Promise((_, reject) => {
    onAbort = () => { try { void reader.cancel().catch(() => {}); } catch { /* Preserve abort state. */ } reject(new TeSourcePreviewError('ABORTED')); };
    signal.addEventListener('abort', onAbort, { once: true });
  });
  return Promise.race([reader.read(), aborted]).finally(() => signal.removeEventListener('abort', onAbort));
}

/** Parse one fixed preview DTO. This does not create or grant scientific authority. */
export function parseTeSourceRecord(jsonText) {
  if (typeof jsonText !== 'string' || jsonText.length > MAX_ASSET_BYTES) fail('RESOURCE_LIMIT');
  let value;
  try { value = JSON.parse(jsonText); } catch { fail('INVALID_JSON'); }
  exactKeys(value, ['schemaVersion', 'recordId', 'identity', 'sampleContext', 'source', 'quality', 'series']);
  literal(value.schemaVersion, 1);
  const profile = Object.values(RECORDS).find(candidate => candidate.recordId === value.recordId);
  if (!profile) fail('INVALID_RECORD');
  exactKeys(value.identity, ['sampleIndex', 'sheet', 'linkage', 'physicalSpecimenId']);
  for (const [key, expected] of Object.entries(profile.identity)) literal(value.identity[key], expected);
  exactKeys(value.sampleContext, Object.keys(profile.sample));
  for (const [key, expected] of Object.entries(profile.sample)) literal(value.sampleContext[key], expected);
  exactKeys(value.source, ['dataset', 'author', 'year', 'version', 'datasetDOI', 'primaryPaperDOI', 'license', 'attribution', 'repositoryURL', 'versionedFileURL', 'rawFileURL', 'workbookBytes', 'workbookSHA256', 'selectedRange']);
  const paper = profile.primaryPaperDOI;
  const expectedSource = { dataset: 'teMatDb', author: 'Byungki Ryu', year: 2025, version: 'v1.1.6a', datasetDOI: '10.5281/zenodo.15518036', primaryPaperDOI: paper, license: 'CC BY 4.0', attribution: `Byungki Ryu (2025), teMatDb v1.1.6a; dataset DOI 10.5281/zenodo.15518036; primary paper DOI ${paper}; CC BY 4.0.`, repositoryURL: 'https://github.com/byungkiryu/teMatDb', versionedFileURL: 'https://github.com/byungkiryu/teMatDb/blob/v1.1.6a/data_000_tematdb_raw_excel/_tematdb_tep_excel_v1.1.6_00001-00050.xlsx', rawFileURL: 'https://raw.githubusercontent.com/byungkiryu/teMatDb/v1.1.6a/data_000_tematdb_raw_excel/_tematdb_tep_excel_v1.1.6_00001-00050.xlsx', workbookBytes: 300632, workbookSHA256: '3cba497e3b70cee8dd7f6fe16f6e3302ec15899e1f1e24819fd304b3f36c424f', selectedRange: profile.selectedRange };
  for (const [key, expected] of Object.entries(expectedSource)) literal(value.source[key], expected);
  exactKeys(value.quality, ['status', 'scientificAdmission', 'physicalSpecimenMatched', 'thermalBasis', 'reportedZTIncluded']);
  literal(value.quality.status, 'source-preview-unqualified'); literal(value.quality.scientificAdmission, false); literal(value.quality.physicalSpecimenMatched, false); literal(value.quality.thermalBasis, 'unclassified'); literal(value.quality.reportedZTIncluded, false);
  if (!Array.isArray(value.series) || value.series.length !== profile.series.length) fail('INVALID_RECORD');
  for (let index = 0; index < profile.series.length; index++) {
    const expected = profile.series[index], series = value.series[index];
    exactKeys(series, ['id', 'quantityLabel', 'sourceLabel', 'sourceHeaderUnit', 'sourceUnit', 'temperatureHeader', 'points']);
    for (const key of ['id', 'quantityLabel', 'sourceLabel', 'sourceHeaderUnit', 'sourceUnit']) literal(series[key], expected[key]);
    literal(series.temperatureHeader, 'T [K]');
    const rows = profile.identity.sampleIndex === '16' ? Array.from({ length: 11 }, (_, pointIndex) => pointIndex + 9)
      : expected.id === 'resistivity' ? Array.from({ length: 14 }, (_, pointIndex) => pointIndex + 9)
        : expected.id === 'seebeck' ? Array.from({ length: 20 }, (_, pointIndex) => pointIndex + 9)
          : Array.from({ length: 8 }, (_, pointIndex) => pointIndex + 9);
    if (!Array.isArray(series.points) || series.points.length !== rows.length) fail('INVALID_RECORD');
    for (let pointIndex = 0; pointIndex < series.points.length; pointIndex++) {
      const point = series.points[pointIndex];
      exactKeys(point, ['sourceRow', 'temperatureCell', 'valueCell', 'temperatureRaw', 'valueRaw']);
      if (point.sourceRow !== rows[pointIndex] || point.temperatureCell !== expected.temperatureColumn + point.sourceRow || point.valueCell !== expected.column + point.sourceRow) fail('INVALID_RECORD');
      if (pointIndex > 0 && point.sourceRow <= series.points[pointIndex - 1].sourceRow) fail('INVALID_RECORD');
      decimal(point.temperatureRaw); decimal(point.valueRaw);
    }
  }
  return deepFreeze(value);
}

async function boundedBytes(response, signal) {
  const declared = response.headers?.get?.('content-length');
  if (declared && /^\d+$/.test(declared) && Number(declared) > MAX_ASSET_BYTES) {
    cancelQuietly(response.body);
    fail('RESOURCE_LIMIT');
  }
  const reader = response.body?.getReader?.();
  if (!reader) fail('INVALID_RESPONSE');
  const chunks = []; let size = 0;
  try {
    while (true) {
      if (signal?.aborted) fail('ABORTED');
      const { done, value } = await readChunk(reader, signal);
      if (done) break;
      if (!(value instanceof Uint8Array)) fail('INVALID_RESPONSE');
      size += value.byteLength;
      if (size > MAX_ASSET_BYTES) { cancelQuietly(reader); fail('RESOURCE_LIMIT'); }
      chunks.push(value);
    }
  } catch (error) {
    cancelQuietly(reader);
    if (signal?.aborted) fail('ABORTED');
    if (error instanceof TeSourcePreviewError) throw error;
    fail('READ_FAILED');
  } finally { try { reader.releaseLock(); } catch { /* Preserve the bounded-read result. */ } }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

async function sha256(bytes) {
  if (!globalThis.crypto?.subtle) fail('HASH_UNAVAILABLE');
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Fetch one of two fixed bundled assets only when called; never accepts a caller-supplied URL. */
export async function loadTeSourceRecord({ sampleIndex = '16', signal, fetchImpl = globalThis.fetch } = {}) {
  if (typeof sampleIndex !== 'string' || !Object.hasOwn(ASSETS, sampleIndex)) fail('INVALID_RECORD');
  const asset = ASSETS[sampleIndex];
  if (signal?.aborted) fail('ABORTED');
  if (typeof fetchImpl !== 'function') fail('FETCH_UNAVAILABLE');
  let response;
  try { response = await fetchImpl(asset.url.href, { method: 'GET', mode: 'same-origin', credentials: 'omit', redirect: 'error', cache: 'force-cache', signal }); }
  catch (error) { if (signal?.aborted) fail('ABORTED'); fail(error?.name === 'AbortError' ? 'ABORTED' : 'FETCH_FAILED'); }
  if (!response || response.status !== 200 || response.redirected === true || response.type === 'opaqueredirect') fail('INVALID_RESPONSE');
  const bytes = await boundedBytes(response, signal);
  if (signal?.aborted) fail('ABORTED');
  const digest = await sha256(bytes);
  if (signal?.aborted) fail('ABORTED');
  if (digest !== asset.sha256) fail('HASH_MISMATCH');
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { fail('INVALID_ENCODING'); }
  return parseTeSourceRecord(text);
}
