import { parseCube, sampleCubeText } from './volume.mjs';
import { evaluateStoredGaussianMo, storedGaussianCube } from './stored-gaussian.mjs';
import { evaluateStoredQh9CcsdDensity, evaluateStoredQh9Mo, evaluateStoredQh9MoProjected, storedQh9Cube } from './stored-qh9.mjs';
import { iochemSpatialFields } from '../clients/iochem-spatial.mjs';

const MAX_MANIFEST_BYTES = 1_000_000;
const MAX_GEOMETRY_BYTES = 2 * 1024 * 1024;
const MAX_FIELD_BYTES = 32 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 3;
const MAX_CACHE_BYTES = 32 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 20_000;
const BOHR_ANGSTROM = 0.529177210903;
const cache = new Map();
let cacheBytes = 0;
const storedCalculationCache = new Map();
const MAX_STORED_CALCULATION_CACHE = 2;

function digestHex(buffer) { return [...new Uint8Array(buffer)].map(value => value.toString(16).padStart(2, '0')).join(''); }

async function sha256(buffer) {
  if (!globalThis.crypto?.subtle) throw new Error('This browser cannot verify calculation file integrity.');
  return digestHex(await crypto.subtle.digest('SHA-256', buffer));
}

async function fetchBounded(fetchImpl, url, limit, externalSignal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (externalSignal?.aborted) controller.abort();
  else externalSignal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { cache: 'no-store', signal: controller.signal });
    if (!response.ok) { await response.body?.cancel?.(); return { response, bytes: null }; }
    const length = Number(response.headers?.get?.('content-length'));
    if (Number.isFinite(length) && length > limit) { await response.body?.cancel?.(); throw new Error(`Response exceeds the ${limit.toLocaleString()} byte limit.`); }
    if (!response.body?.getReader) {
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength > limit) throw new Error(`Response exceeds the ${limit.toLocaleString()} byte limit.`);
      return { response, bytes: new Uint8Array(buffer) };
    }
    const reader = response.body.getReader(); const chunks = []; let total = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        total += value.byteLength;
        if (total > limit) { await reader.cancel(); throw new Error(`Response exceeds the ${limit.toLocaleString()} byte limit.`); }
        chunks.push(value);
      }
    } finally { reader.releaseLock?.(); }
    const bytes = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return { response, bytes };
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Orbital library request timed out or was cancelled.');
    throw error;
  } finally {
    clearTimeout(timer); externalSignal?.removeEventListener('abort', abort);
  }
}

function safeRelative(path) {
  if (typeof path !== 'string' || !path || path.length > 240 || path.startsWith('/') || path.includes('\\') || path.includes(':')) throw new Error('Orbital file path is not a safe library-relative path.');
  const parts = path.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || !/^[a-zA-Z0-9._-]+$/.test(part))) throw new Error('Orbital file path contains an invalid segment.');
  return parts.map(encodeURIComponent).join('/');
}

function validHash(value, label) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/i.test(value)) throw new Error(`${label} SHA-256 is missing or invalid.`);
  return value.toLowerCase();
}

