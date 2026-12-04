const RECORD_URL = 'https://zenodo.org/records/23068308';
const RECORD_DOI = '10.5281/zenodo.23068308';
const RECORD_LICENSE = 'CC BY 4.0';
const VIEW_INDEX_SCHEMA = 'cafes-qm9-search-index.v1';
const MAX_DISPLAY_RESULTS = 20;
const MOLECULE_ID = /^qm9_\d{6}$/u;
const SAMPLE_ID = /^(qm9_\d{6}):(frame-\d{6})$/u;
const SHA256 = /^[a-f0-9]{64}$/iu;
const ELEMENTS = new Set([
  'H','He','Li','Be','B','C','N','O','F','Ne','Na','Mg','Al','Si','P','S','Cl','Ar','K','Ca','Sc','Ti','V','Cr','Mn','Fe','Co','Ni','Cu','Zn',
  'Ga','Ge','As','Se','Br','Kr','Rb','Sr','Y','Zr','Nb','Mo','Tc','Ru','Rh','Pd','Ag','Cd','In','Sn','Sb','Te','I','Xe','Cs','Ba','La','Ce',
  'Pr','Nd','Pm','Sm','Eu','Gd','Tb','Dy','Ho','Er','Tm','Yb','Lu','Hf','Ta','W','Re','Os','Ir','Pt','Au','Hg','Tl','Pb','Bi','Po','At','Rn',
  'Fr','Ra','Ac','Th','Pa','U','Np','Pu','Am','Cm','Bk','Cf','Es','Fm','Md','No','Lr','Rf','Db','Sg','Bh','Hs','Mt','Ds','Rg','Cn','Nh','Fl','Mc','Lv','Ts','Og',
]);

function fail(message) {
  throw new TypeError(`Invalid CAFES spatial catalogue: ${message}`);
}

function parseFormulaCounts(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 256) return false;
  const parts = [...value.matchAll(/([A-Z][a-z]?)(\d*)/gu)];
  if (parts.length === 0 || parts.map(part => part[0]).join('') !== value) return false;
  const counts = new Map();
  for (const [, symbol, countText] of parts) {
    if (!ELEMENTS.has(symbol) || counts.has(symbol)) return false;
    if (countText && !/^[1-9]\d*$/u.test(countText)) return false;
    const count = countText ? Number(countText) : 1;
    if (!Number.isSafeInteger(count) || count < 1) return false;
    counts.set(symbol, count);
  }
  return counts;
}

function toHillFormula(counts) {
  if (!(counts instanceof Map) || counts.size === 0) return null;
  const symbols = [...counts.keys()];
  const order = symbols.includes('C')
    ? ['C', ...(counts.has('H') ? ['H'] : []), ...symbols.filter(symbol => symbol !== 'C' && symbol !== 'H').sort()]
    : symbols.sort();
  return order.map(symbol => `${symbol}${counts.get(symbol) === 1 ? '' : counts.get(symbol)}`).join('');
}

function validHillFormula(value) {
  const counts = parseFormulaCounts(value);
  return counts !== false && toHillFormula(counts) === value;
}

function positiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function expectedArtifact(sampleId) {
  const match = SAMPLE_ID.exec(sampleId);
  if (!match) return null;
  return `samples/${match[1]}__${match[2]}.json.gz`;
}

