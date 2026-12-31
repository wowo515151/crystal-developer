const SAMPLE_ID = /^qm9_\d{6}:frame-\d{6}$/;
const HASH = /^[a-f0-9]{64}$/;
const PROFILE_SAMPLE_PINS = Object.freeze([
  Object.freeze({ sampleId: 'qm9_000001:frame-000217', sourceIndex: 1,
    dimensions: Object.freeze([27, 28, 27]), originBohr: Object.freeze([-5.7561241301, -4.1739487518, -5.7416292213]),
    geometryFrameSHA256: '21ef6e46827ea20bc99f6289fdfa1ad7a7c1df136e715512ad476d190ba22d42',
    payloadSHA256: '0b3e3d495ff6ae464e18ed7cf1825661ff2aac1fbcf02346c9bc23a8cf43083c',
    decodedPayloadSHA256: '96075e4df5fc03d3d853c4b6a37e0f62aae01b32350741f4252d148bb078d52a' }),
  Object.freeze({ sampleId: 'qm9_000002:frame-000226', sourceIndex: 1,
    dimensions: Object.freeze([27, 25, 26]), originBohr: Object.freeze([-6.0714095196, -1.9800069045, -4.9747743855]),
    geometryFrameSHA256: 'e6b40ea21e6bfef3a98b30edc57c72a80fde5b765fe64b5629f4c4b0787f4de7',
    payloadSHA256: 'c2ecc3c016d3ad78cd651375a9b45e92fb3cd5450bb3c0c36935eb30472c77f0',
    decodedPayloadSHA256: '6c4920ca3073348fc047d8bf6018b36c4771b77665a0f16e4f1a6dd5f8308bb1' })
]);
const SOURCE_SHARD = '235936b82a65f8b7f6ae3baa9f563b9e1e7100f59bdbbd47171be5e40f844bb8';

// The two CUBE headers use positive counts and ten decimal places in bohr.
// Compare the parsed coordinates after the same conversion used by volume.mjs.
const BOHR_ANGSTROM = 0.529177210903;
const GRID_STEP = 0.45 * BOHR_ANGSTROM;

function validSavedGrid(value, count, pin) {
  const grid = snapshotRecord(value, ['dimensions', 'originAngstrom', 'axesAngstrom', 'inputUnits', 'units']);
  if (!grid || grid.units !== 'angstrom' || grid.inputUnits !== 'bohr') return false;
  const shape = snapshotDenseArray(grid.dimensions, 3, 3);
  const origin = snapshotDenseArray(grid.originAngstrom, 3, 3);
  const axes = snapshotDenseArray(grid.axesAngstrom, 3, 3);
  if (!shape || !origin || !axes || shape[0] * shape[1] * shape[2] !== count) return false;
  return shape.every((size, i) => {
    if (size !== pin.dimensions[i] || origin[i] !== pin.originBohr[i] * BOHR_ANGSTROM) return false;
    const vector = snapshotDenseArray(axes[i], 3, 3);
    return vector && vector.every((component, j) => component === (i === j ? GRID_STEP : 0));
  });
}

export function isCafesQh9ProfileSample(sampleId, sourceIndex) {
  return PROFILE_SAMPLE_PINS.some(row => row.sampleId === sampleId && row.sourceIndex === sourceIndex);
}

