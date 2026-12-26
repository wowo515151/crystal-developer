import { inspectJson } from '../../contracts/src/json.ts';
import { assessPropertyApplicability, knownConditionText, validatePropertyConditions, validatePropertyRecord }
  from '../../core/src/properties.ts';
import { ownedCatalogueContracts } from '../../projects/src/owned-project-contracts.ts';

// The structural screen accepts a specimen and declared test conditions. This
// extra, stricter intake binds the selection to its own manufacturing record.
// It deliberately emits no derived properties and no property-limit decision.
const slots = {
  strength: ['flexural_strength', 'Pa'],
  porosity: ['total_porosity', '1'],
  modulus: ['elastic_modulus', 'Pa'],
  density: ['density', 'kg/m3']
};
const identifiers = ['materialId','compositionId','phaseId','specimenId','lotId','grade','routeId',
  'shape','orientation','texture'];
const v1 = { maxBytes: 512 * 1024, maxDepth: 24, maxNodes: 35000, maxProperties: 64, maxArrayLength: 128 };
const token = id => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(id);
const known = s => knownConditionText(s) && s.trim() === s && s.length <= 160 &&
  !/^(?:n\/?a|not[- ](?:known|reported|measured|specified|available)|assumed|none|tbd|pending|unverified|unknown)(?:$|[: -])/i.test(s);
const shape = (o, keys) => o && typeof o === 'object' && !Array.isArray(o) &&
  Object.keys(o).length === keys.length && keys.every(k => Object.hasOwn(o, k));
const fail = code => { throw Object.assign(new Error('Ceramic lot review unavailable.'), { code }); };
const cancelled = signal => { if (signal?.aborted) fail('CANCELLED'); };
function freeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    for (const v of Object.values(o)) freeze(v);
    Object.freeze(o);
  }
  return o;
}

// These are holds on known declarations. A DOI does not identify a complete lot.
const reserved = [
  ['10.1016/j.jeurceramsoc.2019.01.005', 'ALUMINA_ROOM_TEMPERATURE_ONLY'],
  ['10.6028/jres.109.036', 'MUNRO_FIT_NOT_SPECIMEN_MEASUREMENT'],
  ['10.3390/ma14195565', 'ALN_THERMAL_SAME_STUDY_ONLY'],
  ['10.1111/jace.16751', 'ALUMINA_PRESSURE_SERIES_NOT_POINT_REFERENCE']
];

function reviewMetric(key, selection, observation, excluded) {
  const [propertyId, unit] = slots[key];
  const issues = [];
  function finish(record = null) {
    return { key, propertyId, issues: [...new Set(issues)], state: issues.length ? 'withheld' : 'declared-match',
      observation: record ? { id: record.id, subject: record.subject, propertyId: record.propertyId,
        unit: record.unit, conditions: record.conditions, method: record.method, uncertainty: record.uncertainty.kind,
        binding: observation.binding, relationship: observation.relationship, densityBasis: observation.densityBasis,
        temperatureBasis: observation.temperatureBasis,
        origin: record.provenance.origin, review: record.provenance.review,
        sources: record.provenance.sources.map(s => ({ id: s.id, snapshotHash: s.snapshotHash, doi: s.doi ?? null })) } : null };
  }
  if (observation == null) { issues.push('MISSING_' + propertyId.toUpperCase()); return finish(); }
  if (!shape(observation, ['binding','record','densityBasis','relationship','temperatureBasis']) ||
      !shape(observation.binding, identifiers)) {
    issues.push('INVALID_OBSERVATION_BINDING'); return finish();
  }
  for (const field of identifiers) if (!known(observation.binding[field]) ||
      observation.binding[field] !== selection.identity[field]) issues.push('binding.' + field);
  if (observation.temperatureBasis !== 'measured') issues.push('MEASUREMENT_TEMPERATURE_UNRESOLVED');
  if (observation.relationship !== 'held-out') issues.push('REFERENCE_RELATIONSHIP_NOT_HELD_OUT');
  if (key === 'density' ? observation.densityBasis !== 'measured-bulk-specimen' : observation.densityBasis !== null)
    issues.push('DENSITY_BASIS_UNSUPPORTED');

  let record;
  try { record = validatePropertyRecord(observation.record, ownedCatalogueContracts); }
  catch { issues.push('INVALID_PROPERTY_RECORD'); return finish(); }
  const { provenance, conditions } = record;
  const query = { subject: { kind: 'specimen', id: selection.identity.specimenId }, propertyId, unit,
    conditions: { temperature: selection.conditions.temperature, pressure: selection.conditions.pressure,
      form: selection.conditions.form, measurementMethod: selection.methods[key],
      ...(key === 'strength' || key === 'modulus' || conditions.direction !== undefined || conditions.tensorConvention !== undefined
        ? { direction: selection.conditions.direction, tensorConvention: selection.conditions.tensorConvention } : {}) },
    evidence: { origins: ['experimental'], reviews: ['reviewed_source','independently_tested'], phaseMatch: 'exact' } };
  const check = assessPropertyApplicability(record, query, ownedCatalogueContracts);
  for (const reason of check.reasons) issues.push(reason.field);
  if (record.propertyId !== propertyId) issues.push('NO_PROPERTY_SUBSTITUTION');
  if (record.value.kind !== 'scalar' || record.value.value.status !== 'known') issues.push('KNOWN_SCALAR_REQUIRED');
  else if (key === 'porosity') {
    if (record.unit !== '1' || record.value.value.value !== selection.totalPorosityFraction)
      issues.push('TOTAL_FRACTION_DISAGREES');
  } else if (record.value.value.value <= 0) issues.push('NONPOSITIVE_MEASUREMENT');
  if (record.uncertainty.kind !== 'reported') issues.push('REPORTED_UNCERTAINTY_REQUIRED');
  if (record.method.id !== provenance.methodId || record.method.version !== provenance.methodVersion)
    issues.push('METHOD_PROVENANCE_MISMATCH');
  if (conditions.measurementMethod !== selection.methods[key]) issues.push('TEST_METHOD_MISMATCH');
  if (provenance.extraction === 'derived' || provenance.inputIds.length) issues.push('DERIVED_OR_LINKED_INPUT');
  if (!provenance.sources.length) issues.push('MEASUREMENT_SOURCE_MISSING');
  for (const src of provenance.sources) {
    if (excluded.has(src.snapshotHash)) issues.push('CALIBRATION_SNAPSHOT_REUSED');
    const locator = [src.doi, src.url, src.originalRecord].join(' ').toLowerCase();
    for (const [doi, code] of reserved) if (locator.includes(doi)) issues.push(code);
  }
  return finish(record);
}

