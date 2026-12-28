// Isolate the existing viewer's caches from every other library manifest.
import { loadOrbitalField } from '../../../dataviewer/orbitals/library.mjs?cafes-fixed-native-v1';
import { STORED_QH9_LIMITS } from '../../../dataviewer/orbitals/stored-qh9.mjs';
import { CAFES_SHARD_SHA256 } from './cafes-catalogue-selection.mjs';
import { summarizeCafesGridEvidence } from './cafes-grid-evidence.mjs';

const fail = code => { throw Object.assign(new Error('CAFES derived field unavailable.'), { code }); };
const check = signal => { if (signal?.aborted) fail('CANCELLED'); };
const denseIndices = value => Array.isArray(value) && Reflect.ownKeys(value).length === value.length + 1 &&
  Array.from({length:value.length},(_,index)=>Object.hasOwn(value,index)).every(Boolean);
const policy = Object.freeze({ spacingBohr: 0.45, marginBohr: 4.2, maxDimension: 36, maxVoxels: 35000 });
const symbols = { 1: 'H', 6: 'C', 7: 'N', 8: 'O', 9: 'F' };
const selections = Object.freeze([
  Object.freeze({ sampleId: 'qm9_000001:frame-000217', kind: 'rhf-mo', index: 1,
    file: 'qm9_000001__frame-000217.json.gz', bytes: 22392, sha: '0b3e3d495ff6ae464e18ed7cf1825661ff2aac1fbcf02346c9bc23a8cf43083c',
    rawBytes: 58413, rawSHA: '96075e4df5fc03d3d853c4b6a37e0f62aae01b32350741f4252d148bb078d52a',
    frame: '21ef6e46827ea20bc99f6289fdfa1ad7a7c1df136e715512ad476d190ba22d42',
    extraction: 'cb2edb79697a07ab0fbacf3184858c472cc3d3dd2d0b93682494477cec6b1ecf' }),
  Object.freeze({ sampleId: 'qm9_000002:frame-000226', kind: 'ccsd-density',
    file: 'qm9_000002__frame-000226.json.gz', bytes: 16836, sha: 'c2ecc3c016d3ad78cd651375a9b45e92fb3cd5450bb3c0c36935eb30472c77f0',
    rawBytes: 43554, rawSHA: '6c4920ca3073348fc047d8bf6018b36c4771b77665a0f16e4f1a6dd5f8308bb1',
    frame: 'e6b40ea21e6bfef3a98b30edc57c72a80fde5b765fe64b5629f4c4b0787f4de7',
    extraction: '1b804dd37633cc6af2b422e7abf94a5f7aadf5aad4ef2caba2011b5f5b7c7231' })
]);
export const listCafesDerivedFields = () => selections.map(({ sampleId, kind, index }) => ({ sampleId, kind, index: index ?? null }));

