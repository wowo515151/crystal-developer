import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectWorkerTrace } from '../scripts/audit-cafes-worker-trace.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { cloneSolverResult } from '../dataviewer/solvers/solver-result-copy.mjs';
import { downloadSolverResultJson } from '../dataviewer/solvers/solver-export.mjs';
import { createCafesWorkerCapture, cafesComparisonSummary, compareCafesQh9BenchmarkFields, loadCafesQh9DeploymentEvidence } from '../dataviewer/solvers/adapters/cafes-qh9-benchmark-evidence.mjs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

const profile = JSON.parse(readFileSync(new URL('../solver-pipeline/hosted-cafes-qh9-gpujs-pages/profile.json', import.meta.url)));
const sources = profile.selection.samples.map(sample => {
  assert.match(sample.payloadPath, /^electronic-pipeline\/fixtures\/cafes-qm9\/catalogue\/payloads\/qm9_\d{6}__frame-\d{6}\.json\.gz$/);
  const bytes = readFileSync(new URL('../' + sample.payloadPath, import.meta.url));
  const raw = gunzipSync(bytes, { maxOutputLength: 100000 });
  const { source, atoms } = JSON.parse(raw);
  // Both retained frames fit at the nominal spacing with no grid coarsening.
  const bohr = 0.529177210903;
  const bounds = [0,1,2].map(axis => atoms.map(atom => atom.positionAngstrom[axis] / bohr));
  const start = bounds.map(values => Math.min(...values) - 4.2);
  const dimensions = bounds.map((values, i) => Math.ceil((Math.max(...values) + 4.2 - start[i]) / 0.45) + 1);
  const voxelCount = dimensions.reduce((a, b) => a * b);
  assert.ok(Math.max(...dimensions) <= 36 && voxelCount <= 35000);
  const grid = { dimensions, originAngstrom: start.map(n => Number(n.toFixed(10)) * bohr),
    axesAngstrom: [0,1,2].map(i => [0,1,2].map(j => i === j ? 0.45 * bohr : 0)),
    units: 'angstrom', inputUnits: 'bohr' };
  assert.equal(createHash('sha256').update(bytes).digest('hex'), sample.payloadSHA256);
  assert.equal(createHash('sha256').update(raw).digest('hex'), sample.sourceRecordSHA256);
  assert.equal(source.sampleId, sample.sampleId);
  assert.equal(source.geometryFrameSHA256, sample.geometryFrameSHA256);
  // Count individual x-plane flushes independently of the summary formula.
  let gpuProjectionBatchCount = 0;
  for (let x = 0; x < dimensions[0]; x++) {
    for (let offset = 0; offset < dimensions[1] * dimensions[2]; offset += 2048)
      gpuProjectionBatchCount++;
  }
  return { grid, voxelCount, gpuProjectionBatchCount, sourceShardSHA256: source.shardSHA256, geometryFrameSHA256: source.geometryFrameSHA256,
    payloadSHA256: sample.payloadSHA256, decodedPayloadSHA256: sample.sourceRecordSHA256 };
});