function expandCompactQh9Fields(manifest) {
  if (!Array.isArray(manifest?.datasets)) return manifest;
  for (const dataset of manifest.datasets) {
    if (dataset?.providerId === 'cafes-qm9-spatial' && dataset.cafesSource) {
      const shared = manifest.cafesSpatialDefaults;
      if (!shared?.source || !shared?.provenance || !Array.isArray(shared.references)) throw new Error('CAFES shared source metadata is missing.');
      dataset.source = { ...shared.source, ...dataset.cafesSource };
      dataset.provenance = { ...shared.provenance, ...dataset.cafesProvenance };
      dataset.method = shared.method;
      dataset.basis = `${dataset.source.basis}; ${shared.basisDescription}`;
      dataset.license = shared.license;
      dataset.references = shared.references;
      delete dataset.cafesSource;
      delete dataset.cafesProvenance;
    }
    if (!dataset?.fieldDefaults) continue;
    const sharedFields = manifest.cafesSpatialDefaults?.fields;
    const local = dataset.fieldDefaults;
    const defaults = { ...sharedFields, ...local,
      evaluator: { ...sharedFields?.evaluator, ...local.evaluator,
        gridPolicy: local.evaluator?.gridPolicy ?? local.gridPolicy ?? sharedFields?.gridPolicy } };
    if (!Array.isArray(dataset.fields) || !defaults.evaluator || defaults.evaluator.type !== 'stored-qh9-rhf-mo') {
      throw new Error(`Dataset ${dataset.id} has malformed compact QH9 field metadata.`);
    }
    dataset.fields = dataset.fields.map(row => {
      if (Array.isArray(row)) {
        if (row.length !== 3 || !Number.isSafeInteger(row[0]) || row[0] < 1
          || !Number.isFinite(row[1]) || !Number.isFinite(row[2])) throw new Error(`Dataset ${dataset.id} has an invalid compact RHF MO row.`);
        const [sourceIndex, sourceOccupation, sourceEigenvalue] = row;
        return { file: defaults.file, compression: defaults.compression, bytes: defaults.bytes, sha256: defaults.sha256,
          textBytes: defaults.textBytes, textSHA256: defaults.textSHA256, geometryFrameSHA256: defaults.geometryFrameSHA256,
          probabilityAllowed: true, id: `rhf-mo-${sourceIndex}`, label: `Source RHF spatial MO ${sourceIndex}`,
          quantity: 'orbital', orbitalIndex: sourceIndex, sourceOccupation, sourceEigenvalue, sourceEnergyUnits: 'Hartree',
          sourceSpinInfo: defaults.sourceSpinInfo, units: 'bohr^-3/2', unitsBasis: defaults.moUnitsBasis,
          evaluator: { ...defaults.evaluator, sourceIndex } };
      }
      if (row === 'density') return { file: defaults.file, compression: defaults.compression, bytes: defaults.bytes, sha256: defaults.sha256,
        textBytes: defaults.textBytes, textSHA256: defaults.textSHA256, geometryFrameSHA256: defaults.geometryFrameSHA256,
        id: 'ccsd-density', label: 'Source spin-summed unrelaxed CCSD electron density', quantity: 'electron-density',
        units: 'electron/bohr^3', unitsBasis: defaults.densityUnitsBasis, probabilityAllowed: false, defaultIsovalue: 0.03,
        evaluator: { ...defaults.evaluator, type: 'stored-qh9-ccsd-density' } };
      throw new Error(`Dataset ${dataset.id} has an invalid compact QH9 field row.`);
    });
    delete dataset.fieldDefaults;
  }
  return manifest;
}

export { expandCompactQh9Fields };

function validateManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || !Array.isArray(manifest.datasets)) throw new Error('Orbital library manifest is malformed.');
  expandCompactQh9Fields(manifest);
  const seen = new Set();
  for (const dataset of manifest.datasets) {
    if (!dataset || typeof dataset.id !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(dataset.id) || seen.has(dataset.id)) throw new Error('Orbital library dataset IDs must be unique safe identifiers.');
    seen.add(dataset.id);
    if (!dataset.geometry || dataset.geometry.format !== 'xyz' || typeof dataset.geometry.data !== 'string' || dataset.geometry.units !== 'angstrom') throw new Error(`Dataset ${dataset.id} has no supported calculation geometry.`);
    if (new TextEncoder().encode(dataset.geometry.data).byteLength > MAX_GEOMETRY_BYTES) throw new Error(`Dataset ${dataset.id} geometry exceeds 2 MiB.`);
    if (!Array.isArray(dataset.fields)) throw new Error(`Dataset ${dataset.id} has no field list.`);
    const fieldIds = new Set();
    for (const field of dataset.fields) {
      if (!field || typeof field.id !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(field.id) || fieldIds.has(field.id)) throw new Error(`Dataset ${dataset.id} has an invalid field ID.`);
      fieldIds.add(field.id);
      if (!['orbital', 'electron-density', 'valence-electron-density'].includes(field.quantity)) throw new Error(`Field ${field.id} has an unsupported quantity.`);
      if (!field.file || !Number.isSafeInteger(field.bytes) || field.bytes < 1 || field.bytes > MAX_FIELD_BYTES || !Number.isSafeInteger(field.textBytes) || field.textBytes < 1 || field.textBytes > MAX_FIELD_BYTES) throw new Error(`Field ${field.id} exceeds the allowed volume size.`);
      if (field.compression !== 'gzip' && field.compression !== 'none' && field.compression !== undefined) throw new Error(`Field ${field.id} declares an unsupported compression format.`);
      const storedGaussian = field.evaluator?.type === 'stored-gaussian-sp-mo';
      const storedQh9Mo = field.evaluator?.type === 'stored-qh9-rhf-mo';
      const storedQh9Density = field.evaluator?.type === 'stored-qh9-ccsd-density';
      const storedCalculatedField = storedGaussian || storedQh9Mo || storedQh9Density;
      if (storedCalculatedField) {
        const sourceId = field.evaluator.sourceItemId;
        const sourceHash = storedGaussian ? field.evaluator.sourceOutputSHA256 : field.evaluator.sourceShardSHA256;
        if (!/\.json\.gz$/i.test(field.file) || field.compression !== 'gzip'
          || (storedGaussian || storedQh9Mo) && (!Number.isSafeInteger(field.evaluator.sourceIndex) || field.evaluator.sourceIndex < 1)
          || !/^[A-Za-z0-9._-]{1,80}$/.test(String(sourceId || ''))
          || storedGaussian && !validHash(sourceHash, `Field ${field.id} source output`)
          || (storedQh9Mo || storedQh9Density) && !validHash(sourceHash, `Field ${field.id} source shard`)) throw new Error(`Field ${field.id} has invalid stored-Gaussian evaluation metadata.`);
        const gridPolicy = field.evaluator.gridPolicy;
        if (!gridPolicy || !Number.isFinite(gridPolicy.spacingBohr) || gridPolicy.spacingBohr <= 0
          || !Number.isFinite(gridPolicy.marginBohr) || gridPolicy.marginBohr <= 0
          || !Number.isSafeInteger(gridPolicy.maxDimension) || gridPolicy.maxDimension < 2 || gridPolicy.maxDimension > 96
          || !Number.isSafeInteger(gridPolicy.maxVoxels) || gridPolicy.maxVoxels < 8 || gridPolicy.maxVoxels > 300_000) throw new Error(`Field ${field.id} has an invalid bounded evaluation-grid policy.`);
        if ((storedQh9Mo || storedQh9Density) && field.evaluator.aoConvention !== 'qh9') throw new Error(`Field ${field.id} has an unsupported stored-QH9 AO convention.`);
        if ((storedQh9Mo || storedQh9Density) && (!/^qm9_[0-9]{6}:frame-[0-9]{6}$/.test(String(field.evaluator.sourceSampleId || ''))
          || !validHash(field.evaluator.geometryFrameSHA256, `Field ${field.id} QH9 source geometry frame`))) throw new Error(`Field ${field.id} has invalid stored-QH9 sample/frame identity.`);
        if (storedQh9Mo && field.quantity !== 'orbital') throw new Error(`Field ${field.id} must retain the RHF molecular-orbital quantity.`);
        if (storedQh9Density && field.quantity !== 'electron-density') throw new Error(`Field ${field.id} must retain the source CCSD electron-density quantity.`);
      } else if (!/\.(?:cube|cub|dx)(?:\.gz)?$/i.test(field.file)) throw new Error(`Field ${field.id} must reference an inert CUBE, OpenDX, or reviewed stored Gaussian JSON asset.`);
      if (field.file.toLowerCase().endsWith('.gz') && field.compression !== 'gzip') throw new Error(`Field ${field.id} gzip filename and compression metadata disagree.`);
      safeRelative(field.file);
      validHash(field.sha256, `Field ${field.id} compressed`);
      validHash(field.textSHA256, `Field ${field.id} text`);
      if (field.units !== 'bohr^-3' && field.units !== 'bohr^-3/2' && field.units !== 'hartree' && field.units !== 'eV') {
        if (!String(field.units || '').trim() || String(field.units).length > 32) throw new Error(`Field ${field.id} has no usable units.`);
      }
      if (!storedCalculatedField) {
        if (!field.grid || !Array.isArray(field.grid.size) || field.grid.size.length !== 3 || field.grid.size.some(n => !Number.isSafeInteger(n) || n < 1)) throw new Error(`Field ${field.id} has invalid grid dimensions.`);
        const voxels = field.grid.size.reduce((a, b) => a * b, 1);
        if (!Number.isSafeInteger(voxels) || voxels > 1_000_000) throw new Error(`Field ${field.id} exceeds the one-million-voxel limit.`);
      }
    }
  }
  return manifest;
}