function reviewRow(row) {
  const { selection, measurements } = row;
  if (!shape(row, ['selectionId','selection','measurements']) ||
      !shape(selection, ['identity','conditions','methods','totalPorosityFraction','calibrationSHA256']) ||
      !shape(selection.identity, identifiers) || !shape(selection.methods, Object.keys(slots)) ||
      !shape(selection.conditions, ['temperature','pressure','form','direction','tensorConvention']) ||
      !shape(measurements, Object.keys(slots))) fail('VALIDATION_FAILED');
  const { identity, conditions, methods, totalPorosityFraction, calibrationSHA256 } = selection;
  const reasons = [];
  for (const k of identifiers) if (!known(identity[k])) reasons.push('selection.' + k);
  if (!token(identity.specimenId)) reasons.push('selection.specimenId');
  if (!Number.isFinite(totalPorosityFraction) || totalPorosityFraction < 0 || totalPorosityFraction >= 1)
    reasons.push('selection.totalPorosityFraction');
  if (!Array.isArray(calibrationSHA256) || !calibrationSHA256.length ||
      !calibrationSHA256.every(s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)) ||
      new Set(calibrationSHA256).size !== calibrationSHA256.length) reasons.push('CALIBRATION_LEDGER_REQUIRED');
  for (const key of ['form','direction','tensorConvention']) if (!known(conditions[key])) reasons.push('conditions.' + key);
  for (const key of Object.keys(slots)) if (!known(methods[key])) reasons.push('method.' + key);
  validatePropertyConditions(conditions);
  if (conditions.temperature?.unit !== 'K' || !(conditions.temperature.value > 0) ||
      conditions.pressure?.unit !== 'Pa' || !(conditions.pressure.value > 0)) reasons.push('EXACT_SI_OPERATING_POINT_REQUIRED');
  const invalidSelection = reasons.length > 0;
  const observed = invalidSelection ? [] : Object.keys(slots).map(key =>
    reviewMetric(key, selection, measurements[key], new Set(calibrationSHA256)));
  const sources = new Map();
  for (const metric of observed) for (const ref of metric.observation?.sources ?? []) {
    if (sources.has(ref.id) && sources.get(ref.id) !== ref.snapshotHash)
      reasons.push('AMBIGUOUS_SOURCE_SNAPSHOT');
    sources.set(ref.id, ref.snapshotHash);
  }
  const ids = observed.flatMap(o => o.observation ? [o.observation.id] : []);
  if (ids.length !== new Set(ids).size) reasons.push('DUPLICATE_PROPERTY_RECORD');
  for (const metric of observed) if (metric.issues.length) reasons.push(metric.key);
  return { selectionId: row.selectionId, selection, status: reasons.length ? 'withheld' : 'ready-for-human-review',
    reasons: [...new Set(reasons)], metrics: observed };
}

export function reviewCeramicLots(raw, signal) {
  cancelled(signal);
  inspectJson(raw, v1);
  if (!shape(raw, ['schemaVersion','candidates']) || raw.schemaVersion !== 1 ||
      !Array.isArray(raw.candidates) || !raw.candidates.length || raw.candidates.length > 16)
    fail('VALIDATION_FAILED');
  const { candidates } = JSON.parse(JSON.stringify(raw));
  const seen = new Set();
  const rows = candidates.map((row, index) => {
    cancelled(signal);
    if (!token(row?.selectionId) || seen.has(row.selectionId)) fail('VALIDATION_FAILED');
    seen.add(row.selectionId);
    try { return { index, ...reviewRow(row) }; }
    catch (error) {
      if (error?.code === 'RESOURCE_LIMIT') throw error;
      return { index, selectionId: row.selectionId, status: 'withheld', reasons: ['INVALID_CANDIDATE'], metrics: [], selection: null };
    }
  });
  cancelled(signal);
  const output = { schemaVersion: 1, rows, ready: rows.filter(row => row.status === 'ready-for-human-review').length,
    qualification: false, admittedModels: 0, strengthInferred: false, equilibriumDensityInferred: false,
    scope: 'Caller declarations only. No rights, authenticated source, model accuracy, engineering limit or specimen qualification is established.' };
  inspectJson(output, { ...v1, maxBytes: 256 * 1024 });
  return freeze(output);
}
