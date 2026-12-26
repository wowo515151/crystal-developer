import { sha256Text } from '../../chains/src/sha256.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { inspectDeclaredSpinorProjection } from '../../data/src/retained-cell-correspondence.ts';
import { inspectPeriodicWeightedMesh } from '../../data/src/transport-comparison-metadata.ts';

const method = 'catalogue.periodic-orbital-coverage';
const limits = { maxBytes:1048576, maxDepth:18, maxNodes:100000, maxArrayLength:10000 };
const id = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,159}$/.test(value) && !/^(unknown|unspecified)$/i.test(value);
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const exact = (obj, fields) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).sort().join(',') === fields;
function fail(code = 'VALIDATION_FAILED') { throw Object.assign(Error('Invalid coverage request.'),{ code }); }
const stop = signal => { if (signal?.aborted) fail('CANCELLED'); };
const pointKey = point => JSON.stringify(point);
const fingerprint = value => sha256Text(JSON.stringify(value));
const xyz = p => Array.isArray(p) && p.length === 3 && p.every(v=>Number.isFinite(v) && v >= -0.5 && v < 0.5);
const label = s => typeof s === 'string' && s.length > 0 && s.length <= 256 && s.trim() === s &&
  !/[\x00-\x1f\x7f]/.test(s) && !/^(unknown|unspecified)$/i.test(s);

async function inspectCandidate(selection, candidate, index, signal) {
  stop(signal);
  const problems = [];
  const row = candidate ?? {};
  const candidateId = id(row.candidateId) ? row.candidateId : null;
  if (!row.projection) problems.push('supplied-projection-required');
  if (!candidateId || !exact(row,'assignments,candidateId,externalCell,projection,projectionMethodId,sampling'))
    problems.push('invalid-candidate-fields');
  const declaration = row.sampling ?? {};
  const grid = declaration.grid;
  const line = grid?.kind === 'line-path';
  const bulk = grid?.kind === 'periodic-3d-mesh';
  if (!exact(declaration,'bands,calculationId,energyUnit,energyZero,fileSHA256,grid,methodId,spinRepresentation,wavevectorConvention'))
    problems.push('incomplete-sampling-contract');
  if (declaration.methodId !== selection.methodId || row.projectionMethodId !== selection.methodId)
    problems.push('method-mismatch');
  const bands = declaration.bands;
  const validBands = Array.isArray(bands) && bands.length > 0 && bands.length <= 128 &&
    bands.every(n=>Number.isSafeInteger(n) && n >= 1) && new Set(bands).size === bands.length;
  if (!validBands) problems.push('missing-or-duplicate-band-identities');

  let points;
  if (line) {
    if (exact(grid,'kind,points') && Array.isArray(grid.points) && grid.points.length >= 2 &&
        grid.points.length <= 128 && grid.points.every(xyz) && new Set(grid.points.map(pointKey)).size >= 2)
      points = grid.points;
    else problems.push('invalid-line-path');
  } else if (bulk) {
    try { points = inspectPeriodicWeightedMesh(grid).points.map(p => p.fractionalReciprocal); }
    catch { problems.push('invalid-periodic-grid-or-weights'); }
  } else problems.push('unknown-sampling-kind');

  // Revalidate the selected source and original draft, never trust a serialized success marker.
  let inspected;
  try {
    inspected = inspectDeclaredSpinorProjection(selection.structure,selection,row.externalCell,
      row.assignments,row.projection,signal);
    if (inspected.status !== 'supplied-unverified') problems.push(inspected.reason ?? 'unsupported-projection');
  } catch (error) {
    stop(signal);
    problems.push(error.code === 'STALE_SELECTION' ? 'stale-source-or-basis' :
      error.code === 'RESOURCE_LIMIT' ? 'projection-limit' : 'invalid-cell-basis-or-rows');
  }
  const source = row.projection?.sourceEvidence;
  if (!digest(declaration.fileSHA256) || declaration.fileSHA256 !== source?.fileSHA256 ||
      !label(declaration.calculationId) || declaration.calculationId !== source?.calculationId)
    problems.push('electronic-source-mismatch');
  if (declaration.spinRepresentation !== 'total-spinor-no-axis' ||
      declaration.spinRepresentation !== row.projection?.spinRepresentation) problems.push('spin-mismatch');
  if (declaration.energyUnit !== 'eV' || declaration.energyUnit !== row.projection?.energyUnit ||
      !label(declaration.energyZero) || declaration.energyZero !== row.projection?.energyZero)
    problems.push('energy-reference-mismatch');
  if (declaration.wavevectorConvention !== 'fractional-reciprocal-3d' ||
      declaration.wavevectorConvention !== row.projection?.wavevectorConvention)
    problems.push('reciprocal-convention-mismatch');

  const entries = inspected?.entries ?? [];
  let missing = null, outside = null, expected = null;
  const missingExamples = [], undeclaredRowIndices = [];
  if (points && validBands && entries.length) {
    const unique = new Map();
    points.forEach((point,i) => {
      const key = pointKey(point);
      if (!unique.has(key)) unique.set(key,i);
    });
    expected = unique.size * bands.length;
    const declared = new Set(bands);
    const seen = new Set();
    entries.forEach((entry,i) => {
      const key = pointKey(entry.k);
      if (!unique.has(key) || !declared.has(entry.band)) undeclaredRowIndices.push(i);
      else seen.add(key + ':' + entry.band);
    });
    outside = undeclaredRowIndices.length;
    // The v2 reader has already rejected duplicate (k,band) keys.
    missing = expected - seen.size;
    if (missing) {
      examples: for (const [key,pointIndex] of unique) for (const band of bands) {
        if (!seen.has(key + ':' + band)) missingExamples.push({ pointIndex, band });
        if (missingExamples.length === 8) break examples;
      }
    }
    if (missing) problems.push('missing-k-band-pairs');
    if (outside) problems.push('undeclared-k-band-pairs');
  }
  const sampled = [...new Set(problems)];
  const weighted = [...sampled];
  if (!bulk) weighted.push(line ? 'line-path-has-no-bulk-quadrature' : 'weighted-mesh-required');
  const result = reasons => ({ status:reasons.length ? 'withheld' : 'review-only', reasons });
  return { index, candidateId, sampling:line ? 'line-path' : bulk ? 'periodic-3d-mesh' : 'unknown',
    candidateSHA256:await fingerprint(candidate), sourceDigest:digest(source?.fileSHA256) ? source.fileSHA256 : null,
    inspectedRows:entries.length, expectedPairs:expected, missingPairs:missing, outsidePairs:outside,
    missingExamples, undeclaredRowIndices,
    declaredSampleCount:points?.length ?? null, omittedProjectionWeightPresent:entries.some(e=>e.omittedWeight > 0),
    completeDegenerateGroups:inspected?.groups?.length ?? 0, sampledProjections:result(sampled),
    weightedWindow:result(weighted), totalDOS:result([...weighted,'complete-state-count-and-dos-product-required']),
    projectedDOS:result([...weighted,'bound-prebinned-partials-required']),
    realSpace:result([...sampled,'independent-state-or-wannier-grid-required']),
    bulkMotion:result([...weighted,'validated-velocity-or-hamiltonian-evidence-required']) };
}

