const SOURCE_ID = 'iochem-bd-molecular-electronics';
const SERVICE_BASE = 'https://crystal-molecular-data-20261204.just-mule-4855.chatgpt.site/v1/iochem';
const MAX_JSON_BYTES = 256 * 1024;
const MAX_OUTPUT_COMPRESSED_BYTES = 4 * 1024 * 1024;
const MAX_OUTPUT_TEXT_BYTES = 8 * 1024 * 1024;
const MAX_DENSITY_COMPRESSED_BYTES = 12 * 1024 * 1024;
const MAX_DYNAMIC_DATASETS = 3;
const FILE_TRANSFER_BUSY_MESSAGE = 'Another bounded ioChem-BD source file is being checked; retry after it completes.';
const FILE_TRANSFER_BUSY_RETRY_DELAYS_MS = [200, 400, 800, 1600, 3200];
const payloadCache = new Map();
const browserFetch = (...args) => globalThis.fetch(...args);

function safeFetch(fetchImpl) {
  if (typeof fetchImpl !== 'function' || fetchImpl === globalThis.fetch) return browserFetch;
  return fetchImpl;
}

function digestHex(bytes) {
  return [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
}

async function sha256(bytes) {
  if (!globalThis.crypto?.subtle) throw new Error('This browser cannot verify ioChem-BD file integrity.');
  return digestHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

async function boundedBytes(response, limit) {
  const length = Number(response.headers.get('content-length'));
  if (!response.ok) {
    const fallback = `ioChem-BD returned HTTP ${response.status}.`;
    if (Number.isFinite(length) && length > 512) {
      void response.body?.cancel().catch(() => {});
      throw new Error(fallback);
    }
    const reader = response.body?.getReader();
    if (!reader) throw new Error(fallback);
    const chunks = []; let total = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 512) { void reader.cancel().catch(() => {}); throw new Error(fallback); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    let body;
    try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
    catch { throw new Error(fallback); }
    throw new Error(String(body.error || fallback).slice(0, 240));
  }
  if (Number.isFinite(length) && length > limit) throw new Error(`The ioChem-BD response exceeds ${limit.toLocaleString()} bytes.`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > limit) throw new Error(`The ioChem-BD response exceeds ${limit.toLocaleString()} bytes.`);
  return bytes;
}

async function waitForRetry(delayMs, signal) {
  if (signal?.aborted) throw new DOMException('Source file load was cancelled.', 'AbortError');
  await new Promise((resolve, reject) => {
    let timer;
    const cleanup = () => signal?.removeEventListener('abort', abort);
    const abort = () => { clearTimeout(timer); cleanup(); reject(new DOMException('Source file load was cancelled.', 'AbortError')); };
    timer = setTimeout(() => { cleanup(); resolve(); }, delayMs);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
  });
  if (signal?.aborted) throw new DOMException('Source file load was cancelled.', 'AbortError');
}

async function isFileTransferBusy(response) {
  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > 512) return false;
  try {
    const reader = response.clone().body?.getReader();
    if (!reader) return false;
    const chunks = []; let total = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 512) { void reader.cancel().catch(() => {}); return false; }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    return body?.error === FILE_TRANSFER_BUSY_MESSAGE;
  } catch { return false; }
}

async function requestJson(path, { fetchImpl = browserFetch, signal } = {}) {
  fetchImpl = safeFetch(fetchImpl);
  const response = await fetchImpl(`${SERVICE_BASE}${path}`, { method: 'GET', cache: 'no-store', signal, headers: { accept: 'application/json' } });
  const bytes = await boundedBytes(response, MAX_JSON_BYTES);
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new Error('The ioChem-BD service returned invalid JSON.'); }
}

async function decompressGzip(bytes, maxBytes, signal) {
  if (signal?.aborted) throw new DOMException('Source file load was cancelled.', 'AbortError');
  if (typeof DecompressionStream !== 'function') throw new Error('This browser cannot decode the source gzip file.');
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader(); const chunks = []; let total = 0;
  try {
    for (;;) {
      if (signal?.aborted) { await reader.cancel(); throw new DOMException('Source file load was cancelled.', 'AbortError'); }
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) { await reader.cancel(); throw new Error(`Decoded ioChem-BD source output exceeds ${maxBytes.toLocaleString()} bytes.`); }
      chunks.push(value);
    }
  } finally { reader.releaseLock?.(); }
  const output = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.byteLength; }
  return output;
}

function formulaFromIntent(intent) {
  return intent?.formula?.molecularFormula || intent?.normalized || intent?.text;
}

