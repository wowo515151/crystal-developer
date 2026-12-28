import { readFile, lstat } from 'node:fs/promises';
import { createHash, webcrypto } from 'node:crypto';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { createCafesDerivedField } from '../../../packages/data/src/cafes-derived-field.mjs';
import { attestCafesParitySourceRow, createCafesParityPlan } from '../../../packages/data/src/cafes-parity-reduction.mjs';
import { CAFES_CATALOGUE_SHA256, CAFES_SHARD_SHA256 } from '../../../packages/data/src/cafes-catalogue-selection.mjs';
const root = new URL('../../../electronic-pipeline/fixtures/cafes-qm9/catalogue/', import.meta.url);
const reportSHA = '0b12fdd27ba24c6a47d046a487e77c351fbba393d63a8e4b15ea36fad83b3a9e';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const unzip = promisify(gunzip);
const fail = code => { throw Object.assign(new Error('CAFES catalogue field unavailable.'), { code }); };
if (!globalThis.crypto) globalThis.crypto = webcrypto;
async function read(relative, limit, signal) {
  if (signal?.aborted) fail('CANCELLED');
  try {
    const file = new URL(relative, root), info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink() || info.size > limit) fail('DATA_CORRUPT');
    const bytes = await readFile(file, { signal });
    if (bytes.length !== info.size) fail('DATA_CORRUPT');
    return bytes;
  } catch (error) {
    if (signal?.aborted) fail('CANCELLED');
    if (error?.code === 'DATA_CORRUPT') throw error;
    fail(error?.code === 'ENOENT' ? 'COVERAGE_UNAVAILABLE' : 'DATA_CORRUPT');
  }
}
async function catalogue(signal) {
  const [a, b] = await Promise.all([read('catalogue.json', 1_000_000, signal), read('stage-report.json', 1_000_000, signal)]);
  if (sha(a) !== CAFES_CATALOGUE_SHA256 || sha(b) !== reportSHA) fail('DATA_CORRUPT');
  let source, report;
  try { source = JSON.parse(a); report = JSON.parse(b); } catch { fail('DATA_CORRUPT'); }
  if (source.shardSHA256 !== CAFES_SHARD_SHA256 || report.shardSHA256 !== CAFES_SHARD_SHA256
    || source.license !== 'CC BY 4.0' || report.license !== 'CC BY 4.0'
    || source.samples.length !== 100 || report.payloads.length !== 100) fail('DATA_CORRUPT');
  const rows = report.payloads.map((p, index) => {
    const s = source.samples[index];
    const filename = p.sampleId?.replace(':', '__') + '.json.gz';
    if (!/^qm9_\d{6}:frame-\d{6}$/.test(p.sampleId || '') || p.artifact !== 'payloads/' + filename
      || s?.status !== 'retained' || s.molecule_id !== p.moleculeId || s.formula !== p.formula
      || s.nao !== p.basisFunctions || s.nmo !== p.molecularOrbitalCount || s.nmo !== s.nao
      || ![p.gzipSHA256, p.rawSHA256, p.geometryFrameSHA256, s.raw_json_sha256].every(h => /^[a-f0-9]{64}$/.test(h || ''))
      || !Number.isSafeInteger(p.gzipBytes) || p.gzipBytes < 1 || p.gzipBytes > 6 * 1024 * 1024
      || !Number.isSafeInteger(p.rawBytes) || p.rawBytes < 1 || p.rawBytes > 6 * 1024 * 1024
      || !Number.isSafeInteger(p.basisFunctions) || p.basisFunctions < 1 || p.basisFunctions > 256) fail('DATA_CORRUPT');
    return { sampleId: p.sampleId, formula: p.formula, file: filename, bytes: p.gzipBytes, sha: p.gzipSHA256,
      rawBytes: p.rawBytes, rawSHA: p.rawSHA256, frame: p.geometryFrameSHA256, extraction: s.raw_json_sha256,
      basisFunctions: p.basisFunctions };
  });
  if (new Set(rows.map(r => r.sampleId)).size !== 100) fail('DATA_CORRUPT');
  return rows;
}
const inspect = createCafesDerivedField({ hashBytes: async bytes => sha(bytes),
  resolveSelection: async (selection, signal) => {
    if (!['rhf-mo', 'ccsd-density'].includes(selection.field) || !/^qm9_\d{6}:frame-\d{6}$/.test(selection.sampleId || '')) fail('VALIDATION_FAILED');
    const row = (await catalogue(signal)).find(r => r.sampleId === selection.sampleId);
    return row ? { ...row, kind: selection.field } : null;
  },
  readPinned: async (row, signal) => {
    const compressed = await read('payloads/' + row.file, 6 * 1024 * 1024, signal);
    try { const raw = await unzip(compressed, { maxOutputLength: 6 * 1024 * 1024 });
      if (signal?.aborted) fail('CANCELLED'); return { compressed, raw }; }
    catch (error) { if (signal?.aborted) fail('CANCELLED'); fail('DATA_CORRUPT'); }
  }
});
export async function listNativeCafesCatalogueFields(signal) {
  return (await catalogue(signal)).map(({ sampleId, formula, basisFunctions }) => ({ sampleId, formula, rhfMoCount: basisFunctions, density: true }));
}
export const inspectNativeCafesCatalogueField = inspect;
export const inspectNativeCafesCatalogueFieldParity = inspect.parity;

// Metadata-only roster construction. It reads source pins and axis/occupation
// metadata; it never calls the stored-field evaluator or calculates a grid.
export async function buildNativeCafesCatalogueParityPlan(signal) {
  const rows = await catalogue(signal), planRows = [];
  for (let order = 0; order < rows.length; order++) {
    const row = rows[order];
    try {
      const compressed = await read('payloads/' + row.file, 6 * 1024 * 1024, signal);
      if (compressed.length !== row.bytes || sha(compressed) !== row.sha) throw Error();
      const raw = await unzip(compressed, { maxOutputLength: 6 * 1024 * 1024 });
      if (raw.length !== row.rawBytes || sha(raw) !== row.rawSHA) throw Error();
      const payload = JSON.parse(raw);
      planRows.push(await attestCafesParitySourceRow(row, payload, async bytes => sha(bytes), order));
    } catch (error) {
      if (signal?.aborted) fail('CANCELLED');
      planRows.push({ catalogueOrder: order, sampleId: row.sampleId, formula: row.formula, sourceStatus: 'unavailable',
        sourceRecordSHA256: row.rawSHA, compressedPayloadSHA256: row.sha, geometryFrameSHA256: row.frame,
        ccsdArraySHA256: null, basisFunctions: row.basisFunctions, sourceSpin: null, spinSemantics: null });
    }
  }
  return createCafesParityPlan(planRows);
}
