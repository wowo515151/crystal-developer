import { validateCafesSpatialCatalogue, searchCafesSpatialCatalogue } from '../../../dataviewer/clients/cafes-spatial-catalogue.mjs';

export const CAFES_CATALOGUE_SHA256 = '26b7860c82a274ba178cccde5063534b14dde1dd4539217c4be0fad28dbedc6d';
export const CAFES_SHARD_SHA256 = '235936b82a65f8b7f6ae3baa9f563b9e1e7100f59bdbbd47171be5e40f844bb8';
const fail = code => { throw Object.assign(new Error('CAFES catalogue selection unavailable.'), { code }); };
const check = signal => { if (signal?.aborted) fail('CANCELLED'); };
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
const rights = Object.freeze({ license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  authors: 'Tenghui Li and Chong Sun', doi: '10.5281/zenodo.23068308',
  record: 'https://zenodo.org/records/23068308', paper: 'https://doi.org/10.48550/arXiv.2610.00943',
  changes: 'One lowest-numeric frame per molecule in the first shard; extracted to compressed JSON.' });

export function matchCafesText(rows, text) {
  if (typeof text !== 'string' || text.length > 64) fail('VALIDATION_FAILED');
  const term = text.trim().toLowerCase();
  return rows.filter(row => !term || row.formula.toLowerCase() === term ||
    row.sampleId.toLowerCase().includes(term));
}

/** Metadata lookup over the verified retained view. Never opens a molecular payload. */
export function matchCafesFields(rows, query) {
  if (!query || typeof query !== 'object' || Array.isArray(query)) fail('VALIDATION_FAILED');
  const orbital = query.field === 'rhf-mo';
  const expected = orbital ? 'field,index,text' : 'field,text';
  if (Object.keys(query).sort().join(',') !== expected || !['rhf-mo', 'ccsd-density'].includes(query.field)
    || orbital && (!Number.isSafeInteger(query.index) || query.index < 1 || query.index > 256)) fail('VALIDATION_FAILED');
  const matches = matchCafesText(rows, query.text);
  const compatible = matches.filter(row => orbital ? row.rhfMoCount >= query.index : row.density === true);
  return { matches, compatible };
}