function searchMode(intent) {
  if (intent?.intent === 'formula') return 'formula';
  if (intent?.intent === 'identifier') return 'identifier';
  return 'name';
}

function summarize(row, searchedIntent) {
  const meta = row.metadata || {};
  return {
    id: row.id,
    source: SOURCE_ID,
    title: row.title || `ioChem-BD item ${meta.itemId || row.id}`,
    format: 'xyz', sourceUrl: row.sourceUrl, license: row.license,
    metadata: { ...meta, ...(searchedIntent?.intent === 'formula' ? { sourceFormula: meta.formula || null, formula: formulaFromIntent(searchedIntent), matchedBy: 'ioChem-BD indexed exact formula field' } : {}) },
    matchType: searchedIntent?.intent === 'formula' || searchedIntent?.intent === 'identifier' ? 'exact' : 'related',
  };
}

function elementSymbol(atomicNumber) {
  const symbols = ['', 'H','He','Li','Be','B','C','N','O','F','Ne','Na','Mg','Al','Si','P','S','Cl','Ar','K','Ca','Sc','Ti','V','Cr','Mn','Fe','Co','Ni','Cu','Zn','Ga','Ge','As','Se','Br','Kr','Rb','Sr','Y','Zr','Nb','Mo','Tc','Ru','Rh','Pd','Ag','Cd','In','Sn','Sb','Te','I','Xe','Cs','Ba','La','Ce','Pr','Nd','Pm','Sm','Eu','Gd','Tb','Dy','Ho','Er','Tm','Yb','Lu','Hf','Ta','W','Re','Os','Ir','Pt','Au','Hg','Tl','Pb','Bi','Po','At','Rn','Fr','Ra','Ac','Th','Pa','U','Np','Pu','Am','Cm','Bk','Cf','Es','Fm','Md','No','Lr','Rf','Db','Sg','Bh','Hs','Mt','Ds','Rg','Cn','Nh','Fl','Mc','Lv','Ts','Og'];
  return symbols[atomicNumber] || '';
}

function xyzFromPayload(payload) {
  if (!Array.isArray(payload?.atoms) || !payload.atoms.length || payload.atoms.length > 512) throw new Error('The source MO file has no bounded atom frame.');
  const rows = payload.atoms.map(atom => {
    const symbol = elementSymbol(atom.atomicNumber);
    if (!symbol || !Array.isArray(atom.positionAngstrom) || atom.positionAngstrom.length !== 3 || atom.positionAngstrom.some(value => !Number.isFinite(value))) throw new Error('The Gaussian MO source frame has an invalid atom.');
    return `${symbol} ${atom.positionAngstrom.map(value => Number(value).toFixed(10)).join(' ')}`;
  });
  return `${rows.length}\nioChem-BD Gaussian Input orientation for source item ${payload.source.itemId}; source coordinates in angstrom.\n${rows.join('\n')}\n`;
}