// Saved labels are mutable. Credit a route only when the local receipt
// agrees with the worker host and the retained CPU reference.
function checkComparisonBackend(row, pin) {
  // stored-qh9 flushes at the row cap and again after each x-plane.
  // The packed-grid estimate is a lower bound, not the observed batch count.
  const [nx, ny, nz] = pin.dimensions;
  const batchCount = nx * Math.ceil(ny * nz / 2048);
  if (row.maxGpuRowsPerBatch !== 2048 || row.gpuProjectionBatchCount !== batchCount
      || row.gridSlabsAtWorkerBatchCap !== Math.ceil(row.voxelCount / 2048))
    throw new TypeError('Inconsistent CAFES projection batch evidence.');
  // A saved route can be restamped. Only the host's exact, inert wire record
  // can explain CPU fallback. No error, cancellation or stale device fields.
  const gpu = snapshotRecord(row.gpu, ['backend', 'elapsedMs', 'reportedAdapterMetadataSHA256',
    'adapterClass', 'fallbackAdapterStatus', 'fallbackReason', 'dispatches', 'submissions',
    'readbacks', 'projectionBatchElapsedMs', 'projectionGridElapsedMs', 'cleanup', 'measurementGroup', 'limits']);
  const counts = [gpu?.dispatches, gpu?.submissions, gpu?.readbacks];
  if (gpu?.backend === 'webgpu' && row.comparisonBackends === 'cpu-retained-qh9 versus webgpu'
      && gpu.measurementGroup === 'webgpu-device-unqualified' && gpu.cleanup === 'completed'
      && gpu.fallbackReason === null && counts.every(n => Number.isSafeInteger(n) && n >= batchCount)) {
    summarizeCafesGpuAdapterMetadata([gpu]);
    return 'webgpu';
  }
  if (gpu?.backend === 'cpu-fallback' && row.comparisonBackends === 'cpu-retained-qh9 versus cpu-fallback'
      && gpu.measurementGroup === 'cpu-fallback-no-gpu-measurement' && gpu.cleanup === 'not-applicable-cpu-fallback'
      && gpu.limits === null && ['browser-worker-unavailable', 'webgpu-api-unavailable',
        'gpu-worker-construction-unavailable', 'gpujs-unavailable', 'gpujs-runtime', 'gpujs-fallback'].includes(gpu.fallbackReason)
      && gpu.reportedAdapterMetadataSHA256 === null && gpu.adapterClass === 'not-used'
      && gpu.fallbackAdapterStatus === 'not-exposed' && counts.every(n => n === 0)) return 'cpu-fallback';
  throw new TypeError('Inconsistent CAFES backend evidence.');
}

