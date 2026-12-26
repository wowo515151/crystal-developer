import { readFile, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { createCafesCatalogueSelection } from '../../../packages/data/src/cafes-catalogue-selection.mjs';
import { classifyCafesFrontierGroups } from '../../../packages/data/src/cafes-frontier-groups.mjs';

const root = new URL('../../../electronic-pipeline/fixtures/cafes-qm9/catalogue/', import.meta.url);
const unzip = promisify(gunzip);
const fail = code => { throw Object.assign(new Error('CAFES catalogue selection unavailable.'), { code }); };
async function readData(relative, limit, signal) {
  if (signal?.aborted) fail('CANCELLED');
  try {
    const file = new URL(relative, root);
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink() || info.size > limit) fail('DATA_CORRUPT');
    const bytes = await readFile(file, { signal });
    if (bytes.length !== info.size) fail('DATA_CORRUPT');
    return bytes;
  } catch (error) {
    if (signal?.aborted) fail('CANCELLED');
    if (error?.code === 'DATA_CORRUPT') throw error;
    fail('COVERAGE_UNAVAILABLE');
  }
}
const sources = {
  hashBytes: async bytes => createHash('sha256').update(bytes).digest('hex'),
  readCatalogue: signal => readData('catalogue.json', 1_000_000, signal),
  readSample: async (row, signal, compressed) => {
    if (compressed) {
      try {
        const decoded = await unzip(compressed, { maxOutputLength: 6 * 1024 * 1024 });
        if (signal?.aborted) fail('CANCELLED');
        return decoded;
      } catch (error) { if (signal?.aborted) fail('CANCELLED'); fail('DATA_CORRUPT'); }
    }
    if (!/^samples\/qm9_\d{6}__frame-\d{6}\.json\.gz$/.test(row.artifact)) fail('DATA_CORRUPT');
    return readData(row.artifact, 6 * 1024 * 1024, signal);
  }
};
const capture = createCafesCatalogueSelection(sources);
export const listNativeCafesCatalogue = (query, signal) => capture.list(query, signal);
export async function inspectNativeCafesCatalogue(selection, signal) {
  if (signal?.aborted) fail('CANCELLED');
  if (!selection || Array.isArray(selection) || Object.keys(selection).sort().join(',') !== 'field,sampleId')
    fail('VALIDATION_FAILED');
  const { sampleId, field } = selection;
  if (typeof sampleId !== 'string' || !field || typeof field !== 'object' || Array.isArray(field))
    fail('VALIDATION_FAILED');
  // Own the scalar identifiers before the first asynchronous catalogue read.
  return capture.inspect({sampleId, field:{...field}}, signal);
}

/** Read the source table for one retained frame. No field evaluator is loaded. */
export async function listNativeCafesOrbitalLevels(sampleId, signal) {
  if (signal?.aborted) fail('CANCELLED');
  if (typeof sampleId !== 'string') fail('VALIDATION_FAILED');
  // Keep the decoded buffer private to this call. The shared selector verifies
  // both digests, record identity and the orbital matrix before we read it.
  let decoded;
  const reader = createCafesCatalogueSelection({...sources, async readSample(row, token, compressed) {
    const bytes = await sources.readSample(row, token, compressed);
    if (compressed) decoded = bytes;
    return bytes;
  }});
  const verified = await reader.inspect({sampleId,field:{kind:'rhf-mo',index:1}},signal);
  if (signal?.aborted) fail('CANCELLED');
  const record = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(decoded));
  const {nmo,epsilon_HF_Hartree:energy,mo_occ_source_values:occupation} = record;
  if (record.source?.orbital_energy_units !== 'Hartree' ||
      ![energy,occupation].every(values => Array.isArray(values) && values.length === nmo &&
        values.every(value => value === null || Number.isFinite(value)))) fail('DATA_CORRUPT');
  const rows = energy.map((energyHartree,i) => Object.freeze({
    index:i+1,energyHartree,occupation:occupation[i]
  }));
  const frontierGroups = classifyCafesFrontierGroups(rows);
  const {field,limits,...source} = verified;
  return Object.freeze({...source,kind:'cafes-stored-orbital-levels',rows:Object.freeze(rows),
    spin:null,energyReference:null,frontier:null,frontierGroups,scientificAccuracy:limits.scientificAccuracy,
    scope:'Stored RHF columns in source order. Frontier groups use source occupations and a declared 1e-8 Hartree tie tolerance; no spin assignment, energy-zero assumption or grid evaluation.'});
}