function fieldDataset(metadata, payload, outputSha256, outputProviderChecksumVerified) {
  const uuid = metadata.entryUuid;
  const datasetId = `iochem-${uuid}`;
  const geometry = xyzFromPayload(payload);
  const fields = payload.molecularOrbitals.map(orbital => ({
    id: `source-mo-${orbital.sourceIndex}`, label: `Source MO ${orbital.sourceIndex} · ${orbital.occupancyMarker}`,
    quantity: 'orbital', orbitalKind: 'molecular-orbital', orbitalIndex: orbital.sourceIndex,
    occupancyMarker: orbital.occupancyMarker, sourceEigenvalue: orbital.eigenvalueSourceUnits,
    sourceEnergyUnits: 'Gaussian source convention; Hartree presumed by source output but not independently calibrated',
    sourceSpinInfo: 'Restricted Gaussian spatial MO table; no separate per-orbital alpha/beta label supplied.',
    units: 'bohr^-3/2', unitsBasis: payload.basisConvention,
    probabilityAllowed: true, geometryFrameSHA256: null,
    evaluator: { type: 'stored-gaussian-sp-mo', sourceItemId: metadata.itemId, sourceOutputSHA256: outputSha256,
      sourceIndex: orbital.sourceIndex, gridPolicy: { spacingBohr: 0.65, marginBohr: 4.5, maxDimension: 48, maxVoxels: 110592 } },
    runtimePayload: payload,
  }));
  const densitySource = metadata.fields.find(field => field.key === 'density-cube');
  if (densitySource) fields.push({
    id: 'source-density-grid', label: 'Source density grid', quantity: 'electron-density',
    units: 'electron/bohr^3', unitsBasis: 'Standard Gaussian CUBE density unit convention; inferred from the format and not stated in the CUBE header.',
    probabilityAllowed: false, defaultIsovalue: 0.03,
    sourceDensityConvention: 'Source CUBE header and scalar values are retained; density normalization or core-electron convention is not inferred.',
    ...(metadata.itemId === '000010270' && metadata.formula === 'C15H24' ? {
      sourceHeader: 'Electron density from Total SCF Density', sourceElectronIntegral: 83.999275,
      sourceCompositionElectronCount: 114,
      sourceDensityConvention: 'For this exact source file, the full-grid integral was observed as 83.999275 e while neutral C15H24 has 114 electrons. The missing 30 e convention is unresolved; values are not rescaled or renormalized.',
    } : {}),
    remoteSource: { kind: 'iochem-cube-gzip', itemUuid: uuid, itemId: metadata.itemId, expectedBytes: densitySource.bytes,
      providerChecksum: densitySource.checksum, providerChecksumAlgorithm: densitySource.checksumAlgorithm, sourceFileName: densitySource.name },
  });
  const occupied = fields.filter(field => field.quantity === 'orbital' && field.occupancyMarker === 'O').at(-1);
  if (!occupied) throw new Error('The source Gaussian output has no occupied MO table rows.');
  return {
    id: datasetId, providerId: SOURCE_ID, name: `${metadata.title} · ${metadata.formula}`,
    formula: metadata.formula, method: metadata.method || null, basis: metadata.basis || null,
    geometry: { data: geometry, units: 'angstrom', sourceGeometryFrame: payload.source.geometryBinding,
      sourceEnergyEntryId: uuid, sourceGeometryEntryId: uuid },
    fields,
    license: metadata.license || 'See linked source item for reuse terms.',
    source: { provider: 'ioChem-BD PubChemDFT', name: 'ioChem-BD PubChemDFT', id: metadata.itemId,
      recordId: metadata.itemId, entryUuid: uuid, handle: metadata.handle, url: metadata.sourceUrl,
      metadataUrl: metadata.metadataUrl, doi: '10.19061/iochem-bd-6-3', license: metadata.license || null,
      rightsUrl: metadata.rightsUrl || null, method: metadata.method || null, basis: metadata.basis || null,
      sourceMetadataMolecularOrbitalsFlag: metadata.hasMolecularOrbitals || null,
      charge: metadata.charge || null, multiplicity: metadata.multiplicity || null,
      sourceOutputFile: metadata.fields.find(field => field.key === 'gaussian-output')?.name || null,
      sourceOutputSHA256: outputSha256, sourceOutputBytes: metadata.fields.find(field => field.key === 'gaussian-output')?.bytes || null,
      sourceProviderChecksumVerified: outputProviderChecksumVerified },
    provenance: { kind: 'retrieved-stored-wavefunction-coefficients', noSolver: true,
      description: `The selected ioChem-BD item supplies its own Gaussian output and same-item source file listing. The output is parsed on selection and only supported source coefficient tables are shown. The viewer evaluates stored S/P MO coefficients; it does not run a solver or substitute a geometry. Source metadata cml.hasmolecularorbitals=${metadata.hasMolecularOrbitals || 'not supplied'}.`,
      sourceOutputSHA256: outputSha256, sourceGeometryFrame: payload.source.geometryBinding,
      sourceGeometryUrl: metadata.sourceUrl, sourceMetadataUrl: metadata.metadataUrl },
    references: [metadata.sourceUrl, metadata.metadataUrl, 'https://docs.iochem-bd.org/api/browse.html'],
    defaultFieldId: occupied.id,
  };
}

async function fetchFieldBytes(uuid, key, options) {
  const fetchImpl = safeFetch(options.fetchImpl);
  const limit = key === 'gaussian-output' ? MAX_OUTPUT_COMPRESSED_BYTES : MAX_DENSITY_COMPRESSED_BYTES;
  let response;
  for (let retry = 0; ; retry += 1) {
    response = await fetchImpl(`${SERVICE_BASE}/item/${encodeURIComponent(uuid)}/field/${key}`, {
      method: 'GET', cache: 'no-store', signal: options.signal, headers: { accept: 'application/gzip' },
    });
    if (response.status !== 503 || retry >= FILE_TRANSFER_BUSY_RETRY_DELAYS_MS.length || !await isFileTransferBusy(response)) break;
    await waitForRetry(FILE_TRANSFER_BUSY_RETRY_DELAYS_MS[retry], options.signal);
  }
  const bytes = await boundedBytes(response, limit);
  if (response.headers.get('x-iochem-entry-uuid') !== uuid || response.headers.get('x-iochem-field-key') !== key) throw new Error('The selected ioChem-BD source file is not bound to the chosen record and field.');
  const expected = Number(response.headers.get('content-length'));
  if (Number.isSafeInteger(expected) && expected !== bytes.byteLength) throw new Error('The ioChem-BD field byte count changed during transfer.');
  const sourceHash = response.headers.get('x-iochem-file-sha256');
  if (!/^[a-f0-9]{64}$/iu.test(sourceHash || '') || await sha256(bytes) !== sourceHash.toLowerCase()) throw new Error('The downloaded ioChem-BD field failed its source SHA-256 check.');
  if (response.headers.get('x-iochem-provider-checksum-verified') !== 'true') throw new Error('The ioChem-BD service could not verify the provider checksum for this selected file.');
  return { bytes, sourceHash, response };
}