// Build the public document from fixed text and aggregate backend counts.
// Keep selection, timings, device evidence and arbitrary strings in the local receipt.
export function cafesComparisonSummary(result) {
  const evidence = result?.provenance;
  const samples = evidence?.samples;
  if (evidence?.cafesGpuPairedQualification !== 1 || evidence.engine !== 'CAFES-QM9 retained stored-QH9 field comparison'
      || evidence.hardwareGainEligible !== false || evidence.scientificAccuracy !== 'not-qualified'
      || !Array.isArray(samples) || samples.length < 1 || samples.length > PROFILE_SAMPLE_PINS.length
      || samples.length !== evidence.sampleCount) throw new TypeError('Expected a completed CAFES field comparison.');
  const seen = new Set();
  let webgpu = 0, cpuFallback = 0;
  for (const row of samples) {
    if (!isCafesQh9ProfileSample(row?.sampleId, row?.sourceIndex) || seen.has(row.sampleId)
        || row.fieldUnits !== 'bohr^-3/2' || row.cpu?.backend !== 'cpu-retained-qh9'
        || !Number.isSafeInteger(row.voxelCount) || row.voxelCount < 1 || row.voxelCount > 35000
        || row.comparison?.voxels !== row.voxelCount || !Number.isFinite(row.comparison.maxAbsoluteError)
        || row.comparison.maxAbsoluteError < 0 || !Number.isFinite(row.comparison.maxRelativeError)
        || row.comparison.maxRelativeError < 0 || row.comparison.maxRelativeError > 2) throw new TypeError('Incomplete CAFES field evidence.');
    const pin = PROFILE_SAMPLE_PINS.find(sample => sample.sampleId === row.sampleId);
    if (row.sourceShardSHA256 !== SOURCE_SHARD || row.geometryFrameSHA256 !== pin.geometryFrameSHA256
        || row.payloadSHA256 !== pin.payloadSHA256 || row.decodedPayloadSHA256 !== pin.decodedPayloadSHA256
        || !validSavedGrid(row.grid, row.voxelCount, pin)) throw new TypeError('Invalid CAFES source or grid.');
    // Retained voxels can contradict the full-grid claim even after JSON round-trip.
    const selected = snapshotDenseArray(row.selectedValues, 1, 32);
    if (!selected) throw new TypeError('Missing CAFES voxel evidence.');
    const indices = new Set();
    for (const value of selected) {
      const point = snapshotRecord(value, ['index', 'cpuValue', 'gpuValue']);
      if (!point || !Number.isSafeInteger(point.index) || point.index < 0
          || point.index >= row.voxelCount || indices.has(point.index))
        throw new TypeError('Invalid CAFES voxel index.');
      indices.add(point.index);
      const observed = compareCafesQh9BenchmarkFields([point.cpuValue], [point.gpuValue]);
      if (observed.maxAbsoluteError > row.comparison.maxAbsoluteError
          || observed.maxRelativeError > row.comparison.maxRelativeError)
        throw new TypeError('CAFES voxel exceeds reported error.');
    }
    if (Math.max(...indices) !== row.maximumSelectedIndex)
      throw new TypeError('Inconsistent CAFES voxel range.');
    seen.add(row.sampleId);
    if (checkComparisonBackend(row, pin) === 'webgpu') webgpu++;
    else cpuFallback++;
  }
  return {
    schema: 'cafes-field-summary@1',
    method: 'Stored RHF molecular orbital on a bounded grid in the QH9 basis',
    fieldUnits: 'bohr^-3/2',
    reference: 'CPU',
    comparisons: { webgpu, cpuFallback },
    screen: 'The local run reported agreement at every voxel within 1e-6 + 2e-6 times the larger absolute amplitude.',
    scope: 'CPU fallback compares CPU evaluations. Hardware identity, acceleration and scientific accuracy remain unverified.',
    source: 'Tenghui Li and Chong Sun, CAFES-QM9 v1.0.0, https://doi.org/10.5281/zenodo.23068308',
    paper: 'https://doi.org/10.48550/arXiv.2610.00943',
    license: 'CC BY 4.0 https://creativecommons.org/licenses/by/4.0/',
    changes: 'Selected one frame per molecule from the first shard, converted records to JSON and sampled stored fields on bounded grids.'
  };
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
    'dataviewer/solvers/index.html', 'dataviewer/orbitals/library.json',
    'dataviewer/solvers/adapter-contract.mjs', 'dataviewer/solvers/adapters/cafes-qh9-benchmark-evidence.mjs'];
  const inventoryFiles = inventory.value?.files, releaseFiles = release.value?.payloadBeforeSiteMetadata;
  if (!Array.isArray(inventoryFiles) || !Array.isArray(releaseFiles))
    throw Object.assign(Error('DEPLOYMENT_EVIDENCE_INVALID'), { code: 'DEPLOYMENT_EVIDENCE_INVALID' });
  const artifacts = requiredPaths.map(path => {
    const maximumBytes = path === 'dataviewer/orbitals/library.json' ? 1_000_000 : 1024 * 1024;
    const rows = inventoryFiles.filter(file => file?.path === path);
    const releaseRows = releaseFiles.filter(file => file?.path === path);
    if (rows.length !== 1 || releaseRows.length !== 1 || rows[0]?.bytes !== releaseRows[0]?.bytes
      || rows[0]?.sha256 !== releaseRows[0]?.sha256 || !Number.isSafeInteger(rows[0]?.bytes)
      || rows[0].bytes < 1 || rows[0].bytes > maximumBytes || typeof rows[0].sha256 !== 'string'
      || !HASH.test(rows[0].sha256)) return null;
    return Object.freeze({ path, bytes: rows[0].bytes, sha256: rows[0].sha256 });
  });
  const sourceCommit = release.value?.source?.commit;
  if (release.value?.schema !== 1 || inventory.value?.schema !== 1 || inventory.value?.release !== 'site-release.json'
    || entry.length !== 1 || entry[0]?.bytes !== release.bytes.byteLength || entry[0]?.sha256 !== releaseHash
    || typeof sourceCommit !== 'string' || !/^[a-f0-9]{40}$/.test(sourceCommit)
    || inventory.value?.source?.commit !== sourceCommit || artifacts.some(value => value === null)) {
    throw Object.assign(Error('DEPLOYMENT_EVIDENCE_INVALID'), { code: 'DEPLOYMENT_EVIDENCE_INVALID' });
  }
  // Pages stamps the dynamic import and the worker constructor with the
  // same commit. Plain inventory paths identify bytes, not the module URLs.
  const entries = [moduleUrl, workerUrl].map((url, i) => {
    const asset = artifacts[i];
    return { asset, url: url && new URL(url).href, plain: new URL(asset.path, base).href };
  });
  const suffix = '?v=' + sourceCommit;
  const versioned = entries.every(entry => entry.url === entry.plain + suffix);
  if (!versioned && !entries.every(entry => entry.url === entry.plain))
    throw Object.assign(Error('DEPLOYMENT_EVIDENCE_INVALID'), { code: 'DEPLOYMENT_EVIDENCE_INVALID' });
  // A cache may serve different bytes for the stamped request. Check the
  // exact pair as well as every canonical file bound by the inventory.
  const checks = artifacts.map(asset =>
    verifyAsset(fetchImpl, new URL(asset.path, base), asset, locationRef.origin, signal));
  if (versioned) for (const {asset,url} of entries)
    checks.push(verifyAsset(fetchImpl, url, asset, locationRef.origin, signal));
  await Promise.all(checks);
  return Object.freeze({ origin: locationRef.origin, sourceCommit, releaseId: release.value.releaseId ?? null,
    releasePath: 'site-release.json', releaseSHA256: releaseHash, inventoryPath: 'site-inventory.json',
    inventorySHA256: inventoryHash, inventoryBindsRelease: true, artifacts,
    trustLimit: 'same-origin release inventory binding; not an independent signature or deployment authorization' });
}