function validateEntry(entry, index, compact = false) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail(`sample entry ${index} must be an object`);
  const identity = SAMPLE_ID.exec(entry.sample_id || '');
  if (!identity) fail(`sample entry ${index} has an invalid sample_id`);
  if (entry.molecule_id !== identity[1]) fail(`sample ${entry.sample_id} molecule_id does not match its source sample ID`);
  if (entry.status === 'retained') {
    if (!validHillFormula(entry.formula)) fail(`retained sample ${entry.sample_id} has an invalid Hill formula`);
    if (compact) {
      const match = SAMPLE_ID.exec(entry.sample_id);
      const path = `data/cafes-qm9/${match?.[1]}__${match?.[2]}.json.gz`;
      if (entry.payload_artifact !== path || !/^data\/cafes-qm9\/qm9_\d{6}__frame-\d{6}\.json\.gz$/u.test(entry.payload_artifact || '')) {
        fail(`retained sample ${entry.sample_id} payload is not its safe source-bound CAFES path`);
      }
      if (!positiveInteger(entry.payload_bytes) || !SHA256.test(entry.payload_sha256 || '')
        || !SHA256.test(entry.source_raw_json_sha256 || '') || !SHA256.test(entry.geometry_frame_sha256 || '')) {
        fail(`retained sample ${entry.sample_id} payload and source hashes must be SHA-256 hex with positive payload size`);
      }
      return Object.freeze({ sampleId: entry.sample_id, moleculeId: entry.molecule_id, formula: entry.formula, status: 'retained',
        artifact: entry.payload_artifact, rawJsonBytes: null, rawJsonSHA256: entry.source_raw_json_sha256.toLowerCase(),
        gzipBytes: entry.payload_bytes, gzipSHA256: entry.payload_sha256.toLowerCase(), geometryFrameSHA256: entry.geometry_frame_sha256.toLowerCase() });
    }
    const path = expectedArtifact(entry.sample_id);
    if (entry.artifact !== path || !/^samples\/qm9_\d{6}__frame-\d{6}\.json\.gz$/u.test(entry.artifact)) fail(`retained sample ${entry.sample_id} artifact is not its safe source-bound samples/*.json.gz path`);
    if (!positiveInteger(entry.raw_json_bytes) || !positiveInteger(entry.gzip_bytes)) fail(`retained sample ${entry.sample_id} byte counts must be positive integers`);
    if (!SHA256.test(entry.raw_json_sha256 || '') || !SHA256.test(entry.gzip_sha256 || '')) fail(`retained sample ${entry.sample_id} hashes must be SHA-256 hex`);
    return Object.freeze({
      sampleId: entry.sample_id, moleculeId: entry.molecule_id, formula: entry.formula, status: 'retained', artifact: entry.artifact,
      rawJsonBytes: entry.raw_json_bytes, rawJsonSHA256: entry.raw_json_sha256.toLowerCase(),
      gzipBytes: entry.gzip_bytes, gzipSHA256: entry.gzip_sha256.toLowerCase(),
    });
  }
  if (entry.status === 'unsupported') {
    if (typeof entry.reason_code !== 'string' || !entry.reason_code.trim() || typeof entry.reason !== 'string' || !entry.reason.trim()) {
      fail(`unsupported sample ${entry.sample_id} must retain its reason_code and reason`);
    }
    return Object.freeze({ sampleId: entry.sample_id, moleculeId: entry.molecule_id, status: 'unsupported',
      reasonCode: entry.reason_code, reason: entry.reason });
  }
  fail(`sample ${entry.sample_id} has an unsupported status`);
}

/** Validate a CAFES-QM9 extraction manifest and bind each entry to its source record and frame ID. */
export function validateCafesSpatialCatalogue(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) fail('manifest must be an object');
  if (manifest.record !== RECORD_URL || manifest.doi !== RECORD_DOI || manifest.license !== RECORD_LICENSE) {
    fail('source record URL, DOI, and license must match the CAFES-QM9 record');
  }
  if (!Array.isArray(manifest.samples) || manifest.samples.length > 100_000) fail('samples must be a bounded array');
  const compact = manifest.schema === VIEW_INDEX_SCHEMA;
  const seen = new Set();
  const samples = manifest.samples.map((entry, index) => {
    const sample = validateEntry(entry, index, compact);
    if (seen.has(sample.sampleId)) fail(`duplicate source sample ID ${sample.sampleId}`);
    seen.add(sample.sampleId);
    return sample;
  });
  const retainedCount = samples.filter(sample => sample.status === 'retained').length;
  const unsupportedCount = samples.length - retainedCount;
  return Object.freeze({ record: RECORD_URL, doi: RECORD_DOI, license: RECORD_LICENSE, compact,
    samples: Object.freeze(samples), counts: Object.freeze({ total: samples.length, retained: retainedCount, unsupported: unsupportedCount }) });
}

function parseQuery(query) {
  if (typeof query !== 'string') throw new TypeError('Search query must be a string.');
  const exact = query.trim();
  const idMatch = /^(?:id:)?(qm9_\d{6})$/u.exec(exact);
  if (idMatch) return Object.freeze({ kind: 'molecule-id', value: idMatch[1] });
  const counts = parseFormulaCounts(exact);
  if (counts !== false) return Object.freeze({ kind: 'formula', value: toHillFormula(counts), input: exact });
  throw new TypeError('Search query must be an exact molecular formula or exact qm9_###### / id:qm9_###### source ID.');
}