const options = { allowCafesGpuPairedQualification: true };
const axes = [[0.2, 0, 0], [0, 0.3, 0], [0, 0, -0.4]];
function receipt(backend = 'webgpu') {
  const samples = profile.selection.samples.map(({ sampleId, sourceIndex }, i) => ({
    sampleId, sourceIndex, fieldUnits: 'bohr^-3/2',
    ...structuredClone(sources[i]),
    maximumSelectedIndex: 31, maxGpuRowsPerBatch: 2048,
    gridSlabsAtWorkerBatchCap: Math.ceil(sources[i].voxelCount / 2048), comparisonBackends: 'cpu-retained-qh9 versus ' + backend,
    selectedValues: Array.from({ length: 32 }, (_, index) => ({ index, cpuValue: 0.25, gpuValue: 0.25 })),
    cpu: { backend: 'cpu-retained-qh9', elapsedMs: 3, cleanup: 'not-applicable' },
    gpu: { backend, elapsedMs: 8, reportedAdapterMetadataSHA256: backend === 'webgpu' ? 'e'.repeat(64) : null,
      adapterClass: backend === 'webgpu' ? 'unclassified' : 'not-used',
      fallbackAdapterStatus: 'not-exposed', fallbackReason: backend === 'webgpu' ? null : 'webgpu-api-unavailable',
      dispatches: backend === 'webgpu' ? sources[i].gpuProjectionBatchCount : 0, submissions: backend === 'webgpu' ? sources[i].gpuProjectionBatchCount : 0,
      readbacks: backend === 'webgpu' ? sources[i].gpuProjectionBatchCount : 0, projectionBatchElapsedMs: 3, projectionGridElapsedMs: 4, cleanup: backend === 'webgpu' ? 'completed' : 'not-applicable-cpu-fallback',
      measurementGroup: backend === 'webgpu' ? 'webgpu-device-unqualified' : 'cpu-fallback-no-gpu-measurement', limits: backend === 'webgpu' ? { maxBufferSize: 2098176,
        maxStorageBufferBindingSize: 2098176, maxComputeWorkgroupSizeX: 256,
        maxComputeInvocationsPerWorkgroup: 256, maxComputeWorkgroupsPerDimension: 65535 } : null },
    comparison: { voxels: sources[i].voxelCount, maxAbsoluteError: 0, maxRelativeError: 0, comparison: 'fixture' }
  }));
  const metrics = samples.flatMap((sample, i) => [
    { label: `${i + 1} CPU field elapsed`, value: sample.cpu.elapsedMs, units: 'ms' },
    { label: `${i + 1} requested field elapsed`, value: sample.gpu.elapsedMs, units: 'ms' },
    { label: `${i + 1} maximum absolute error`, value: sample.comparison.maxAbsoluteError, units: sample.fieldUnits }
  ]);
  return { summary: 'Synthetic receipt', metrics, provenance: {
    cafesGpuPairedQualification: 1, engine: 'CAFES-QM9 retained stored-QH9 field comparison',
    deploymentEvidence: { origin: 'https://example.invalid', sourceCommit: 'a'.repeat(40), releaseId: null,
      releasePath: 'site-release.json', releaseSHA256: 'a'.repeat(64), inventoryPath: 'site-inventory.json',
      inventorySHA256: 'b'.repeat(64), inventoryBindsRelease: true, trustLimit: 'fixture',
      artifacts: Array.from({ length: 7 }, (_, i) => ({ path: 'asset' + i, bytes: 10, sha256: 'a'.repeat(64) })) },
    samples, sampleCount: 2, sourceLicense: 'fixture', doi: 'fixture', selectionScope: 'fixture',
    comparisonPolicy: 'fixture', runTimeoutMs: 120000, maxSamplesPerRun: 2, maxVoxelsPerSample: 35000,
    maxBasisFunctions: 256, sameReportedAdapterMetadataAcrossSamples: false, reportedAdapterMetadataSHA256: null,
    adapterClassification: 'unclassified', reportedFallbackAdapter: false, physicalDeviceIdentityConfirmed: false,
    deviceIdentityLimit: 'fixture', hardwareGainEligible: false, scientificAccuracy: 'not-qualified',
    timingMeaning: 'fixture', timingOrder: 'fixture', fallbackTimingMeaning: 'fixture', solverRun: false
  }};
}

async function exported(value, privateWorkerTrace = false) {
  let blob, clicked = false, removed = false, revoked = false;
  const link = { click() { clicked = true; }, remove() { removed = true; } };
  downloadSolverResultJson(value, {
    privateWorkerTrace,
    URLApi: { createObjectURL(data) { blob = data; return 'blob:fixture'; }, revokeObjectURL() { revoked = true; } },
    documentRef: { createElement: () => link, body: { append() {} } },
    schedule: callback => callback()
  });
  assert.ok(clicked && removed && revoked);
  assert.equal(link.download, privateWorkerTrace ? 'cafes-worker-trace.json' : 'solver-result.json');
  assert.equal(blob.type, 'application/json');
  return JSON.parse(await blob.text());
}