// readPinned returns verified compressed and decoded bytes for the fixed filename only.
export function createCafesDerivedField({ readPinned, hashBytes, resolveSelection, projectStoredQh9Mo }) {
  async function inspect(selection, signal, parity = false) {
    check(signal);
    const keys = selection?.field === 'rhf-mo' && resolveSelection ? 'field,index,indices,sampleId' : 'field,indices,sampleId';
    if (!selection || Array.isArray(selection) || Object.keys(selection).sort().join(',') !== keys
      || !denseIndices(selection.indices) || selection.indices.length > 32
      || selection.indices.some(i => !Number.isSafeInteger(i) || i < 0 || i >= 35000)
      || new Set(selection.indices).size !== selection.indices.length) fail('VALIDATION_FAILED');
    if (typeof selection.sampleId !== 'string' || typeof selection.field !== 'string') fail('VALIDATION_FAILED');
    selection = { ...selection, indices: [...selection.indices] };
    const row = resolveSelection ? await resolveSelection(selection, signal)
      : selections.find(s => s.sampleId === selection.sampleId && s.kind === selection.field);
    if (!row) fail('COVERAGE_UNAVAILABLE');
    if (projectStoredQh9Mo && row.kind !== 'rhf-mo') fail('COVERAGE_UNAVAILABLE');
    const sourceIndex = resolveSelection ? selection.index : row.index;
    if (row.kind === 'rhf-mo' && (!Number.isSafeInteger(sourceIndex) || sourceIndex < 1 || sourceIndex > (row.basisFunctions ?? 256))) fail('COVERAGE_UNAVAILABLE');
    const { compressed, raw } = await readPinned(row, signal);
    check(signal);
    if (compressed.length !== row.bytes || raw.length !== row.rawBytes || await hashBytes(compressed) !== row.sha
      || await hashBytes(raw) !== row.rawSHA) fail('DATA_CORRUPT');
    let payload;
    try { payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); } catch { fail('DATA_CORRUPT'); }
    const source = payload.source;
    if (payload.schema !== 'crystal-developer.stored-qh9-spatial-molecular.v1' || source?.sampleId !== row.sampleId
      || source.moleculeId !== row.sampleId.split(':')[0] || source.shardSHA256 !== CAFES_SHARD_SHA256
      || source.geometryFrameSHA256 !== row.frame || source.license !== 'CC BY 4.0' || source.doi !== '10.5281/zenodo.23068308'
      || payload.sourceIntegrity?.sourceSampleRawSHA256 !== row.extraction
      || row.basisFunctions !== undefined && payload.basisFunctions !== row.basisFunctions) fail('DATA_CORRUPT');
    const sourceSpin = Number.isFinite(source.sourceSpin) ? source.sourceSpin : null;
    const spinSemantics = typeof source.spinSemantics === 'string' ? source.spinSemantics : 'not supplied by retained source payload';
    const geometryRows = payload.atoms.map(a => {
      if (!symbols[a.atomicNumber] || !Array.isArray(a.positionAngstrom) || a.positionAngstrom.length !== 3
        || a.positionAngstrom.some(v => !Number.isFinite(v))) fail('DATA_CORRUPT');
      return `${symbols[a.atomicNumber]} ${a.positionAngstrom.map(v => v.toFixed(12)).join(' ')}`;
    });
    const geometry = { format: 'xyz', units: 'angstrom', frameSHA256: row.frame,
      data: [String(geometryRows.length), `CAFES-QM9 ${row.sampleId}; source HF/CCSD frame in angstroms; source geometry, no PubChem substitution`, ...geometryRows, ''].join('\n') };
    const mo = row.kind === 'rhf-mo';
    const sourceOrbital = mo ? payload.molecularOrbitals?.[sourceIndex - 1] : null;
    if (mo && (sourceOrbital?.sourceIndex !== sourceIndex || !Number.isFinite(sourceOrbital.sourceOccupation))) fail('DATA_CORRUPT');
    const fieldSemantics = mo
      ? 'source RHF spatial molecular-orbital amplitude; source occupation is supplied separately; no orbital-specific alpha/beta channel label'
      : typeof source.densityConvention === 'string' ? source.densityConvention : 'source density convention not supplied';
    const field = { id: mo ? `rhf-mo-${sourceIndex}` : 'density', file: row.file, compression: 'gzip', bytes: row.bytes,
      sha256: row.sha, textBytes: row.rawBytes, textSHA256: row.rawSHA,
      evaluator: { type: mo ? 'stored-qh9-rhf-mo' : 'stored-qh9-ccsd-density', aoConvention: 'qh9',
        sourceItemId: source.moleculeId, sourceSampleId: row.sampleId, sourceShardSHA256: CAFES_SHARD_SHA256,
        geometryFrameSHA256: row.frame, gridPolicy: policy, ...(mo ? { sourceIndex } : {}) } };
    // The cache key includes the fixed source and policy identity. This isolated module is never shared with other manifests.
    const dataset = { id: `cafes-fixed-${row.sha}-grid-v1`, name: `CAFES-QM9 ${row.sampleId}`, geometry, fields: [field] };
    const baseUrl = globalThis.location?.origin
      ? new URL('../../../cafes-evaluator-internal/', import.meta.url).href : 'https://native-cafes.invalid/';
    try {
      const loaded = await loadOrbitalField(dataset, field, { baseUrl, signal,
        ...(projectStoredQh9Mo ? { projectStoredQh9Mo } : {}),
        fetchImpl: async url => { check(signal); if (url !== baseUrl + row.file) fail('COVERAGE_UNAVAILABLE'); return new Response(compressed); } });
      check(signal);
      if (loaded.format !== 'cube' || loaded.grid.voxelCount > policy.maxVoxels) fail('DATA_CORRUPT');
      const result = { kind: 'cafes-derived-field-observation', version: 1, sampleId: row.sampleId, field: row.kind,
        source: { moleculeId: source.moleculeId, doi: source.doi, license: source.license, creators: ['Tenghui Li', 'Chong Sun'],
          notice: 'electronic-pipeline/fixtures/cafes-qm9/NOTICE.md', shardSHA256: CAFES_SHARD_SHA256,
          extractionSHA256: row.extraction, compressedPayloadSHA256: row.sha, decodedPayloadSHA256: row.rawSHA,
          geometryFrameSHA256: row.frame, ccsdArraySHA256: source.ccsdArraySHA256 },
        method: mo ? 'source RHF' : 'source CCSD spin-summed unrelaxed 1-RDM', basis: 'def2-SVP',
        units: mo ? 'bohr^-3/2' : 'electron/bohr^3', sourceOrbitalIndex: mo ? sourceIndex : null,
        sourceOrbitalOccupation: mo ? sourceOrbital.sourceOccupation : null, fieldSemantics,
        sourceSpin, spinSemantics, gridPolicy: policy,
        effectiveMaxVoxels: mo ? policy.maxVoxels : Math.min(policy.maxVoxels, Math.max(8, Math.floor(STORED_QH9_LIMITS.maxDensityOps / payload.basisFunctions ** 2))),
        representation: 'derived CUBE UTF-8 from stored QH9 evaluator', derivedCubeSHA256: await hashBytes(loaded.bytes),
        dimensions: loaded.grid.dimensions, voxelCount: loaded.grid.voxelCount,
        origin: loaded.grid.origin, axes: loaded.grid.axes, coordinateUnits: loaded.grid.units,
        ...(loaded.projection ? { projection: loaded.projection,
          minimum: loaded.grid.values.reduce((value, next) => Math.min(value, next), Infinity),
          maximum: loaded.grid.values.reduce((value, next) => Math.max(value, next), -Infinity) } : {}),
        samples: selection.indices.map(index => { if (index >= loaded.grid.voxelCount) fail('VALIDATION_FAILED');
          return { index, value: loaded.grid.values[index] }; }), scientificAccuracy: 'not-qualified', solverRun: false };
      if (parity) result.parityEvidence = await summarizeCafesGridEvidence({ values: loaded.grid.values,
        axes: loaded.grid.axes, origin: loaded.grid.origin, dimensions: loaded.grid.dimensions,
        coordinateUnits: loaded.grid.units, kind: row.kind, hashBytes });
      return result;
    } catch (error) { check(signal); if (error?.code) throw error; fail('DATA_CORRUPT'); }
  }
  inspect.parity = (selection, signal) => inspect(selection, signal, true);
  return inspect;
}