// Match stored-qh9.mjs and volume.mjs: Float32 storage, CUBE decimal
// text and Float32 readback. Hash a single plane, never the original rows.
function planeDigest(values, workerReply) {
  const bytes = new DataView(new ArrayBuffer(4 * values.length));
  for (let i = 0; i < values.length; i++) {
    const value = workerReply ? Number(Math.fround(values[i]).toExponential(7)) : values[i];
    if (!Number.isFinite(value)) throw new TypeError('Invalid CAFES diagnostic plane.');
    bytes.setFloat32(4 * i, value, true);
  }
  return sha256(bytes.buffer);
}

// Keep diagnostic records outside result provenance and public summaries.
// Copy only scalar evidence. Never retain coefficients, basis rows,
// projected fields, additional voxel values or raw adapter strings.
export function createCafesWorkerCapture(projector, lifecycle) {
  const before = lifecycle();
  const events = [];
  const verified = [];
  // Snapshot each reply before returning it to the CUBE writer. Keep only
  // pending digests, not the returned values, and join outside field timing.
  const replyDigests = [];
  let unavailable = before.workersStarted !== 0 || before.cleanupAcknowledged !== 0 ||
    before.awaitingCleanup !== 0 || before.quarantined !== 0 || before.closed || before.running || before.queued;
  const observed = Object.freeze({
    id: projector.id,
    async project(input) {
      const reply = await projector.project(input);
      const r = reply.receipt;
      if (unavailable || r.backend !== 'webgpu' || events.length >= 54) {
        unavailable = true;
        return reply;
      }
      const state = lifecycle();
      const pin = PROFILE_SAMPLE_PINS.find(item => item.sampleId === input.source.sampleId);
      if (!pin || input.source.sourceIndex !== pin.sourceIndex || input.rows.length !== reply.values.length
          || input.rows.length !== pin.dimensions[1] * pin.dimensions[2]) {
        unavailable = true;
        return reply;
      }
      const xPlane = events.length % pin.dimensions[0];
      replyDigests.push(planeDigest(reply.values, true).catch(() => null));
      events.push(Object.freeze({
        workersStarted: state.workersStarted, cleanupAcknowledged: state.cleanupAcknowledged,
        awaitingCleanup: state.awaitingCleanup, quarantined: state.quarantined,
        aborted: input.signal?.aborted === true,
        sampleId: input.source.sampleId, sourceIndex: input.source.sourceIndex,
        geometryFrameSHA256: input.source.geometryFrameSHA256, shardSHA256: input.source.shardSHA256,
        rows: input.rows.length, values: reply.values.length,
        inputSHA256: r.inputSHA256, ok: true, backend: r.backend, cleanup: r.cleanup,
        deviceIdentitySHA256: r.deviceIdentitySHA256, adapterClass: r.adapterClass,
        fallbackAdapterStatus: r.fallbackAdapterStatus, dispatches: r.dispatches,
        submissions: r.submissions, readbacks: r.readbacks,
        xPlane, firstVoxel: xPlane * input.rows.length
      }));
      return reply;
    }
  });
  return Object.freeze({
    projector: observed,
    // Run after the normal field timers and whole-grid screen. No projection
    // is repeated. Only the digests and error maxima cross this boundary.
    async checkGrid(selection, cpu, gpu) {
      if (unavailable) return;
      const pin = PROFILE_SAMPLE_PINS.find(item => item.sampleId === selection.sampleId);
      const [nx, ny, nz] = pin.dimensions;
      const size = ny * nz;
      if (events.length !== verified.length + nx || cpu.length !== nx * size || gpu.length !== cpu.length) {
        unavailable = true;
        return;
      }
      for (let plane = 0; plane < nx; plane++) {
        const event = events[verified.length];
        const start = plane * size, end = start + size;
        if (event.sampleId !== selection.sampleId || event.sourceIndex !== selection.sourceIndex ||
            event.xPlane !== plane || event.firstVoxel !== start || event.values !== size) {
          unavailable = true;
          return;
        }
        const cpuPlane = cpu.subarray(start, end), gpuPlane = gpu.subarray(start, end);
        const { maxAbsoluteError, maxRelativeError } = compareCafesQh9BenchmarkFields(cpuPlane, gpuPlane);
        const gridSHA256 = await planeDigest(gpuPlane, false);
        const replySHA256 = await replyDigests[verified.length];
        if (gridSHA256 !== replySHA256) {
          unavailable = true;
          return;
        }
        const points = selection.indices.filter(i => i >= start && i < end).map(i => [i, cpu[i], gpu[i]]);
        const selectedSHA256 = points.length ? await sha256(new TextEncoder().encode(JSON.stringify(points))) : null;
        verified.push(Object.freeze({ ...event, replySHA256, gridSHA256, maxAbsoluteError, maxRelativeError, selectedSHA256 }));
      }
    },
    async finish(deployment) {
      if (unavailable || events.length !== 54 || verified.length !== events.length) return null;
      const { sourceCommit, releaseSHA256, inventorySHA256 } = deployment;
      const trace = Object.freeze({ sourceCommit, releaseSHA256, inventorySHA256, before,
        planeEvidence: 'cafes-worker-planes@1', events: Object.freeze([...verified]), after: lifecycle() });
      const digest = await sha256(new TextEncoder().encode(JSON.stringify(trace)));
      return { trace, digest };
    }
  });
}