test('mixed deployment bytes prevent the comparison before input evaluation', async () => {
  const root = 'https://example.invalid/demo/';
  const paths = ['dataviewer/solvers/adapters/cafes-qh9-orbital-gpujs-adapter.mjs',
    'dataviewer/solvers/adapters/gpujs-qh9-orbital-worker.js', 'dataviewer/solvers/app.mjs',
    'dataviewer/solvers/index.html', 'dataviewer/orbitals/library.json',
    'dataviewer/solvers/adapter-contract.mjs', 'dataviewer/solvers/adapters/cafes-qh9-benchmark-evidence.mjs'];
  const fixtures = new Map();
  function add(path, content) {
    const bytes = new TextEncoder().encode(content);
    fixtures.set(root + path, bytes);
    return { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  const files = paths.map(path => add(path, 'fixture ' + path));
  const source = { commit: 'a'.repeat(40) };
  function stage(payload) {
    const release = add('site-release.json', JSON.stringify({ schema: 1, source, payloadBeforeSiteMetadata: payload }));
    add('site-inventory.json', JSON.stringify({ schema: 1, source, release: release.path, files: [release, ...files] }));
  }
  stage(files);
  let changed;
  const fetchImpl = async url => {
    const bytes = fixtures.get(String(url)).slice();
    if (String(url) === changed) bytes[0] ^= 1;
    return new Response(bytes);
  };
  const check = () => loadCafesQh9DeploymentEvidence({ fetchImpl, baseUrl: root,
    locationRef: { origin: 'https://example.invalid', href: root + 'dataviewer/solvers/' },
    moduleUrl: root + paths[0], workerUrl: root + paths[1] });
  assert.deepEqual((await check()).artifacts.map(row => row.path), paths);
  for (const path of paths) {
    changed = root + path;
    await assert.rejects(check(), { code: 'DEPLOYMENT_ASSET_MISMATCH' });
  }
  changed = undefined;
  stage({});
  await assert.rejects(check(), { code: 'DEPLOYMENT_EVIDENCE_INVALID' });
  stage(files.slice(0, -1));
  await assert.rejects(check(), { code: 'DEPLOYMENT_EVIDENCE_INVALID' });
  files[0].bytes = 2 ** 31;
  stage(files);
  await assert.rejects(check(), { code: 'DEPLOYMENT_EVIDENCE_INVALID' });
});

test('paired axes survive adapter, app and JSON readback at maximum selected coverage', async () => {
  for (const backend of ['webgpu', 'cpu-fallback']) {
    const input = receipt(backend);
    const adapter = validateSolverResult(input, options);
    const app = validateSolverResult(adapter, options);
    const reopened = validateSolverResult(await exported(cloneSolverResult(app)), options);
    assert.deepEqual(reopened.provenance, input.provenance);
    assert.deepEqual(reopened.metrics, input.metrics);
    assert.equal(cafesComparisonSummary(reopened).comparisons.webgpu, backend === 'webgpu' ? 2 : 0);
    assert.notEqual(app.provenance.samples[0].grid.axesAngstrom[0], input.provenance.samples[0].grid.axesAngstrom[0]);
    assert.throws(() => validateSolverResult(input), /unsupported value/);
  }
});

test('summary exports aggregate backend counts and fixed attribution only', async () => {
  const input = receipt();
  const second = input.provenance.samples[1];
  Object.assign(second, receipt('cpu-fallback').provenance.samples[1]);
  second.gpu.fallbackReason = 'private-canary';
  assert.throws(() => cafesComparisonSummary(input), /backend/);
  second.gpu.fallbackReason = 'gpujs-runtime';
  input.provenance.samples[0].gpu.reportedAdapterMetadataSHA256 = 'e'.repeat(64);
  second.gpu.elapsedMs = 123.456789;
  input.provenance.deploymentEvidence.origin = 'https://private-canary.invalid';
  input.provenance.doi = 'private-canary';
  const validated = validateSolverResult(input, options);
  const summary = await exported(cafesComparisonSummary(validated));
  assert.deepEqual(summary.comparisons, { webgpu: 1, cpuFallback: 1 });
  assert.match(summary.source, /Tenghui Li and Chong Sun.*23068308/);
  assert.match(summary.license, /CC BY 4.0/);
  assert.doesNotMatch(JSON.stringify(summary), /gpujs-runtime|private-canary|qm9_|123\.456789|[0-9a-f]{64}|selectedValues|axesAngstrom/);
  assert.equal((await exported(validated)).provenance.samples[1].gpu.fallbackReason, 'gpujs-runtime');
  second.gpu.backend = 'private-canary';
  assert.throws(() => cafesComparisonSummary(input));
  assert.throws(() => cafesComparisonSummary({}));
  second.gpu.backend = 'cpu-fallback';
  second.comparison.voxels--;
  assert.throws(() => cafesComparisonSummary(input));
});

test('only the grid matrix admits extra depth and all original bounds apply', () => {
  for (const matrix of [null, axes.slice(1), [[1,2], ...axes.slice(1)], [[1,2,NaN], ...axes.slice(1)],
    [[1,2,'3'], ...axes.slice(1)], [[1,2,[3]], ...axes.slice(1)], [new Array(3), ...axes.slice(1)]]) {
    const input = receipt();
    input.provenance.samples[0].grid.axesAngstrom = matrix;
    assert.throws(() => validateSolverResult(input, options));
  }
  const input = receipt();
  let reads = 0;
  const row = [1,2,3];
  Object.defineProperty(row, '0', { get() { reads++; return 1; } });
  input.provenance.samples[0].grid.axesAngstrom = [row, ...axes.slice(1)];
  assert.throws(() => validateSolverResult(input, options), /data properties/);
  assert.equal(reads, 0);
  input.provenance.samples[0].grid.axesAngstrom = axes;
  input.provenance.samples[0].grid.other = axes;
  assert.throws(() => validateSolverResult(input, options), /nested data limit/);
  delete input.provenance.samples[0].grid.other;
  input.provenance.extra = Array(20).fill('a'.repeat(4000));
  assert.throws(() => validateSolverResult(input, options), /output byte limit/);
  input.provenance.extra = Array(4).fill(Array(64).fill(0));
  assert.throws(() => validateSolverResult(input, options), /nested data limit/);
});

test('the two grids flush once per x-plane even below the row cap', () => {
  const paired = receipt();
  assert.deepEqual(paired.provenance.samples.map(row => row.gridSlabsAtWorkerBatchCap), [10, 9]);
  assert.deepEqual(paired.provenance.samples.map(row => row.gpuProjectionBatchCount), [27, 27]);
  for (const backend of ['webgpu', 'cpu-fallback']) {
    for (const change of [
      row => { row.gpuProjectionBatchCount = row.gridSlabsAtWorkerBatchCap; },
      row => { row.gridSlabsAtWorkerBatchCap = row.gpuProjectionBatchCount; },
      row => { row.maxGpuRowsPerBatch = 4096; }
    ]) {
      const saved = receipt(backend);
      change(saved.provenance.samples[1]);
      assert.throws(() => cafesComparisonSummary(saved), /batch/);
    }
  }
  for (const key of ['dispatches', 'submissions', 'readbacks']) {
    const saved = receipt();
    saved.provenance.samples[0].gpu[key] = 26;
    assert.throws(() => cafesComparisonSummary(saved), /backend/);
    saved.provenance.samples[0].gpu[key] = 54;
    assert.equal(cafesComparisonSummary(saved).comparisons.webgpu, 2);
  }
});

test('summary rejects backend relabels and conflicting worker evidence', () => {
  for (const backend of ['webgpu', 'cpu-fallback']) {
    const input = receipt(backend);
    const sample = input.provenance.samples[0];
    sample.gpu.backend = backend === 'webgpu' ? 'cpu-fallback' : 'webgpu';
    assert.throws(() => cafesComparisonSummary(input), /backend/);
  }
  for (const field of ['dispatches', 'submissions', 'readbacks', 'cleanup',
    'reportedAdapterMetadataSHA256', 'measurementGroup', 'fallbackReason']) {
    for (const backend of ['webgpu', 'cpu-fallback']) {
      const input = receipt(backend);
      const other = receipt(backend === 'webgpu' ? 'cpu-fallback' : 'webgpu');
      input.provenance.samples[0].gpu[field] = other.provenance.samples[0].gpu[field];
      const expected = field === 'reportedAdapterMetadataSHA256' && backend === 'webgpu'
        ? { code: 'GPUJS_RESULT' } : /backend/;
      assert.throws(() => cafesComparisonSummary(input), expected, field);
    }
  }
});

test('public summary checks each saved orbital against the retained source and grid', () => {
  for (const change of [
    row => { row.payloadSHA256 = sources[0].payloadSHA256; },
    row => { row.geometryFrameSHA256 = sources[0].geometryFrameSHA256; },
    row => { row.sourceShardSHA256 = '0'.repeat(64); },
    row => { row.decodedPayloadSHA256 = '1'.repeat(64); },
    row => { row.grid.dimensions[0]++; },
    row => { row.grid.axesAngstrom[2] = row.grid.axesAngstrom[1]; },
    row => { row.grid.originAngstrom[1] = null; },
    row => { row.grid.originAngstrom[1] += 0.001; },
    row => { row.grid.axesAngstrom[1][1] *= -1; },
    row => { row.grid.axesAngstrom[2][0] += 0.001; },
    row => { row.grid.dimensions.reverse(); },
    row => { row.grid.inputUnits = 'angstrom'; },
    row => { row.grid.units = 'bohr'; }
  ]) {
    const saved = JSON.parse(JSON.stringify(receipt()));
    change(saved.provenance.samples[1]);
    assert.throws(() => cafesComparisonSummary(saved), /source or grid/);
  }
});

test('public summary rejects retained voxels contradicting a saved comparison', () => {
  const saved = JSON.parse(JSON.stringify(receipt()));
  const row = saved.provenance.samples[1];
  const last = row.selectedValues.at(-1);
  last.gpuValue = 0.2500001;
  assert.throws(() => cafesComparisonSummary(saved), /exceeds reported error/);
  row.comparison.maxAbsoluteError = 1e-6;
  assert.throws(() => cafesComparisonSummary(saved), /exceeds reported error/);
  row.comparison.maxRelativeError = 0.01;
  assert.equal(cafesComparisonSummary(saved).comparisons.webgpu, 2);
  last.gpuValue = 0.251;
  row.comparison.maxAbsoluteError = 0.01;
  assert.throws(() => cafesComparisonSummary(saved), { code: 'GPUJS_FIELD_PARITY' });
  last.gpuValue = last.cpuValue;
  last.index = 0;
  assert.throws(() => cafesComparisonSummary(saved), /voxel index/);
  last.index = row.voxelCount;
  assert.throws(() => cafesComparisonSummary(saved), /voxel index/);
  last.index = 31;
  row.maximumSelectedIndex = 30;
  assert.throws(() => cafesComparisonSummary(saved), /voxel range/);
  row.maximumSelectedIndex = 31;
  row.selectedValues = [];
  assert.throws(() => cafesComparisonSummary(saved), /voxel evidence/);
});

function observedPair() {
  const result = receipt();
  const p = result.provenance;
  const metadata = 'e'.repeat(64);
  p.sameReportedAdapterMetadataAcrossSamples = true;
  p.reportedAdapterMetadataSHA256 = metadata;
  p.adapterClassification = 'physical-candidate-unverified';
  const idle = n => ({ running: 0, queued: 0, held: 0, stopRequested: 0, closed: false,
    capacity: 1, available: 1, awaitingCleanup: 0, quarantined: 0, workersStarted: n, cleanupAcknowledged: n });
  const events = [];
  for (const sample of p.samples) {
    const gpu = sample.gpu;
    gpu.adapterClass = p.adapterClassification;
    gpu.fallbackAdapterStatus = 'reported-not-fallback';
    const [nx, ny, nz] = sample.grid.dimensions;
    for (let i = 0; i < nx; i++) {
      const n = events.length + 1;
      events.push({ workersStarted: n, cleanupAcknowledged: n, awaitingCleanup: 0, quarantined: 0,
        aborted: false, sampleId: sample.sampleId, sourceIndex: 1, geometryFrameSHA256: sample.geometryFrameSHA256,
        shardSHA256: sample.sourceShardSHA256, rows: ny * nz, values: ny * nz,
        inputSHA256: createHash('sha256').update('fixture-' + n).digest('hex'), ok: true,
        backend: 'webgpu', cleanup: 'completed', deviceIdentitySHA256: metadata, adapterClass: gpu.adapterClass,
        fallbackAdapterStatus: gpu.fallbackAdapterStatus, dispatches: 1, submissions: 1, readbacks: 1 });
    }
  }
  const { sourceCommit, releaseSHA256, inventorySHA256 } = p.deploymentEvidence;
  const trace = { sourceCommit, releaseSHA256, inventorySHA256, before: idle(0), events, after: idle(events.length) };
  p.privateWorkerTraceSHA256 = createHash('sha256').update(JSON.stringify(trace)).digest('hex');
  return { result, trace, sourceCommit };
}

test('private worker audit reconciles both sample orders without exposing device metadata', () => {
  const { result, trace, sourceCommit } = observedPair();
  for (const reverse of [false, true]) {
    if (reverse) {
      result.provenance.samples.reverse();
      trace.events = trace.events.slice(27).concat(trace.events.slice(0, 27));
      trace.events.forEach((event, i) => { event.workersStarted = event.cleanupAcknowledged = i + 1; });
    }
    result.provenance.privateWorkerTraceSHA256 = createHash('sha256').update(JSON.stringify(trace)).digest('hex');
    const check = inspectWorkerTrace(result, trace, sourceCommit);
    assert.equal(check.workerReplies, 54);
    assert.equal(check.reportedRows, 37962);
    assert.equal(check.physicalDeviceConfirmed, false);
    assert.equal(check.fullGridReplayed, false);
    assert.equal(check.planeChecksMatched, false);
    assert.equal(check.speedupQualified, false);
    assert.doesNotMatch(JSON.stringify(check), /[a-f0-9]{64}|qm9_|example.invalid/);
  }
});

test('reviewed build pins detect a different deployment of the same source commit', () => {
  const { result, trace, sourceCommit } = observedPair();
  const reviewed = { releaseSHA256: 'a'.repeat(64), inventorySHA256: 'b'.repeat(64) };
  assert.equal(inspectWorkerTrace(result, trace, sourceCommit, reviewed).reviewedBuildMatched, true);
  for (const malformed of [null, {}, { releaseSHA256: reviewed.releaseSHA256 },
    { inventorySHA256: reviewed.inventorySHA256 }, { ...reviewed, releaseSHA256: 'x'.repeat(64) },
    { ...reviewed, inventorySHA256: 'b'.repeat(63) }]) {
    assert.throws(() => inspectWorkerTrace(result, trace, sourceCommit, malformed), /both reviewed/);
  }
  for (const key of ['inventorySHA256', 'releaseSHA256']) {
    const stale = observedPair();
    stale.trace[key] = stale.result.provenance.deploymentEvidence[key] = 'c'.repeat(64);
    stale.result.provenance.privateWorkerTraceSHA256 = createHash('sha256').update(JSON.stringify(stale.trace)).digest('hex');
    assert.equal(inspectWorkerTrace(stale.result, stale.trace, sourceCommit).reviewedBuildMatched, false);
    assert.throws(() => inspectWorkerTrace(stale.result, stale.trace, sourceCommit, reviewed), /reviewed build mismatch/);
  }
});

test('one failed worker or a mismatched session invalidates the private pair', () => {
  for (const change of [
    t => { t.events[2].inputSHA256 = '9'.repeat(64); },
    t => { t.events.splice(28, 1); }, t => { t.events[27].rows = 756; },
    t => { t.events[27].sampleId = t.events[0].sampleId; },
    t => { t.events[33].inputSHA256 = t.events[1].inputSHA256; },
    t => { t.events[53].cleanup = 'unconfirmed'; }, t => { t.events[8].aborted = true; },
    t => { t.events[15].dispatches = 0; t.events[16].dispatches = 2; },
    t => { t.events[11].submissions++; }, t => { t.events[8].readbacks = 0; },
    t => { t.events[45].deviceIdentitySHA256 = 'f'.repeat(64); },
    t => { t.events[19].backend = 'cpu-fallback'; }, t => { t.events[33].adapterClass = 'software'; },
    t => { t.events[3].fallbackAdapterStatus = 'reported-fallback'; },
    t => { t.before.running = 1; }, t => { t.after.held = 1; }, t => { t.after.closed = true; },
    t => { t.events[20].cleanupAcknowledged--; }, t => { t.after.quarantined++; },
    t => { t.events[38].awaitingCleanup++; }, t => { t.after.workersStarted++; },
    t => { t.releaseSHA256 = 'c'.repeat(64); }, t => { t.inventorySHA256 = 'd'.repeat(64); },
    t => { t.sourceCommit = '0'.repeat(40); }
  ]) {
    const { result, trace, sourceCommit } = observedPair();
    change(trace);
    assert.throws(() => inspectWorkerTrace(result, trace, sourceCommit), /trace rejected/);
  }
  const { result, trace } = observedPair();
  assert.throws(() => inspectWorkerTrace(result, trace, 'd'.repeat(40)), /release identity/);
});

test('offline command reads a private JSON export and emits only bounded counts', async () => {
  const { result, trace, sourceCommit } = observedPair();
  const tool = fileURLToPath(new URL('../scripts/audit-cafes-worker-trace.mjs', import.meta.url));
  const directory = mkdtempSync(join(tmpdir(), 'cafes-audit-'));
  try {
    const input = join(directory, 'private.json');
    const log = join(directory, 'trace.json');
    writeFileSync(input, JSON.stringify(await exported(result)));
    writeFileSync(log, JSON.stringify(trace));
    const run = (...pins) => spawnSync(process.execPath, [tool, input, log, sourceCommit, ...pins],
      { encoding: 'utf8', timeout: 5000, maxBuffer: 4096 });
    const seen = run();
    assert.equal(seen.status, 0, seen.stderr);
    assert.deepEqual(JSON.parse(seen.stdout), inspectWorkerTrace(result, trace, sourceCommit));
    const strict = run(trace.releaseSHA256, trace.inventorySHA256);
    assert.equal(strict.status, 0, strict.stderr);
    assert.equal(JSON.parse(strict.stdout).reviewedBuildMatched, true);
    assert.doesNotMatch(strict.stdout, /[a-f0-9]{64}|qm9_/);
    for (const pins of [[trace.releaseSHA256], [trace.inventorySHA256, trace.releaseSHA256],
      [trace.releaseSHA256, '0'.repeat(64)], [trace.releaseSHA256, trace.inventorySHA256, 'extra']]) {
      const failure = run(...pins);
      assert.equal(failure.status, 1);
      assert.equal(failure.stdout, '');
      assert.doesNotMatch(failure.stderr, /[a-f0-9]{64}|qm9_/);
    }
    for (const bad of ['{"private-canary":', 'x'.repeat(512 * 1024 + 1)]) {
      writeFileSync(log, bad);
      const rejected = run();
      assert.equal(rejected.status, 1);
      assert.equal(rejected.stdout, '');
      assert.doesNotMatch(rejected.stderr, /private-canary|qm9_|[a-f0-9]{64}/);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

// Only hand-authored values and a fake projector. No field evaluator,
// worker, runtime, browser or solver is imported by this fixture.
async function planePair({ corrupt = false, swap = false, reverse = false, overlong = false } = {}) {
  const { result, trace, sourceCommit } = observedPair();
  const p = result.provenance;
  let n = 0;
  const base = {
    id: 'fixture-only',
    async project(input) {
      const event = trace.events[n++ % trace.events.length];
      const values = Array(input.rows.length).fill(0.25);
      values[99] = (n - 1) % 27 === 1 ? 0.2500001 : 0.25;
      values[100] = -0;
      values[101] = -0.01000000350177288; // CUBE changes the final binary32 bit.
      values[102] = 0;
      return { values, receipt: {
        backend: event.backend, deviceIdentitySHA256: event.deviceIdentitySHA256,
        adapterClass: event.adapterClass, fallbackAdapterStatus: event.fallbackAdapterStatus,
        cleanup: event.cleanup, inputSHA256: event.inputSHA256, dispatches: event.dispatches,
        submissions: event.submissions, readbacks: event.readbacks, extraPrivateKey: 'must-not-leak'
      } };
    }
  };
  const lifecycle = () => Object.freeze({ ...trace.before, workersStarted: n, cleanupAcknowledged: n });
  const capture = createCafesWorkerCapture(base, lifecycle);
  assert.equal(capture.projector.id, base.id);
  if (reverse) {
    p.samples.reverse();
    trace.events = trace.events.slice(27).concat(trace.events.slice(0, 27));
    trace.events.forEach((event, i) => { event.workersStarted = event.cleanupAcknowledged = i + 1; });
  }
  for (const sample of p.samples) {
    const { sampleId, sourceIndex, geometryFrameSHA256, sourceShardSHA256 } = sample;
    const source = { sampleId, sourceIndex, geometryFrameSHA256, shardSHA256: sourceShardSHA256, moleculeId: 'must-not-leak' };
    const [, ny, nz] = sample.grid.dimensions;
    const rows = ny * nz;
    const cpu = new Float32Array(sample.voxelCount), gpu = new Float32Array(sample.voxelCount);
    const last = sample.voxelCount - 1;
    sample.selectedValues[31].index = sample.maximumSelectedIndex = last;
    const selection = { sampleId, sourceIndex, indices: sample.selectedValues.map(row => row.index) };
    for (let i = 0; i < 27; i++) {
      const input = { source, rows: Array(rows).fill('must-not-leak'), coefficients: ['must-not-leak'] };
      const response = await capture.projector.project(input);
      assert.equal(response.values[0], 0.25);
      assert.equal(response.receipt.extraPrivateKey, 'must-not-leak');
      response.receipt.cleanup = 'modified-after-reply';
      // Use the same Float32 -> CUBE -> Float32 handoff on synthetic scalars.
      const values = Float32Array.from(response.values, v => Number(Math.fround(v).toExponential(7)));
      cpu.set(values, i * rows);
      gpu.set(values, i * rows);
      response.values[0] = 77; // No alias to an already accepted worker reply.
    }
    if (corrupt) gpu[rows * 2 + 97] += 1e-7; // Unselected and still within tolerance.
    if (swap) {
      const first = gpu.slice(rows, rows * 2);
      gpu.copyWithin(rows, rows * 2, rows * 3);
      gpu.set(first, rows * 2);
    }
    // Independent peaks in planes without any selected values.
    cpu[rows * 5 + 31] += 2 ** -23;
    cpu[rows * 6 + 102] -= 2 ** -24;
    Object.assign(sample.comparison, compareCafesQh9BenchmarkFields(cpu, gpu));
    await capture.checkGrid(selection, cpu, gpu);
  }
  if (overlong) await capture.projector.project({ rows:[], source:{} });
  const observation = await capture.finish(p.deploymentEvidence);
  if (!observation) return null;
  p.privateWorkerTraceSHA256 = observation.digest;
  const reopened = await exported(observation.trace, true);
  return {result, reopened, sourceCommit, trace};
}

test('opt-in observations bind 54 validated planes and omit raw data in either order', async () => {
  for (const reverse of [false, true]) {
    const { result, reopened, sourceCommit, trace } = await planePair({ reverse });
    assert.equal(reopened.planeEvidence, 'cafes-worker-planes@1');
    assert.ok(Buffer.byteLength(JSON.stringify(reopened, null, 2)) < 512 * 1024);
    for (const [i, event] of reopened.events.entries()) {
      const { xPlane, firstVoxel, gridSHA256, replySHA256, maxAbsoluteError, maxRelativeError, selectedSHA256, ...legacy } = event;
      assert.deepEqual(legacy, trace.events[i]);
      assert.equal(xPlane, i % 27);
      assert.equal(firstVoxel, xPlane * event.rows);
      assert.equal(gridSHA256, replySHA256);
      assert.match(gridSHA256, /^[a-f0-9]{64}$/);
      const bytes = Buffer.alloc(event.rows * 4);
      for (let j = 0; j < event.rows; j++) bytes.writeFloatLE(0.25, 4 * j);
      if (xPlane === 1) bytes.writeFloatLE(0.25000009, 99 * 4);
      bytes.writeFloatLE(0, 100 * 4);
      bytes.writeFloatLE(-0.010000004, 101 * 4);
      bytes.writeFloatLE(0, 102 * 4);
      assert.equal(gridSHA256, createHash('sha256').update(bytes).digest('hex'));
      if (xPlane === 0 || xPlane === 26) assert.match(selectedSHA256, /^[a-f0-9]{64}$/);
      else assert.equal(selectedSHA256, null);
      assert.equal(maxAbsoluteError, xPlane === 5 ? 2 ** -23 : xPlane === 6 ? 2 ** -24 : 0);
      assert.equal(maxRelativeError, xPlane === 5 ? 2 ** -23 / (0.25 + 2 ** -23) : xPlane === 6 ? 1 : 0);
    }
    assert.doesNotMatch(JSON.stringify(reopened), /must-not-leak|coefficients|extraPrivateKey/);
    const validated = validateSolverResult(validateSolverResult(result, options), options);
    const local = await exported(cloneSolverResult(validated));
    const check = inspectWorkerTrace(local, reopened, sourceCommit);
    assert.equal(check.workerReplies, 54);
    assert.equal(check.planeChecksMatched, true);
    assert.equal(check.fullGridReplayed, false);
    assert.equal(check.physicalDeviceConfirmed, false);
    assert.equal(check.speedupQualified, false);
    assert.doesNotMatch(JSON.stringify(check), /[a-f0-9]{64}|qm9_|example.invalid/);
    assert.doesNotMatch(JSON.stringify(local), /planeEvidence|replySHA256|gridSHA256|selectedSHA256|firstVoxel/);
    assert.doesNotMatch(JSON.stringify(cafesComparisonSummary(local)), /privateWorkerTrace|[0-9a-f]{64}/);
    assert.equal(Object.hasOwn(local.provenance, 'events'), false);
  }
});

test('diagnostic capture refuses a changed unselected voxel or exchanged finalized planes', async () => {
  assert.equal(await planePair({ corrupt:true }), null);
  assert.equal(await planePair({ swap:true }), null);
  assert.equal(await planePair({ overlong:true }), null);
});

test('offline checks reject inconsistent per-plane records even with a renewed outer digest', async () => {
  const original = await planePair();
  for (const change of [
    t => { t.planeEvidence = 'future'; }, t => { delete t.planeEvidence; },
    t => { t.events[5].xPlane = 6; }, t => { t.events[26].firstVoxel--; },
    t => { t.events[27].firstVoxel = 20412; }, t => { delete t.events[32].replySHA256; },
    t => { t.events[44].gridSHA256 = '2'.repeat(64); },
    t => { t.events[5].maxAbsoluteError = 0; }, t => { t.events[33].maxRelativeError = 0; },
    t => { t.events[14].maxAbsoluteError = -1; }, t => { t.events[4].maxRelativeError = 3; },
    t => { t.events[0].selectedSHA256 = null; }, t => { delete t.events[2].selectedSHA256; },
    t => { t.events[29].selectedSHA256 = t.events[27].selectedSHA256; },
    (t, p) => { p.samples[1].selectedValues[31].cpuValue = p.samples[1].selectedValues[31].gpuValue = 0.5; },
    (t, p) => { p.samples[1].comparison.maxRelativeError += 1e-6; },
    (t, p) => { p.samples[0].comparison.maxAbsoluteError += 1e-6; }
  ]) {
    const { result, reopened, sourceCommit } = structuredClone(original);
    change(reopened, result.provenance);
    result.provenance.privateWorkerTraceSHA256 = createHash('sha256').update(JSON.stringify(reopened)).digest('hex');
    assert.throws(() => inspectWorkerTrace(result, reopened, sourceCommit), /CAFES trace rejected/);
  }
});

test('partial, fallback, failed and overlong observations cannot produce a complete trace', async () => {
  const { result } = observedPair();
  const initial = observedPair().trace.before;
  const snapshot = () => Object.freeze({ ...initial });
  const used = createCafesWorkerCapture({ id: 'prior-tab', project: async () => ({
    receipt: { backend: 'webgpu' }, values: [] }) }, () => ({ ...initial, workersStarted: 1, cleanupAcknowledged: 1 }));
  for (let i = 0; i < 54; i++) await used.projector.project({});
  assert.equal(await used.finish(result.provenance.deploymentEvidence), null);
  for (const count of [0, 27, 53, 55]) {
    const base = { id: 'fake', project: async () => ({ receipt: { backend: 'webgpu' }, values: [] }) };
    const recorder = createCafesWorkerCapture(base, snapshot);
    for (let i = 0; i < count; i++) await recorder.projector.project({ rows: [], source: {} });
    assert.equal(await recorder.finish(result.provenance.deploymentEvidence), null);
  }
  const fallback = { id: 'fake', project: async () => ({ receipt: { backend: 'cpu-fallback' }, values: [] }) };
  const recorder = createCafesWorkerCapture(fallback, snapshot);
  const reply = await recorder.projector.project({});
  assert.equal(reply.receipt.backend, 'cpu-fallback');
  assert.equal(await recorder.finish(result.provenance.deploymentEvidence), null);
  const broken = createCafesWorkerCapture({ id: 'fake', project: async () => { throw Error('cancelled'); } }, snapshot);
  await assert.rejects(broken.projector.project({}), /cancelled/);
  assert.equal(await broken.finish(result.provenance.deploymentEvidence), null);
});