export async function loadOrbitalLibrary({ fetchImpl = globalThis.fetch, manifestUrl = './orbitals/library.json', signal } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('Fetch is unavailable for the local orbital library.');
  const url = new URL(manifestUrl, globalThis.location?.href || 'https://localhost/dataviewer/');
  const base = new URL('./', url);
  const actualOrigin = globalThis.location?.origin || base.origin;
  if (url.origin !== actualOrigin) throw new Error('Orbital manifest must be same-origin.');
  const { response, bytes } = await fetchBounded(fetchImpl, url.href, MAX_MANIFEST_BYTES, signal);
  if (!response.ok) throw new Error(`Orbital calculations are unavailable (HTTP ${response.status}).`);
  let manifest;
  try { manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new Error('Orbital library manifest is invalid JSON.'); }
  return validateManifest(manifest);
}

async function decompressBounded(buffer) {
  if (typeof globalThis.DecompressionStream !== 'function') throw new Error('Gzip volume decoding is not supported in this browser.');
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader(); const chunks = []; let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      total += value.byteLength;
      if (total > MAX_FIELD_BYTES) { await reader.cancel(); throw new Error('Decompressed orbital field exceeds 32 MiB.'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock?.(); }
  const output = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.byteLength; }
  return output;
}

function remember(key, value) {
  const size = value.bytes.byteLength + value.text.length * 2 + value.grid.values.byteLength;
  if (size > MAX_CACHE_BYTES) return value;
  if (cache.has(key)) { cacheBytes -= cache.get(key).cacheFootprint; cache.delete(key); }
  const cached = Object.freeze({ ...value, cacheFootprint: size });
  cache.set(key, cached); cacheBytes += size;
  while (cache.size > MAX_CACHE_ENTRIES || cacheBytes > MAX_CACHE_BYTES) {
    const oldest = cache.keys().next().value;
    cacheBytes -= cache.get(oldest).cacheFootprint; cache.delete(oldest);
  }
  return cached;
}

