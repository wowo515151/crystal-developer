const SAMPLE_ID = /^qm9_\d{6}:frame-\d{6}$/;
const HASH = /^[a-f0-9]{64}$/;
const PROFILE_SAMPLE_PINS = Object.freeze([
  Object.freeze({ sampleId: 'qm9_000001:frame-000217', sourceIndex: 1 }),
  Object.freeze({ sampleId: 'qm9_000002:frame-000226', sourceIndex: 1 })
]);

export function isCafesQh9ProfileSample(sampleId, sourceIndex) {
  return PROFILE_SAMPLE_PINS.some(row => row.sampleId === sampleId && row.sourceIndex === sourceIndex);
}

export function summarizeCafesGpuAdapterMetadata(rows) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.some(row => !row
    || !HASH.test(row.reportedAdapterMetadataSHA256 ?? '')
    || !['reported-fallback','reported-not-fallback','not-exposed'].includes(row.fallbackAdapterStatus)
    || !['reported-fallback','software','physical-candidate-unverified','unclassified'].includes(row.adapterClass)
    || (row.fallbackAdapterStatus === 'reported-fallback') !== (row.adapterClass === 'reported-fallback'))) {
    throw Object.assign(Error('GPUJS_RESULT'), { code: 'GPUJS_RESULT' });
  }
  const hashes = new Set(rows.map(row => row.reportedAdapterMetadataSHA256));
  const classes = [...new Set(rows.map(row => row.adapterClass))];
  return Object.freeze({ sameReportedAdapterMetadata: hashes.size === 1,
    reportedAdapterMetadataSHA256: hashes.size === 1 ? rows[0].reportedAdapterMetadataSHA256 : null,
    adapterClassification: classes.length === 1 ? classes[0] : 'mixed',
    reportedFallbackAdapter: rows.some(row => row.fallbackAdapterStatus === 'reported-fallback'),
    physicalDeviceIdentityConfirmed: false,
    identityLimit: 'A matching vendor/architecture/device metadata digest does not prove the same physical GPU or GPUDevice object.' });
}

function snapshotRecord(value, expected) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return false;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== expected.length || !keys.every(key => typeof key === 'string' && expected.includes(key))) return false;
  const snapshot = Object.create(null);
  for (const key of expected) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) return false;
      snapshot[key] = descriptor.value;
  }
  return snapshot;
}

function snapshotDenseArray(value, minimum, maximum) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length < minimum || value.length > maximum) return false;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== value.length + 1 || !keys.includes('length')) return false;
  const snapshot = new Array(value.length);
  for (let index = 0; index < value.length; index++) {
    const key = String(index);
    if (!keys.includes(key)) return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) return false;
    snapshot[index] = descriptor.value;
  }
  return snapshot;
}

function snapshotSelection(value) {
  const record = snapshotRecord(value, ['indices', 'sampleId', 'sourceIndex']);
  if (!record || typeof record.sampleId !== 'string' || !SAMPLE_ID.test(record.sampleId)
    || !Number.isSafeInteger(record.sourceIndex) || record.sourceIndex < 1 || record.sourceIndex > 256) return false;
  const indices = snapshotDenseArray(record.indices, 1, 32);
  if (!indices || indices.some(index => !Number.isSafeInteger(index) || index < 0 || index >= 35000)
    || new Set(indices).size !== indices.length) return false;
  return Object.freeze({ sampleId: record.sampleId, sourceIndex: record.sourceIndex, indices: Object.freeze(indices) });
}

export function normalizeCafesQh9BenchmarkSelection(input) {
  let samples;
  const direct = snapshotSelection(input);
  if (direct) samples = [direct];
  else {
    const outer = snapshotRecord(input, ['samples']);
    const rawSamples = outer && snapshotDenseArray(outer.samples, 1, 2);
    if (!rawSamples) throw Object.assign(Error('GPUJS_INPUT'), { code: 'GPUJS_INPUT' });
    samples = rawSamples.map(snapshotSelection);
    if (samples.some(sample => !sample)) throw Object.assign(Error('GPUJS_INPUT'), { code: 'GPUJS_INPUT' });
  }
  if (new Set(samples.map(sample => sample.sampleId)).size !== samples.length) throw Object.assign(Error('GPUJS_INPUT'), { code: 'GPUJS_INPUT' });
  if (samples.some(sample => !isCafesQh9ProfileSample(sample.sampleId, sample.sourceIndex)))
    throw Object.assign(Error('COVERAGE_UNAVAILABLE'), { code: 'COVERAGE_UNAVAILABLE' });
  return samples;
}