// Host capabilities are fixed by the caller module. Selections cannot supply paths or URLs.
export function createCafesCatalogueSelection({ readCatalogue, readSample, hashBytes }) {
  async function catalogue(signal) {
    check(signal);
    const bytes = await readCatalogue(signal);
    if (await hashBytes(bytes) !== CAFES_CATALOGUE_SHA256) fail('DATA_CORRUPT');
    check(signal);
    let raw;
    try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
    catch { fail('DATA_CORRUPT'); }
    if (raw.shardSHA256 !== CAFES_SHARD_SHA256 || raw.samples?.length !== 100) fail('DATA_CORRUPT');
    try { return { raw, validated: validateCafesSpatialCatalogue(raw) }; }
    catch { fail('DATA_CORRUPT'); }
  }
  async function list(query, signal) {
    const { raw, validated } = await catalogue(signal);
    if (query === undefined) return freeze({ count: validated.counts.retained, rights,
      catalogueSHA256: CAFES_CATALOGUE_SHA256, samples: validated.samples.map(({ sampleId, moleculeId, formula }) => ({ sampleId, moleculeId, formula })) });
    if (typeof query !== 'string' || query.length > 80) fail('VALIDATION_FAILED');
    try { return freeze(searchCafesSpatialCatalogue(raw, query)); }
    catch { fail('VALIDATION_FAILED'); }
  }
  async function inspect(selection, signal) {
    check(signal);
    if (!selection || Array.isArray(selection) || Object.keys(selection).sort().join(',') !== 'field,sampleId'
      || !/^qm9_\d{6}:frame-\d{6}$/.test(selection.sampleId || '')
      || !['rhf-mo', 'ccsd-density'].includes(selection.field?.kind)
      || Object.keys(selection.field).sort().join(',') !== (selection.field.kind === 'rhf-mo' ? 'index,kind' : 'kind')
      || selection.field.kind === 'rhf-mo' && (!Number.isSafeInteger(selection.field.index) || selection.field.index < 1 || selection.field.index > 256)) fail('VALIDATION_FAILED');
    const { validated } = await catalogue(signal);
    const row = validated.samples.find(s => s.sampleId === selection.sampleId && s.status === 'retained');
    if (!row) fail('COVERAGE_UNAVAILABLE');
    const compressed = await readSample(row, signal);
    if (compressed.length !== row.gzipBytes || await hashBytes(compressed) !== row.gzipSHA256) fail('DATA_CORRUPT');
    check(signal);
    // The host verifies the bounded decoded source bytes before parsing any arrays.
    const rawBytes = await readSample(row, signal, compressed);
    if (rawBytes.length !== row.rawJsonBytes || await hashBytes(rawBytes) !== row.rawJsonSHA256) fail('DATA_CORRUPT');
    let record;
    try { record = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBytes)); }
    catch { fail('DATA_CORRUPT'); }
    if (record.sample_id !== row.sampleId || record.molecule_id !== row.moleculeId || record.formula !== row.formula
      || record.source?.shard_sha256 !== CAFES_SHARD_SHA256 || record.source?.dataset_license !== 'CC BY 4.0'
      || !Number.isSafeInteger(record.nao) || record.nao < 1 || record.nao > 256 || record.nmo !== record.nao) fail('DATA_CORRUPT');
    const mo = selection.field.kind === 'rhf-mo';
    if (mo && selection.field.index > record.nmo) fail('COVERAGE_UNAVAILABLE');
    const matrix = mo ? record.C_HF_AO_rows_MO_columns : record.D_CCSD_spin_summed_unrelaxed;
    if (!Array.isArray(matrix) || matrix.length !== record.nao || matrix.some(r => !Array.isArray(r) || r.length !== record.nao || r.some(v => !Number.isFinite(v)))) fail('DATA_CORRUPT');
    // Hash the exact stored matrix as JSON.stringify UTF-8, without modifying its ordering.
    const matrixSHA256 = await hashBytes(new TextEncoder().encode(JSON.stringify(matrix)));
    check(signal);
    return freeze({ kind: 'cafes-stored-source-metadata', version: 1, sampleId: row.sampleId, moleculeId: row.moleculeId,
      formula: row.formula, catalogueSHA256: CAFES_CATALOGUE_SHA256, shardSHA256: CAFES_SHARD_SHA256,
      compressedSHA256: row.gzipSHA256, sourceRecordSHA256: row.rawJsonSHA256, matrixSHA256,
      matrixHashEncoding: 'UTF-8 JSON.stringify of stored source matrix', matrixConvention: mo ? 'AO rows, MO columns' : 'spin-summed unrelaxed CCSD 1-RDM',
      field: { kind: selection.field.kind, index: mo ? selection.field.index : null,
        quantity: mo ? 'orbital' : 'electron-density', units: mo ? 'bohr^-3/2' : 'bohr^-3',
        energyHartree: mo && Number.isFinite(record.epsilon_HF_Hartree?.[selection.field.index - 1]) ? record.epsilon_HF_Hartree[selection.field.index - 1] : null,
        occupation: mo && Number.isFinite(record.mo_occ_source_values?.[selection.field.index - 1]) ? record.mo_occ_source_values[selection.field.index - 1] : null },
      method: mo ? 'source RHF' : 'source CCSD', basis: 'def2-SVP declared by CAFES profile', rights,
      limits: { derivedGridSHA256: null, grid: 'unavailable; portable pinned evaluator asset not installed',
        nextAction: 'Build and review a pinned portable QH9 payload and manifest on GitHub, then qualify the existing evaluator.',
        scientificAccuracy: 'not-qualified' } });
  }
  return Object.freeze({ list, inspect });
}