export async function loadOrbitalField(dataset, field, { fetchImpl = globalThis.fetch, baseUrl = './orbitals/', signal,
  projectStoredQh9Mo, freshStoredPayload = false } = {}) {
  if (!dataset || !field || !Array.isArray(dataset.fields) || !dataset.fields.includes(field)) throw new Error('Choose a field belonging to the selected calculation.');
  if (projectStoredQh9Mo !== undefined && (projectStoredQh9Mo?.id !== 'cafes-qh9-gpujs-projector@1'
    || typeof projectStoredQh9Mo.project !== 'function')) throw new TypeError('Unsupported stored-QH9 projector.');
  const key = `${dataset.id}/${field.id}${projectStoredQh9Mo ? '/projector:' + projectStoredQh9Mo.id : ''}`;
  if (!freshStoredPayload && !projectStoredQh9Mo && cache.has(key)) { const value = cache.get(key); cache.delete(key); cache.set(key, value); return value; }
  if (field.evaluator?.type === 'stored-gaussian-sp-mo' && field.runtimePayload) {
    const payload = field.runtimePayload;
    if (payload?.source?.itemId !== field.evaluator.sourceItemId
      || String(payload?.source?.outputSHA256 || '').toLowerCase() !== String(field.evaluator.sourceOutputSHA256 || '').toLowerCase()) {
      throw new Error('The in-memory Gaussian coefficients do not match the selected source item and output hash.');
    }
    const evaluated = await evaluateStoredGaussianMo(payload, field.evaluator.sourceIndex, { ...field.evaluator.gridPolicy, signal });
    const cubeText = storedGaussianCube(payload, evaluated, { label: `${dataset.name || dataset.id} · source MO ${field.evaluator.sourceIndex}` });
    const grid = parseCube(cubeText);
    if (grid.voxelCount !== evaluated.voxelCount || grid.atoms.length !== dataset.geometry.data.trim().split(/\r?\n/).length - 2) throw new Error('Evaluated source MO grid does not match its exact source geometry frame.');
    return remember(key, Object.freeze({ text: cubeText, bytes: new TextEncoder().encode(cubeText), format: 'cube', grid }));
  }
  if (field.remoteSource?.kind === 'iochem-cube-gzip') {
    const remote = await iochemSpatialFields.loadField(field, dataset, { fetchImpl, signal });
    if (remote.itemId !== field.remoteSource.itemId || remote.itemId !== dataset.source?.id
      || remote.compressedBytes !== field.remoteSource.expectedBytes) throw new Error('The retrieved source density is not bound to its compressed item-file metadata.');
    const sampled = sampleCubeText(remote.text, { stride: 2, maxSourceVoxels: 3_000_000, maxOutputVoxels: 300_000 });
    const grid = parseCube(sampled.text);
    const symbols = ['', 'H','He','Li','Be','B','C','N','O','F','Ne','Na','Mg','Al','Si','P','S','Cl','Ar','K','Ca','Sc','Ti','V','Cr','Mn','Fe','Co','Ni','Cu','Zn','Ga','Ge','As','Se','Br','Kr','Rb','Sr','Y','Zr','Nb','Mo','Tc','Ru','Rh','Pd','Ag','Cd','In','Sn','Sb','Te','I','Xe','Cs','Ba','La','Ce','Pr','Nd','Pm','Sm','Eu','Gd','Tb','Dy','Ho','Er','Tm','Yb','Lu','Hf','Ta','W','Re','Os','Ir','Pt','Au','Hg','Tl','Pb','Bi','Po','At','Rn','Fr','Ra','Ac','Th','Pa','U','Np','Pu','Am','Cm','Bk','Cf','Es','Fm','Md','No','Lr','Rf','Db','Sg','Bh','Hs','Mt','Ds','Rg','Cn','Nh','Fl','Mc','Lv','Ts','Og'];
    const geometryData = `${grid.atoms.length}\nSource CUBE atom block from ioChem-BD; source coordinate frame retained in angstrom.\n${grid.atoms.map(atom => {
      const symbol = symbols[atom.atomicNumber];
      if (!symbol || atom.position.some(value => !Number.isFinite(value))) throw new Error('The source density CUBE contains an invalid atom frame.');
      return `${symbol} ${atom.position.map(value => value.toFixed(10)).join(' ')}`;
    }).join('\n')}\n`;
    const geometryHash = await sha256(new TextEncoder().encode(geometryData).buffer);
    const sourceGeometry = { data: geometryData, units: 'angstrom', frameSHA256: geometryHash,
      frameDescription: 'Exact CUBE atom block in its own source orientation; not overlaid onto a separately rotated Gaussian Input orientation.' };
    const sourceSampling = { sourceFileName: field.remoteSource.sourceFileName, sourceCompressedSHA256: remote.sourceHash,
      sourceHeader: sampled.sourceHeader, sourceDimensions: sampled.sourceDimensions, displayDimensions: sampled.dimensions,
      sourceVoxelCount: sampled.sourceVoxelCount, displayedVoxelCount: sampled.voxelCount, stride: sampled.stride,
      sourceSpatialUnits: sampled.sourceUnits, scalarValuesUnchanged: sampled.valuesUnchanged,
      downsampling: `Every ${sampled.stride}rd source voxel along each grid axis; exact source values retained at sampled coordinates.` };
    return remember(key, Object.freeze({ text: sampled.text, bytes: new TextEncoder().encode(sampled.text), format: 'cube', grid,
      sourceGeometry, sourceSampling, sourceDownload: { provider: 'ioChem-BD Browse API', itemId: remote.itemId,
        entryUuid: field.remoteSource.itemUuid, fileName: field.remoteSource.sourceFileName,
        compressedBytes: remote.compressedBytes, compressedSHA256: remote.sourceHash,
        providerChecksumVerified: true,
        providerChecksum: field.remoteSource.providerChecksum, providerChecksumAlgorithm: field.remoteSource.providerChecksumAlgorithm,
        sourceUrl: dataset.source?.url, metadataUrl: dataset.source?.metadataUrl } }));
  }
  const relative = safeRelative(field.file);
  const base = new URL(baseUrl, globalThis.location?.href || 'https://localhost/dataviewer/');
  const url = new URL(relative, base);
  const actualOrigin = globalThis.location?.origin || base.origin;
  if (url.origin !== actualOrigin || !url.href.startsWith(base.href)) throw new Error('Orbital file must stay inside the same-origin library.');
  const storedGaussian = field.evaluator?.type === 'stored-gaussian-sp-mo';
  const storedQh9Mo = field.evaluator?.type === 'stored-qh9-rhf-mo';
  const storedQh9Density = field.evaluator?.type === 'stored-qh9-ccsd-density';
  if (storedGaussian || storedQh9Mo || storedQh9Density) {
    const sourceHash = storedGaussian ? field.evaluator.sourceOutputSHA256 : field.evaluator.sourceShardSHA256;
    const payloadKey = `${url.href}|${String(field.sha256).toLowerCase()}|${String(sourceHash).toLowerCase()}`;
    let payload = freshStoredPayload ? undefined : storedCalculationCache.get(payloadKey);
    if (payload) { storedCalculationCache.delete(payloadKey); storedCalculationCache.set(payloadKey, payload); }
    else {
      const { response, bytes: compressedBytes } = await fetchBounded(fetchImpl, url.href, MAX_FIELD_BYTES, signal);
      if (!response.ok) throw new Error(`Stored Gaussian coefficients are unavailable (HTTP ${response.status}).`);
      if (compressedBytes.byteLength !== field.bytes || compressedBytes.byteLength > MAX_FIELD_BYTES) throw new Error('Stored Gaussian compressed byte count does not match its manifest.');
      if (await sha256(compressedBytes.buffer) !== validHash(field.sha256, `Stored Gaussian ${field.id} compressed`)) throw new Error('Stored Gaussian compressed asset integrity check failed.');
      const rawBytes = field.compression === 'gzip' ? await decompressBounded(compressedBytes.buffer) : compressedBytes;
      if (rawBytes.byteLength !== field.textBytes || rawBytes.byteLength > MAX_FIELD_BYTES) throw new Error('Stored Gaussian decoded byte count does not match its manifest.');
      if (await sha256(rawBytes.buffer) !== validHash(field.textSHA256, `Stored Gaussian ${field.id} text`)) throw new Error('Stored Gaussian decoded asset integrity check failed.');
      try { payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBytes)); }
      catch { throw new Error('Stored Gaussian same-origin asset is invalid JSON.'); }
      const sourceIdentityMatches = storedGaussian
        ? payload?.source?.itemId === field.evaluator.sourceItemId
          && String(payload?.source?.outputSHA256 || '').toLowerCase() === String(field.evaluator.sourceOutputSHA256).toLowerCase()
        : payload?.source?.moleculeId === field.evaluator.sourceItemId
          && String(payload?.source?.shardSHA256 || '').toLowerCase() === String(field.evaluator.sourceShardSHA256).toLowerCase()
          && payload?.source?.sampleId === field.evaluator.sourceSampleId
          && String(payload?.source?.geometryFrameSHA256 || '').toLowerCase() === String(field.evaluator.geometryFrameSHA256).toLowerCase()
          && String(dataset.geometry.frameSHA256 || '').toLowerCase() === String(field.evaluator.geometryFrameSHA256).toLowerCase()
          && payload?.aoConvention === field.evaluator.aoConvention;
      if (!sourceIdentityMatches) throw new Error('Stored Gaussian payload source identity does not match the selected field.');
      if (!freshStoredPayload) {
        storedCalculationCache.set(payloadKey, payload);
        while (storedCalculationCache.size > MAX_STORED_CALCULATION_CACHE) storedCalculationCache.delete(storedCalculationCache.keys().next().value);
      }
    }
    const evaluated = storedGaussian ? await evaluateStoredGaussianMo(payload, field.evaluator.sourceIndex, { ...field.evaluator.gridPolicy, signal })
      : storedQh9Mo ? projectStoredQh9Mo
        ? await evaluateStoredQh9MoProjected(payload, field.evaluator.sourceIndex, projectStoredQh9Mo, { ...field.evaluator.gridPolicy, signal })
        : await evaluateStoredQh9Mo(payload, field.evaluator.sourceIndex, { ...field.evaluator.gridPolicy, signal })
        : await evaluateStoredQh9CcsdDensity(payload, { ...field.evaluator.gridPolicy, signal });
    const text = storedGaussian ? storedGaussianCube(payload, evaluated, { label: `${dataset.name || dataset.id} · source MO ${field.evaluator.sourceIndex}` })
      : storedQh9Cube(payload, evaluated, { label: `${dataset.name || dataset.id} · ${storedQh9Mo ? `source RHF MO ${field.evaluator.sourceIndex}` : 'source CCSD electron density'}` });
    const grid = parseCube(text);
    if (grid.voxelCount !== evaluated.voxelCount || grid.atoms.length !== dataset.geometry.data.trim().split(/\r?\n/).length - 2) throw new Error('Evaluated stored Gaussian grid does not match its source geometry frame.');
    const generatedBytes = new TextEncoder().encode(text);
    const result = Object.freeze({ text, bytes: generatedBytes, format: 'cube', grid,
      ...(evaluated.projection ? { projection:evaluated.projection } : {}) });
    return projectStoredQh9Mo ? result : remember(key,result);
  }
  const { response, bytes: compressedBytes } = await fetchBounded(fetchImpl, url.href, MAX_FIELD_BYTES, signal);
  if (!response.ok) throw new Error(`Orbital field is unavailable (HTTP ${response.status}).`);
  if (compressedBytes.byteLength !== field.bytes || compressedBytes.byteLength > MAX_FIELD_BYTES) throw new Error('Orbital field byte count does not match its manifest.');
  if (await sha256(compressedBytes.buffer) !== validHash(field.sha256, `Field ${field.id} compressed`)) throw new Error('Orbital field integrity check failed.');
  const rawBytes = field.compression === 'gzip' ? await decompressBounded(compressedBytes.buffer) : compressedBytes;
  if (rawBytes.byteLength !== field.textBytes || rawBytes.byteLength > MAX_FIELD_BYTES) throw new Error('Orbital field decoded byte count does not match its manifest.');
  if (await sha256(rawBytes.buffer) !== validHash(field.textSHA256, `Field ${field.id} text`)) throw new Error('Decoded orbital field integrity check failed.');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(rawBytes);
  const format = /\.dx(?:\.gz)?$/i.test(field.file) ? 'dx' : 'cube';
  const { parseOpenDx } = await import('./volume.mjs');
  const grid = format === 'cube' ? parseCube(text) : parseOpenDx(text);
  if (field.grid.size.some((dimension, i) => grid.dimensions[i] !== dimension)) throw new Error('Orbital grid dimensions do not match the manifest.');
  if (Array.isArray(field.grid.originBohr)) {
    if (field.grid.originBohr.length !== 3 || field.grid.originBohr.some((value, i) => !Number.isFinite(value) || Math.abs(grid.origin[i] - value * BOHR_ANGSTROM) > 1e-5)) throw new Error('Orbital grid origin does not match the manifest.');
  }
  if (Array.isArray(field.grid.axesBohr)) {
    if (field.grid.axesBohr.length !== 3 || field.grid.axesBohr.some((row, i) => !Array.isArray(row) || row.length !== 3 || row.some((value, j) => !Number.isFinite(value) || Math.abs(grid.axes[i][j] - value * BOHR_ANGSTROM) > 1e-5))) throw new Error('Orbital grid axes do not match the manifest.');
  }
  return remember(key, Object.freeze({ text, bytes: rawBytes, format, grid }));
}

export function orbitalLibraryState() { return Object.freeze({ entries: cache.size, bytes: cacheBytes, maxEntries: MAX_CACHE_ENTRIES, maxBytes: MAX_CACHE_BYTES }); }

export const ORBITAL_LIBRARY_LIMITS = Object.freeze({ maxManifestBytes: MAX_MANIFEST_BYTES, maxGeometryBytes: MAX_GEOMETRY_BYTES, maxFieldBytes: MAX_FIELD_BYTES, maxCacheEntries: MAX_CACHE_ENTRIES, maxCacheBytes: MAX_CACHE_BYTES });