export function compareCafesQh9BenchmarkFields(cpuValues, gpuValues) {
  if (!cpuValues || !gpuValues || !Number.isSafeInteger(cpuValues.length) || cpuValues.length < 1 || cpuValues.length > 35000
    || gpuValues.length !== cpuValues.length) throw Object.assign(Error('GPUJS_RESULT'), { code: 'GPUJS_RESULT' });
  let maxAbsoluteError = 0, maxRelativeError = 0, maxAllowedError = 0;
  for (let i = 0; i < cpuValues.length; i++) {
    const cpu = cpuValues[i], gpu = gpuValues[i];
    if (!Number.isFinite(cpu) || !Number.isFinite(gpu)) throw Object.assign(Error('GPUJS_RESULT'), { code: 'GPUJS_RESULT' });
    const absolute = Math.abs(cpu - gpu);
    const scale = Math.max(Math.abs(cpu), Math.abs(gpu));
    const allowed = 1e-6 + 2e-6 * scale;
    maxAbsoluteError = Math.max(maxAbsoluteError, absolute);
    maxRelativeError = Math.max(maxRelativeError, scale === 0 ? 0 : absolute / scale);
    maxAllowedError = Math.max(maxAllowedError, allowed);
    if (absolute > allowed) throw Object.assign(Error('GPUJS_FIELD_PARITY'), { code: 'GPUJS_FIELD_PARITY' });
  }
  return Object.freeze({ voxels: cpuValues.length, maxAbsoluteError, maxRelativeError,
    comparison: 'per-voxel |cpu-gpu| <= 1e-6 + 2e-6 * max(|cpu|,|gpu|); implementation screen only, not scientific accuracy' });
}

async function boundedResponseBytes(response, maximumBytes) {
  const length = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(length) && length > maximumBytes) {
    await response.body?.cancel?.();
    throw Object.assign(Error('DEPLOYMENT_EVIDENCE_INVALID'), { code: 'DEPLOYMENT_EVIDENCE_INVALID' });
  }
  if (!response.body?.getReader) {
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > maximumBytes) throw Object.assign(Error('DEPLOYMENT_EVIDENCE_INVALID'), { code: 'DEPLOYMENT_EVIDENCE_INVALID' });
    return bytes;
  }
  const reader = response.body.getReader(), chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximumBytes) {
        await reader.cancel();
        throw Object.assign(Error('DEPLOYMENT_EVIDENCE_INVALID'), { code: 'DEPLOYMENT_EVIDENCE_INVALID' });
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock?.(); }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes.buffer;
}

async function boundedJson(fetchImpl, url, maximumBytes, signal) {
  const response = await fetchImpl(url, { credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal });
  if (!response.ok || response.type === 'opaque') throw Object.assign(Error('DEPLOYMENT_EVIDENCE_UNAVAILABLE'), { code: 'DEPLOYMENT_EVIDENCE_UNAVAILABLE' });
  const bytes = await boundedResponseBytes(response, maximumBytes);
  if (bytes.byteLength < 2) throw Object.assign(Error('DEPLOYMENT_EVIDENCE_INVALID'), { code: 'DEPLOYMENT_EVIDENCE_INVALID' });
  return { bytes, value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) };
}

async function verifyAsset(fetchImpl, url, expected, origin, signal) {
  const parsed = new URL(url);
  if (parsed.origin !== origin) throw Object.assign(Error('DEPLOYMENT_EVIDENCE_INVALID'), { code: 'DEPLOYMENT_EVIDENCE_INVALID' });
  const response = await fetchImpl(parsed, { credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal });
  if (!response.ok || response.type === 'opaque') throw Object.assign(Error('DEPLOYMENT_EVIDENCE_UNAVAILABLE'), { code: 'DEPLOYMENT_EVIDENCE_UNAVAILABLE' });
  const bytes = await boundedResponseBytes(response, expected.bytes);
  if (bytes.byteLength !== expected.bytes || await sha256(bytes) !== expected.sha256)
    throw Object.assign(Error('DEPLOYMENT_ASSET_MISMATCH'), { code: 'DEPLOYMENT_ASSET_MISMATCH' });
}

async function sha256(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
}

