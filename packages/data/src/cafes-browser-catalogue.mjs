import { createCafesDerivedField } from './cafes-derived-field.mjs';
import { CAFES_CATALOGUE_SHA256, CAFES_SHARD_SHA256 } from './cafes-catalogue-selection.mjs';
import { classifyCafesFrontierGroups } from './cafes-frontier-groups.mjs';
import { attestCafesParitySourceRow, createCafesParityPlan } from './cafes-parity-reduction.mjs';
const reportSHA = '0b12fdd27ba24c6a47d046a487e77c351fbba393d63a8e4b15ea36fad83b3a9e';
const fail = (code, reason) => { throw Object.assign(new Error('CAFES browser field unavailable.'), { code, reason }); };
const check = signal => { if (signal?.aborted) fail('CANCELLED'); };
const sha = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
const root = () => new URL('../../../cafes-catalogue-assets/', import.meta.url).href;
async function bounded(stream, limit, signal) {
  if (!stream) fail('DATA_CORRUPT');
  const reader = stream.getReader(), chunks = []; let size = 0;
  try {
    for (;;) {
      check(signal); const { done, value } = await reader.read(); if (done) break;
      size += value.length; if (size > limit) fail('DATA_CORRUPT'); chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  check(signal); return bytes;
}
async function read(relative, limit, signal) {
  check(signal);
  try {
    const response = await fetch(root() + relative, { signal, redirect: 'error', credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 401 || response.status === 403) fail('COVERAGE_UNAVAILABLE', 'ACCESS');
      if (response.status === 404 || response.status === 410) fail('COVERAGE_UNAVAILABLE', 'MISSING');
      fail('COVERAGE_UNAVAILABLE', 'SERVICE');
    }
    return await bounded(response.body, limit, signal);
  } catch (error) {
    check(signal);
    if (error?.code === 'COVERAGE_UNAVAILABLE' || error?.code === 'DATA_CORRUPT') throw error;
    fail('COVERAGE_UNAVAILABLE', 'CONNECTION');
  }
}
async function catalogue(signal) {
  const [a, b] = await Promise.all([read('catalogue.json', 1_000_000, signal), read('stage-report.json', 1_000_000, signal)]);
  if (await sha(a) !== CAFES_CATALOGUE_SHA256 || await sha(b) !== reportSHA) fail('DATA_CORRUPT', 'DIGEST');
  let source, report;
  try { source = JSON.parse(new TextDecoder().decode(a)); report = JSON.parse(new TextDecoder().decode(b)); }
  catch { fail('DATA_CORRUPT', 'PARSE'); }
  if (source?.license !== 'CC BY 4.0' || report?.license !== 'CC BY 4.0') fail('DATA_CORRUPT', 'LICENSE');
  if (source.shardSHA256 !== CAFES_SHARD_SHA256 || report.shardSHA256 !== CAFES_SHARD_SHA256
    || source.samples.length !== 100 || report.payloads.length !== 100) fail('DATA_CORRUPT');
  const rows = report.payloads.map((p, index) => {
    const s = source.samples[index], file = p.sampleId?.replace(':', '__') + '.json.gz';
    if (!/^qm9_\d{6}:frame-\d{6}$/.test(p.sampleId || '') || p.artifact !== 'payloads/' + file
      || s?.status !== 'retained' || s.molecule_id !== p.moleculeId || s.formula !== p.formula
      || s.nao !== p.basisFunctions || s.nmo !== p.molecularOrbitalCount || s.nmo !== s.nao
      || ![p.gzipSHA256, p.rawSHA256, p.geometryFrameSHA256, s.raw_json_sha256].every(h => /^[a-f0-9]{64}$/.test(h || ''))
      || !Number.isSafeInteger(p.gzipBytes) || p.gzipBytes < 1 || p.gzipBytes > 6 * 1024 * 1024
      || !Number.isSafeInteger(p.rawBytes) || p.rawBytes < 1 || p.rawBytes > 6 * 1024 * 1024
      || !Number.isSafeInteger(p.basisFunctions) || p.basisFunctions < 1 || p.basisFunctions > 256) fail('DATA_CORRUPT');
    return { sampleId: p.sampleId, formula: p.formula, file, bytes: p.gzipBytes, sha: p.gzipSHA256,
      rawBytes: p.rawBytes, rawSHA: p.rawSHA256, frame: p.geometryFrameSHA256, extraction: s.raw_json_sha256, basisFunctions: p.basisFunctions };
  });
  if (new Set(rows.map(r => r.sampleId)).size !== 100) fail('DATA_CORRUPT');
  if (paired) {
    for (let i=0;i<50;i++) {
      const left=rows[i], right=rows[i+50];
      const pair={file:'pair-'+i+'.bin',split:left.bytes,bytes:left.bytes+right.bytes,
        first:left.sha,second:right.sha};
      if (pair.bytes>1024*1024) fail('DATA_CORRUPT');
      left.pair=right.pair=pair;
      left.second=false;
      right.second=true;
    }
  }
  return rows;
}
// A completed explicit listing pins a private metadata snapshot for this page.
// Never share a caller's signal, a failed request or a decoded field payload.
let listedRows, listingGeneration = 0;
let paired = false;
// Called at startup only by the opt-in full catalogue build.
export function enablePairedCafesAssets() {
  if (paired) return;
  paired = true;
  listedRows = undefined;
  listingGeneration++;
}
async function readMember(row,signal) {
  if (!row.pair) return read('payloads/'+row.file,row.bytes,signal);
  const pair=row.pair;
  const bytes=await read('payloads/'+pair.file,pair.bytes,signal);
  const first=bytes.subarray(0,pair.split), second=bytes.subarray(pair.split);
  if (bytes.length!==pair.bytes || await sha(first)!==pair.first || await sha(second)!==pair.second)
    fail('DATA_CORRUPT','DIGEST');
  check(signal);
  return row.second ? second : first;
}
const sourceReader = { hashBytes: sha,
  resolveSelection: async (selection, signal) => {
    if (!['rhf-mo', 'ccsd-density'].includes(selection.field) || !/^qm9_\d{6}:frame-\d{6}$/.test(selection.sampleId || '')) fail('VALIDATION_FAILED');
    check(signal);
    const row = (listedRows ?? await catalogue(signal)).find(r => r.sampleId === selection.sampleId);
    return row ? { ...row, kind: selection.field } : null;
  },
  readPinned: async (row, signal) => {
    const compressed = await readMember(row,signal);
    if (compressed.length !== row.bytes || await sha(compressed) !== row.sha) fail('DATA_CORRUPT', 'DIGEST');
    if (typeof DecompressionStream !== 'function') fail('COVERAGE_UNAVAILABLE', 'DECOMPRESSION');
    try {
      const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'));
      return { compressed, raw: await bounded(stream, row.rawBytes, signal) };
    } catch (error) { check(signal); if (error?.code) throw error; fail('DATA_CORRUPT'); }
  }
};
const inspect = createCafesDerivedField(sourceReader);
const cafesQh9GpuJsProjector = Object.freeze({ id:'cafes-qh9-gpujs-projector@1',
  project: async input => {
    const { projectGpuJsQh9OrbitalBatch } = await import('../../../dataviewer/solvers/adapters/gpujs-qh9-orbital-host.mjs');
    const { signal, ...batch } = input;
    return projectGpuJsQh9OrbitalBatch(batch,{signal});
  } });
const inspectGpu = createCafesDerivedField({ ...sourceReader, projectStoredQh9Mo: cafesQh9GpuJsProjector });

// Read the existing pinned spatial payload without deriving a grid or
// retaining decoded coefficients across selections.
export async function listBrowserCafesOrbitalLevels(sampleId, signal) {
  check(signal);
  if (typeof sampleId !== 'string') fail('VALIDATION_FAILED');
  const row = await sourceReader.resolveSelection({sampleId,field:'rhf-mo'},signal);
  if (!row) fail('COVERAGE_UNAVAILABLE');
  const {raw} = await sourceReader.readPinned(row,signal);
  if (raw.length !== row.rawBytes || await sha(raw) !== row.rawSHA) fail('DATA_CORRUPT','DIGEST');
  check(signal);
  let payload;
  try { payload = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)); }
  catch { fail('DATA_CORRUPT'); }
  const source = payload?.source, levels = payload?.molecularOrbitals;
  if (payload?.schema !== 'crystal-developer.stored-qh9-spatial-molecular.v1' ||
      source?.sampleId !== sampleId || source.moleculeId !== sampleId.split(':')[0] ||
      source.referenceMethod !== 'rhf' || source.license !== 'CC BY 4.0' ||
      source.shardSHA256 !== CAFES_SHARD_SHA256 || source.doi !== '10.5281/zenodo.23068308' ||
      source.geometryFrameSHA256 !== row.frame || payload.sourceIntegrity?.sourceSampleRawSHA256 !== row.extraction ||
      payload.formula !== row.formula || payload.basisFunctions !== row.basisFunctions ||
      !Array.isArray(levels) || levels.length !== row.basisFunctions) fail('DATA_CORRUPT');
  const rows = levels.map((mo,i) => {
    if (mo?.sourceIndex !== i+1 || ![mo.energyHartree,mo.sourceOccupation].every(
      v => v === null || Number.isFinite(v))) fail('DATA_CORRUPT');
    return Object.freeze({index:i+1,energyHartree:mo.energyHartree,occupation:mo.sourceOccupation});
  });
  const frontierGroups = classifyCafesFrontierGroups(rows);
  return Object.freeze({sampleId,sourceRecordSHA256:row.extraction,geometryFrameSHA256:row.frame,
    rows:Object.freeze(rows),spin:null,energyReference:null,frontier:null,frontierGroups});
}
export async function listBrowserCafesFields(signal) {
  const generation = ++listingGeneration;
  listedRows = undefined;
  const verified = await catalogue(signal);
  check(signal);
  if (generation === listingGeneration) listedRows = verified;
  return verified.map(({ sampleId, formula, basisFunctions }) => ({ sampleId, formula, rhfMoCount: basisFunctions, density: true }));
}
export const inspectBrowserCafesField = inspect;
export const inspectBrowserCafesFieldParity = inspect.parity;
export const inspectBrowserCafesFieldGpu = inspectGpu;

// Metadata-only, aggregate-ready roster; it does not call the field evaluator.
export async function buildBrowserCafesCatalogueParityPlan(signal) {
  const rows = await catalogue(signal), out = [];
  for (let order = 0; order < rows.length; order++) {
    const row = rows[order];
    try {
      const { raw } = await sourceReader.readPinned(row, signal);
      if (raw.length !== row.rawBytes || await sha(raw) !== row.rawSHA) fail('DATA_CORRUPT');
      const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
      out.push(await attestCafesParitySourceRow(row, payload, sha, order));
    } catch (error) {
      check(signal);
      out.push({ catalogueOrder: order, sampleId: row.sampleId, formula: row.formula, sourceStatus: 'unavailable',
        sourceRecordSHA256: row.rawSHA, compressedPayloadSHA256: row.sha, geometryFrameSHA256: row.frame,
        ccsdArraySHA256: null, basisFunctions: row.basisFunctions, sourceSpin: null, spinSemantics: null });
    }
  }
  return createCafesParityPlan(out);
}