/** Search exact source IDs or exact Hill formulas. No name resolution or structural similarity is performed. */
export function searchCafesSpatialCatalogue(manifest, query, { limit = MAX_DISPLAY_RESULTS } = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('Display limit must be a positive integer.');
  const catalogue = validateCafesSpatialCatalogue(manifest);
  const parsed = parseQuery(query);
  const candidateEntries = parsed.kind === 'molecule-id'
    ? catalogue.samples.filter(sample => sample.moleculeId === parsed.value)
    : catalogue.samples.filter(sample => sample.status === 'retained' && sample.formula === parsed.value);
  const retained = candidateEntries.filter(sample => sample.status === 'retained');
  const unsupported = candidateEntries.filter(sample => sample.status === 'unsupported');
  const displayLimit = Math.min(MAX_DISPLAY_RESULTS, limit);
  const shown = candidateEntries.slice(0, displayLimit);
  const results = shown.filter(sample => sample.status === 'retained').map(sample => Object.freeze({
    label: `Source structure ${sample.moleculeId} · ${sample.sampleId} · ${sample.formula}`,
    moleculeId: sample.moleculeId,
    sampleId: sample.sampleId,
    sourceFrame: SAMPLE_ID.exec(sample.sampleId)[2],
    formula: sample.formula,
    artifact: sample.artifact,
    rawJsonBytes: sample.rawJsonBytes,
    rawJsonSHA256: sample.rawJsonSHA256,
    gzipBytes: sample.gzipBytes,
    gzipSHA256: sample.gzipSHA256,
    geometryFrameSHA256: sample.geometryFrameSHA256 || null,
    provenance: Object.freeze({ provider: 'CAFES-QM9', record: catalogue.record, doi: catalogue.doi, license: catalogue.license,
      sourceMoleculeId: sample.moleculeId, sourceSampleId: sample.sampleId }),
  }));
  const unsupportedResults = shown.filter(sample => sample.status === 'unsupported').map(sample => Object.freeze({
    moleculeId: sample.moleculeId, sampleId: sample.sampleId, reasonCode: sample.reasonCode, reason: sample.reason,
  }));
  const totalMatches = retained.length;
  const totalUnsupportedMatches = unsupported.length;
  const status = totalMatches ? 'matches' : totalUnsupportedMatches ? 'unsupported-only' : 'empty';
  const message = totalMatches
    ? `${totalMatches} retained source sample${totalMatches === 1 ? '' : 's'} match ${parsed.kind === 'formula' ? `exact atom-count formula ${parsed.value}` : `exact source ID ${parsed.value}`}.`
    : totalUnsupportedMatches
      ? `No retained structure is available for exact source ID ${parsed.value}; ${totalUnsupportedMatches} matching sample${totalUnsupportedMatches === 1 ? ' is' : 's are'} marked unsupported.`
      : `No retained source sample exactly matches ${parsed.kind === 'formula' ? `formula ${parsed.value}` : `source ID ${parsed.value}`}. Catalogue counts: ${catalogue.counts.retained} retained, ${catalogue.counts.unsupported} unsupported.`;
  return Object.freeze({ query: parsed, status, empty: totalMatches === 0, message,
    catalogueCounts: catalogue.counts,
    matchingCounts: Object.freeze({ retained: totalMatches, unsupported: totalUnsupportedMatches }),
    totalMatches, totalUnsupportedMatches,
    displayedCount: shown.length, displayLimit, truncated: candidateEntries.length > shown.length,
    results: Object.freeze(results), unsupportedMatches: Object.freeze(unsupportedResults),
    matchingUnsupportedSampleIds: Object.freeze(unsupported.map(sample => sample.sampleId)),
    matchingUnsupportedReasonCodes: Object.freeze(unsupported.map(sample => sample.reasonCode)),
    provenance: Object.freeze({ provider: 'CAFES-QM9', record: catalogue.record, doi: catalogue.doi, license: catalogue.license }),
    matchingSemantics: 'Formula queries normalize element order to Hill order and compare exact per-element atom counts. Counts are never reduced; formula matches may contain distinct isomers and do not resolve chemical names.' });
}

export const CAFES_SPATIAL_CATALOGUE_LIMITS = Object.freeze({ maxDisplayResults: MAX_DISPLAY_RESULTS });