export async function loadCafesQh9DeploymentEvidence({ fetchImpl = globalThis.fetch, baseUrl = '../', signal,
  locationRef = globalThis.location, moduleUrl, workerUrl } = {}) {
  if (!locationRef?.origin || !globalThis.crypto?.subtle) throw Object.assign(Error('DEPLOYMENT_EVIDENCE_UNAVAILABLE'), { code: 'DEPLOYMENT_EVIDENCE_UNAVAILABLE' });
  const base = new URL(baseUrl, locationRef.href);
  if (base.origin !== locationRef.origin) throw Object.assign(Error('DEPLOYMENT_EVIDENCE_INVALID'), { code: 'DEPLOYMENT_EVIDENCE_INVALID' });
  const releaseUrl = new URL('site-release.json', base), inventoryUrl = new URL('site-inventory.json', base);
  if (releaseUrl.origin !== locationRef.origin || inventoryUrl.origin !== locationRef.origin) throw Object.assign(Error('DEPLOYMENT_EVIDENCE_INVALID'), { code: 'DEPLOYMENT_EVIDENCE_INVALID' });
  const [release, inventory] = await Promise.all([
    boundedJson(fetchImpl, releaseUrl, 8 * 1024 * 1024, signal),
    boundedJson(fetchImpl, inventoryUrl, 8 * 1024 * 1024, signal)
  ]);
  const releaseHash = await sha256(release.bytes), inventoryHash = await sha256(inventory.bytes);
  const entry = Array.isArray(inventory.value?.files) ? inventory.value.files.filter(file => file?.path === 'site-release.json') : [];
  const requiredPaths = ['dataviewer/solvers/adapters/cafes-qh9-orbital-gpujs-adapter.mjs',
    'dataviewer/solvers/adapters/gpujs-qh9-orbital-worker.js', 'dataviewer/solvers/app.mjs',
    'dataviewer/solvers/index.html', 'dataviewer/orbitals/library.json'];
  const artifacts = requiredPaths.map(path => {
    const rows = inventory.value?.files?.filter(file => file?.path === path) ?? [];
    const releaseRows = release.value?.payloadBeforeSiteMetadata?.filter(file => file?.path === path) ?? [];
    if (rows.length !== 1 || releaseRows.length !== 1 || rows[0]?.bytes !== releaseRows[0]?.bytes
      || rows[0]?.sha256 !== releaseRows[0]?.sha256 || !Number.isSafeInteger(rows[0]?.bytes)
      || !HASH.test(rows[0]?.sha256 ?? '')) return null;
    return Object.freeze({ path, bytes: rows[0].bytes, sha256: rows[0].sha256 });
  });
  const sourceCommit = release.value?.source?.commit;
  if (release.value?.schema !== 1 || inventory.value?.schema !== 1 || inventory.value?.release !== 'site-release.json'
    || entry.length !== 1 || entry[0]?.bytes !== release.bytes.byteLength || entry[0]?.sha256 !== releaseHash
    || typeof sourceCommit !== 'string' || !/^[a-f0-9]{40}$/.test(sourceCommit)
    || inventory.value?.source?.commit !== sourceCommit || artifacts.some(value => value === null)) {
    throw Object.assign(Error('DEPLOYMENT_EVIDENCE_INVALID'), { code: 'DEPLOYMENT_EVIDENCE_INVALID' });
  }
  const moduleArtifact = artifacts.find(row => row.path === requiredPaths[0]);
  const workerArtifact = artifacts.find(row => row.path === requiredPaths[1]);
  if (!moduleUrl || !workerUrl || new URL(moduleUrl).href !== new URL(moduleArtifact.path, base).href
    || new URL(workerUrl).href !== new URL(workerArtifact.path, base).href)
    throw Object.assign(Error('DEPLOYMENT_EVIDENCE_INVALID'), { code: 'DEPLOYMENT_EVIDENCE_INVALID' });
  await Promise.all([verifyAsset(fetchImpl, moduleUrl, moduleArtifact, locationRef.origin, signal),
    verifyAsset(fetchImpl, workerUrl, workerArtifact, locationRef.origin, signal)]);
  return Object.freeze({ origin: locationRef.origin, sourceCommit, releaseId: release.value.releaseId ?? null,
    releasePath: 'site-release.json', releaseSHA256: releaseHash, inventoryPath: 'site-inventory.json',
    inventorySHA256: inventoryHash, inventoryBindsRelease: true, artifacts,
    trustLimit: 'same-origin release inventory binding; not an independent signature or deployment authorization' });
}