/** Declarative projection coverage only. Never emits model admission, orbital states or DOS values. */
export async function inspectPeriodicOrbitalCoverage(input, signal) {
  stop(signal);
  inspectJson(input,limits);
  if (!exact(input,'candidates,selection') || !Array.isArray(input.candidates) ||
      !input.candidates.length || input.candidates.length > 32) fail();
  const { selection, candidates } = input;
  if (!exact(selection,'methodId,pack,structure,structureSHA256') || !id(selection.structure?.id) ||
      !id(selection.methodId) || !digest(selection.structureSHA256) || !id(selection.pack?.id) ||
      !label(selection.pack.version) || !digest(selection.pack.manifestSHA256) ||
      !Array.isArray(selection.structure.periodic) || selection.structure.periodic.length !== 3 ||
      !selection.structure.periodic.every(axis=>axis === true)) fail();
  const rows = await Promise.all(candidates.map((row,index)=>inspectCandidate(selection,row,index,signal)));
  stop(signal);
  return { schema:'periodic-orbital-coverage@1', structureId:selection.structure.id,
    structureSHA256:selection.structureSHA256, methodId:selection.methodId,
    pack:{id:selection.pack.id,version:selection.pack.version,manifestSHA256:selection.pack.manifestSHA256},
    rows, modelAdmissionCount:0, physicalQualification:false, independentVerification:false };
}

export async function dispatchPeriodicOrbitalCoverageAgent(text, signal) {
  let requestId = 'invalid-request';
  try {
    stop(signal);
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > limits.maxBytes) fail('RESOURCE_LIMIT');
    const command = JSON.parse(text);
    inspectJson(command,{...limits, maxDepth:20, maxNodes:100010});
    if (!exact(command,'arguments,method,protocolVersion,requestId') || command.protocolVersion !== 1 ||
        command.method !== method || !id(command.requestId) || !Array.isArray(command.arguments) ||
        command.arguments.length !== 1) fail();
    requestId = command.requestId;
    const value = await inspectPeriodicOrbitalCoverage(command.arguments[0],signal);
    const response = JSON.stringify({ protocolVersion:1, requestId, method, ok:true, value });
    if (new TextEncoder().encode(response).length > 131072) fail('RESOURCE_LIMIT');
    return response;
  } catch (err) {
    const code = ['CANCELLED','RESOURCE_LIMIT'].includes(err?.code) ? err.code : 'VALIDATION_FAILED';
    return JSON.stringify({protocolVersion:1, requestId, method, ok:false,
      error:{ code, message:'Periodic projection coverage unavailable.', diagnostics:[] }});
  }
}
