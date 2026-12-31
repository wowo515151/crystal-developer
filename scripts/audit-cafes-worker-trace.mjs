// Offline consistency check for a private, single-session observation.
// No worker, solver, browser, network or deployment is started by this command.
import { createHash } from 'node:crypto';
import { openSync, closeSync, fstatSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { cafesComparisonSummary, compareCafesQh9BenchmarkFields } from '../dataviewer/solvers/adapters/cafes-qh9-benchmark-evidence.mjs';

const digest = /^[a-f0-9]{64}$/;
const counters = ['dispatches', 'submissions', 'readbacks'];

function requireEvidence(ok, reason) {
  if (!ok) throw new Error('CAFES trace rejected: ' + reason);
}

function isDigest(value) {
  return typeof value === 'string' && digest.test(value);
}

function checkIdle(state, completed) {
  requireEvidence(state?.running === 0 && state.queued === 0 && state.held === 0
    && state.stopRequested === 0 && state.closed === false && state.available === 1
    && state.capacity === 1 && state.awaitingCleanup === 0 && state.quarantined === 0
    && state.workersStarted === completed && state.cleanupAcknowledged === completed,
    'expected an idle, healthy projector at the session boundary');
}

const planeFields = ['xPlane', 'firstVoxel', 'replySHA256', 'gridSHA256',
  'maxAbsoluteError', 'maxRelativeError', 'selectedSHA256'];

function checkPlane(event, plane, size, selectedValues, label) {
  const start = plane * size;
  requireEvidence(event.xPlane === plane && event.firstVoxel === start &&
    isDigest(event.replySHA256) && event.replySHA256 === event.gridSHA256,
    label + ' plane offset or output mismatch');
  requireEvidence(Number.isFinite(event.maxAbsoluteError) && event.maxAbsoluteError >= 0
    && Number.isFinite(event.maxRelativeError) && event.maxRelativeError >= 0 && event.maxRelativeError <= 2
    && (event.maxAbsoluteError === 0) === (event.maxRelativeError === 0),
    label + ' invalid plane error');
  const selected = selectedValues.filter(point => point.index >= start && point.index < start + size);
  const points = selected.map(point => [point.index, point.cpuValue, point.gpuValue]);
  const selectedSHA256 = points.length ? createHash('sha256').update(JSON.stringify(points)).digest('hex') : null;
  requireEvidence(event.selectedSHA256 === selectedSHA256, label + ' saved voxel mismatch');
  if (points.length) {
    const errors = compareCafesQh9BenchmarkFields(selected.map(p => p.cpuValue), selected.map(p => p.gpuValue));
    requireEvidence(errors.maxAbsoluteError <= event.maxAbsoluteError && errors.maxRelativeError <= event.maxRelativeError,
      label + ' saved voxel exceeds plane error');
  }
}

export function inspectWorkerTrace(result, trace, expectedCommit, reviewedBuild) {
  const validated = validateSolverResult(result, { allowCafesGpuPairedQualification: true });
  const p = validated.provenance;
  const release = p?.deploymentEvidence;
  requireEvidence(typeof expectedCommit === 'string' && /^[a-f0-9]{40}$/.test(expectedCommit)
    && release?.sourceCommit === expectedCommit && release.inventoryBindsRelease === true
    && isDigest(release.releaseSHA256) && isDigest(release.inventorySHA256)
    && trace?.sourceCommit === expectedCommit && trace.releaseSHA256 === release.releaseSHA256
    && trace.inventorySHA256 === release.inventorySHA256, 'inconsistent release identity');
  if (reviewedBuild !== undefined) {
    requireEvidence(isDigest(reviewedBuild?.releaseSHA256) && isDigest(reviewedBuild?.inventorySHA256),
      'supply both reviewed SHA-256 digests');
    requireEvidence(release.releaseSHA256 === reviewedBuild.releaseSHA256
      && release.inventorySHA256 === reviewedBuild.inventorySHA256, 'reviewed build mismatch');
  }
  const summary = cafesComparisonSummary(validated);
  requireEvidence(summary.comparisons.webgpu === 2 && p.samples.length === 2,
    'a paired WebGPU receipt is required');
  checkIdle(trace.before, 0);
  requireEvidence(Array.isArray(trace.events) && trace.events.length === 54, 'expected 54 worker replies');
  const planeChecksMatched = trace.planeEvidence === 'cafes-worker-planes@1';
  requireEvidence(planeChecksMatched || !Object.hasOwn(trace, 'planeEvidence'), 'unknown plane evidence');
  const seen = new Set();
  let ordinal = 0;
  let total = 0;
  const adapter = p.samples[0].gpu.reportedAdapterMetadataSHA256;
  requireEvidence(isDigest(adapter) && p.sameReportedAdapterMetadataAcrossSamples === true
    && p.reportedAdapterMetadataSHA256 === adapter && p.reportedFallbackAdapter === false
    && p.adapterClassification === 'physical-candidate-unverified'
    && p.physicalDeviceIdentityConfirmed === false, 'inconsistent run-level adapter evidence');
  for (const sample of p.samples) {
    const [nx, ny, nz] = sample.grid.dimensions;
    const gpu = sample.gpu;
    requireEvidence(sample.comparison.voxels === nx * ny * nz && nx === 27 && ny * nz <= 2048
      && sample.gpuProjectionBatchCount === nx, 'unexpected grid or batch policy');
    let maxAbsoluteError = 0, maxRelativeError = 0;
    const counts = { dispatches: 0, submissions: 0, readbacks: 0 };
    for (let plane = 0; plane < nx; plane++) {
      const event = trace.events[ordinal++];
      const label = 'worker ' + ordinal;
      requireEvidence(event?.workersStarted === ordinal && event.cleanupAcknowledged === ordinal
        && event.awaitingCleanup === 0 && event.quarantined === 0 && event.aborted === false,
        label + ' lifecycle discontinuity');
      requireEvidence(event.sampleId === sample.sampleId && event.sourceIndex === sample.sourceIndex
        && event.geometryFrameSHA256 === sample.geometryFrameSHA256 && event.shardSHA256 === sample.sourceShardSHA256
        && event.rows === ny * nz && event.values === event.rows, label + ' input or result mismatch');
      requireEvidence(isDigest(event.inputSHA256)
        && !seen.has(event.inputSHA256), label + ' missing or repeated input digest');
      seen.add(event.inputSHA256);
      if (planeChecksMatched) {
        checkPlane(event, plane, ny * nz, sample.selectedValues, label);
        maxAbsoluteError = Math.max(maxAbsoluteError, event.maxAbsoluteError);
        maxRelativeError = Math.max(maxRelativeError, event.maxRelativeError);
      } else {
        requireEvidence(!planeFields.some(key => Object.hasOwn(event, key)), label + ' incomplete plane evidence');
      }
      requireEvidence(event.ok === true && event.backend === 'webgpu' && event.cleanup === 'completed'
        && event.deviceIdentitySHA256 === adapter && gpu.reportedAdapterMetadataSHA256 === adapter
        && event.adapterClass === 'physical-candidate-unverified' && event.adapterClass === gpu.adapterClass
        && event.fallbackAdapterStatus === 'reported-not-fallback'
        && event.fallbackAdapterStatus === gpu.fallbackAdapterStatus, label + ' route or cleanup mismatch');
      for (const key of counters) {
        requireEvidence(Number.isSafeInteger(event[key]) && event[key] > 0, label + ' missing ' + key);
        counts[key] += event[key];
        requireEvidence(Number.isSafeInteger(counts[key]), label + ' counter overflow');
      }
      total += event.rows;
    }
    if (planeChecksMatched)
      requireEvidence(maxAbsoluteError === sample.comparison.maxAbsoluteError &&
        maxRelativeError === sample.comparison.maxRelativeError, 'plane and full-grid maxima disagree');
    for (const key of counters)
      requireEvidence(counts[key] === gpu[key], 'receipt and trace disagree on ' + key);
  }
  checkIdle(trace.after, ordinal);
  // Catch accidentally mixed downloads from two runs on the same release.
  const traceDigest = createHash('sha256').update(JSON.stringify(trace)).digest('hex');
  requireEvidence(p.privateWorkerTraceSHA256 === traceDigest, 'trace and private receipt do not belong together');
  return { scope: 'Private record consistency only', workerReplies: ordinal, reportedRows: total,
    reviewedBuildMatched: reviewedBuild !== undefined, planeChecksMatched,
    physicalDeviceConfirmed: false, fullGridReplayed: false, speedupQualified: false };
}

function readLocal(file) {
  const fd = openSync(file, 'r');
  try {
    const stat = fstatSync(fd);
    requireEvidence(stat.isFile() && stat.size > 0 && stat.size <= 512 * 1024, 'invalid file or size');
    const bytes = Buffer.alloc(stat.size + 1);
    requireEvidence(readSync(fd, bytes) === stat.size, 'incomplete or changing input');
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, stat.size)));
  } finally {
    closeSync(fd);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [receipt, trace, commit, releaseSHA256, inventorySHA256] = process.argv.slice(2);
    requireEvidence(process.argv.length === 5 || process.argv.length === 7,
      'supply private receipt, trace, reviewed source commit and optionally both reviewed SHA-256 digests');
    const reviewedBuild = process.argv.length === 7 ? { releaseSHA256, inventorySHA256 } : undefined;
    console.log(JSON.stringify(inspectWorkerTrace(readLocal(receipt), readLocal(trace), commit, reviewedBuild)));
  } catch (error) {
    console.error(error.message.startsWith('CAFES trace rejected:') ? error.message : 'Invalid private receipt or trace.');
    process.exitCode = 1;
  }
}