export const iochemSpatialFields = Object.freeze({
  async search(intent, { fetchImpl = browserFetch, signal, broadText = false } = {}) {
    fetchImpl = safeFetch(fetchImpl);
    if (!intent || !['formula', 'identifier', 'name', 'broad-text'].includes(intent.intent)) return [];
    if ((intent.intent === 'name' || intent.intent === 'broad-text') && !(broadText || intent.broadText)) return [];
    if (intent.intent === 'identifier' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu.test(String(intent.recordId || ''))) {
      const item = await requestJson(`/item/${encodeURIComponent(intent.recordId.toLowerCase())}`, { fetchImpl, signal });
      if (item.schema !== 'crystal-developer.iochem-item.v1') throw new Error('The ioChem-BD item response did not match the source schema.');
      return [{ id: item.entryUuid, source: SOURCE_ID, title: item.title || `ioChem-BD item ${item.itemId}`,
        format: 'xyz', sourceUrl: item.sourceUrl, license: item.license,
        metadata: { provider: 'ioChem-BD PubChemDFT', itemId: item.itemId, entryUuid: item.entryUuid, handle: item.handle,
          formula: item.formula || undefined, matchedBy: 'ioChem-BD exact item UUID' }, matchType: 'exact' }];
    }
    const query = intent.intent === 'identifier' ? (intent.recordId || intent.numericId) : intent.intent === 'formula' ? formulaFromIntent(intent) : intent.text;
    const params = new URLSearchParams({ q: String(query || ''), mode: searchMode(intent) });
    const response = await fetchImpl(`${SERVICE_BASE}/search?${params}`, { method: 'GET', cache: 'no-store', signal, headers: { accept: 'application/json' } });
    const result = await requestJsonResponse(response);
    if (result.schema !== 'crystal-developer.iochem-search.v1' || !Array.isArray(result.results) || result.results.length > 20) throw new Error('The ioChem-BD search response did not match its bounded source schema.');
    const rows = result.results.map(row => summarize(row, intent));
    Object.defineProperty(rows, 'sourceTotalHits', { value: Number(result.totalSourceHits) || rows.length, enumerable: false });
    return rows;
  },
  async load(id, { fetchImpl = browserFetch, signal, summary } = {}) {
    fetchImpl = safeFetch(fetchImpl);
    const uuid = String(id || '').toLowerCase();
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u.test(uuid)) throw new TypeError('ioChem-BD loading requires the exact source item UUID.');
    const metadata = await requestJson(`/item/${encodeURIComponent(uuid)}`, { fetchImpl, signal });
    if (metadata.schema !== 'crystal-developer.iochem-item.v1' || metadata.entryUuid !== uuid || !/^\d{6,12}$/u.test(metadata.itemId)) throw new Error('The ioChem-BD item metadata identity is invalid.');
    const expectedFormula = summary?.metadata?.sourceFormula || (summary?.metadata?.matchedBy === 'ioChem-BD indexed exact formula field' ? summary.metadata.formula : null);
    if (expectedFormula && metadata.formula) {
      const { sameMolecularFormula } = await import('./query.mjs');
      if (!sameMolecularFormula(expectedFormula, metadata.formula)) throw new Error('The selected ioChem-BD item formula does not match the exact source formula query.');
    }
    const output = metadata.fields.find(field => field.key === 'gaussian-output');
    if (!output) throw new Error('This ioChem-BD item has no bounded Gaussian output containing stored MO coefficients.');
    if (output.bytes > MAX_OUTPUT_COMPRESSED_BYTES) throw new Error('The stored Gaussian output exceeds the browser file cap.');
    const cached = payloadCache.get(uuid);
    let payload, outputSha256, outputProviderChecksumVerified;
    if (cached) { payload = cached.payload; outputSha256 = cached.sha256; outputProviderChecksumVerified = cached.providerChecksumVerified; }
    else {
      const downloaded = await fetchFieldBytes(uuid, 'gaussian-output', { fetchImpl, signal });
      const raw = await decompressGzip(downloaded.bytes, MAX_OUTPUT_TEXT_BYTES, signal);
      const text = new TextDecoder('ascii', { fatal: true }).decode(raw);
      const parser = await import('../orbitals/gaussian-output.mjs');
      payload = parser.parseStoredGaussianOutput(text, { sourceItemId: metadata.itemId, sourceOutputSHA256: downloaded.sourceHash });
      outputSha256 = downloaded.sourceHash;
      if (payload?.source?.itemId !== metadata.itemId || payload?.source?.outputSHA256 !== outputSha256 || payload?.schema !== 'crystal-developer.stored-gaussian-sp-mo.v1') throw new Error('Parsed MO coefficients are not bound to the selected source file.');
      outputProviderChecksumVerified = downloaded.response.headers.get('x-iochem-provider-checksum-verified') === 'true';
      payloadCache.set(uuid, { payload, sha256: outputSha256, providerChecksumVerified: outputProviderChecksumVerified });
      while (payloadCache.size > MAX_DYNAMIC_DATASETS) payloadCache.delete(payloadCache.keys().next().value);
    }
    const dataset = fieldDataset(metadata, payload, outputSha256, outputProviderChecksumVerified);
    const preferred = dataset.fields.find(field => field.id === dataset.defaultFieldId);
    const atoms = payload.atoms;
    const recordData = xyzFromPayload(payload);
    const source = dataset.source;
    return {
      id: uuid, source: SOURCE_ID, title: `${metadata.title} · ${metadata.formula || 'formula unavailable'} · source item ${metadata.itemId}`,
      format: 'xyz', data: recordData, sourceUrl: metadata.sourceUrl, license: metadata.license || dataset.license,
      volume: { datasetId: dataset.id, fieldId: preferred.id }, orbitalDataset: dataset,
      metadata: { provider: 'ioChem-BD PubChemDFT', itemId: metadata.itemId, entryUuid: uuid,
        handle: metadata.handle, formula: metadata.formula || undefined, method: metadata.method || undefined, basis: metadata.basis || undefined,
        charge: metadata.charge || undefined, multiplicity: metadata.multiplicity || undefined,
        geometryDimension: 3, geometryUnits: 'angstrom', geometryType: 'source Gaussian Input orientation',
        sourceGeometryEntryId: uuid, sourceEnergyEntryId: uuid, sourceOutputSHA256: outputSha256,
        sourceOutputFile: source.sourceOutputFile, sourceMetadataUrl: metadata.metadataUrl,
        electronicDataFields: dataset.fields.map(field => field.id), references: dataset.references,
        provenance: dataset.provenance.description, orbitalIndex: preferred.orbitalIndex || null },
    };
  },
  async loadField(field, dataset, { fetchImpl = browserFetch, signal } = {}) {
    fetchImpl = safeFetch(fetchImpl);
    const remote = field?.remoteSource;
    if (!remote || remote.kind !== 'iochem-cube-gzip' || dataset?.providerId !== SOURCE_ID || remote.itemUuid !== dataset.source?.entryUuid
      || remote.itemId !== dataset.source?.id) throw new Error('The remote ioChem-BD field binding is invalid.');
    const { bytes, sourceHash, response } = await fetchFieldBytes(remote.itemUuid, 'density-cube', { fetchImpl, signal });
    if (bytes.byteLength !== remote.expectedBytes) throw new Error('The source CUBE byte count differs from the item bundle metadata.');
    const providerChecksum = response.headers.get('x-iochem-provider-checksum') || '';
    if (response.headers.get('x-iochem-provider-checksum-verified') !== 'true') throw new Error('The ioChem-BD density checksum was not verified by the source service.');
    if (remote.providerChecksum && providerChecksum.toLowerCase() !== remote.providerChecksum.toLowerCase()) throw new Error('The ioChem-BD provider checksum changed between metadata and content responses.');
    const compressedBytes = bytes.byteLength;
    const raw = await decompressGzip(bytes, 32 * 1024 * 1024, signal);
    return { itemId: remote.itemId, text: new TextDecoder('ascii', { fatal: true }).decode(raw), sourceHash, bytes: raw, compressedBytes };
  },
  sourceId: SOURCE_ID,
});

async function requestJsonResponse(response) {
  const bytes = await boundedBytes(response, MAX_JSON_BYTES);
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new Error('The ioChem-BD service returned invalid JSON.'); }
}

export function clearIochemRuntimeCache() { payloadCache.clear(); }
