import { createCafesDerivedField } from './cafes-derived-field.mjs';
import { CAFES_CATALOGUE_SHA256, CAFES_SHARD_SHA256 } from './cafes-catalogue-selection.mjs';
const reportSHA = '0b12fdd27ba24c6a47d046a487e77c351fbba393d63a8e4b15ea36fad83b3a9e';
const fail = code => { throw Object.assign(new Error('CAFES browser field unavailable.'), { code }); };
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
    if (!response.ok) fail('COVERAGE_UNAVAILABLE');
    return await bounded(response.body, limit, signal);
  } catch (error) { check(signal); if (error?.code) throw error; fail('COVERAGE_UNAVAILABLE'); }
}
async function catalogue(signal) {
  const [a, b] = await Promise.all([read('catalogue.json', 1_000_000, signal), read('stage-report.json', 1_000_000, signal)]);
  if (await sha(a) !== CAFES_CATALOGUE_SHA256 || await sha(b) !== reportSHA) fail('DATA_CORRUPT');
  let source, report;
  try { source = JSON.parse(new TextDecoder().decode(a)); report = JSON.parse(new TextDecoder().decode(b)); } catch { fail('DATA_CORRUPT'); }
  if (source.shardSHA256 !== CAFES_SHARD_SHA256 || report.shardSHA256 !== CAFES_SHARD_SHA256
    || source.license !== 'CC BY 4.0' || report.license !== 'CC BY 4.0'
    || source.samples.length !== 100 || report.payloads.length !== 100) fail('DATA_CORRUPT');
  const rows = report.payloads.map(p => {
    const s = source.samples.find(s => s.sample_id === p.sampleId), file = p.sampleId?.replace(':', '__') + '.json.gz';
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
  return rows;
}
const inspect = createCafesDerivedField({ hashBytes: sha,
  resolveSelection: async (selection, signal) => {
    if (!['rhf-mo', 'ccsd-density'].includes(selection.field) || !/^qm9_\d{6}:frame-\d{6}$/.test(selection.sampleId || '')) fail('VALIDATION_FAILED');
    const row = (await catalogue(signal)).find(r => r.sampleId === selection.sampleId);
    return row ? { ...row, kind: selection.field } : null;
  },
  readPinned: async (row, signal) => {
    const compressed = await read('payloads/' + row.file, row.bytes, signal);
    if (compressed.length !== row.bytes || await sha(compressed) !== row.sha) fail('DATA_CORRUPT');
    if (typeof DecompressionStream !== 'function') fail('COVERAGE_UNAVAILABLE');
    try {
      const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'));
      return { compressed, raw: await bounded(stream, row.rawBytes, signal) };
    } catch (error) { check(signal); if (error?.code) throw error; fail('DATA_CORRUPT'); }
  }
});
export async function listBrowserCafesFields(signal) {
  return (await catalogue(signal)).map(({ sampleId, formula, basisFunctions }) => ({ sampleId, formula, rhfMoCount: basisFunctions, density: true }));
}
export const inspectBrowserCafesField = inspect;
