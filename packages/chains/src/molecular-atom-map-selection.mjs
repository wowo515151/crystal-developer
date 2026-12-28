import { canonical, freeze } from '../../imports/src/json.ts';
import { sha256Text } from './sha256.ts';
import { inspectJson } from '../../contracts/src/json.ts';

// Array iteration skips missing entries. Check the complete wire object before
// any access, including vector components and individual proposed atom maps.
function inspectEvidence(value) {
  try {
    inspectJson(value, { maxDepth: 8, maxArrayLength: 4096, maxProperties: 12,
      maxNodes: 52000, maxBytes: 1048576 });
  } catch {
    fail('VALIDATION_FAILED');
  }
}

const sha256 = /^[a-f0-9]{64}$/;
const stereoValues = new Set(['none', 'unspecified', 'R', 'S', 'r', 's', 'E', 'Z']);
const bondStereoValues = new Set(['none', 'up', 'down', 'either', 'unknown']);
const missingFieldValues = new Set(['atomLabels', 'bondGraph', 'formalCharge', 'isotope', 'stereo', 'coordinateProvenance']);

function fail(code) { throw Object.assign(new Error(code), { code }); }
function record(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function exact(value, keys) {
  if (!record(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value,key))) fail('VALIDATION_FAILED');
}
function text(value, max = 160) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) fail('VALIDATION_FAILED');
}
function digest(value) { if (typeof value !== 'string' || !sha256.test(value)) fail('VALIDATION_FAILED'); }

function endpoint(value) {
  exact(value, ['source', 'recordId', 'recordSHA256', 'atomNumbers', 'atomLabels', 'bonds', 'coordinates', 'missingFields']);
  text(value.source); text(value.recordId); digest(value.recordSHA256);
  if (value.atomNumbers !== null && (!Array.isArray(value.atomNumbers) || value.atomNumbers.length < 1 || value.atomNumbers.length > 128 ||
      value.atomNumbers.some(number => !Number.isSafeInteger(number) || number < 1 || number > 118))) fail('VALIDATION_FAILED');
  if (value.atomLabels !== null) {
    if (!Array.isArray(value.atomLabels) || value.atomLabels.length < 1 || value.atomLabels.length > 128) fail('VALIDATION_FAILED');
    for (const atom of value.atomLabels) {
      exact(atom, ['atomicNumber', 'isotopeMassNumber', 'formalCharge', 'stereo']);
      if (!Number.isSafeInteger(atom.atomicNumber) || atom.atomicNumber < 1 || atom.atomicNumber > 118 ||
          !(atom.isotopeMassNumber === null || Number.isSafeInteger(atom.isotopeMassNumber) && atom.isotopeMassNumber >= 1 && atom.isotopeMassNumber <= 400) ||
          !Number.isSafeInteger(atom.formalCharge) || Math.abs(atom.formalCharge) > 16 || !stereoValues.has(atom.stereo)) fail('VALIDATION_FAILED');
    }
  }
  if (value.bonds !== null) {
    if (!Array.isArray(value.bonds) || value.bonds.length > 4096) fail('VALIDATION_FAILED');
    const edgeKeys = new Set(), atomCount = value.atomLabels?.length ?? value.atomNumbers?.length ?? 0;
    for (const bond of value.bonds) {
      exact(bond, ['a', 'b', 'order', 'stereo']);
      if (!Number.isSafeInteger(bond.a) || !Number.isSafeInteger(bond.b) || bond.a < 0 || bond.b <= bond.a ||
          bond.b >= atomCount || ![1, 2, 3, 4].includes(bond.order) || !bondStereoValues.has(bond.stereo) || edgeKeys.has(`${bond.a}:${bond.b}`)) fail('VALIDATION_FAILED');
      edgeKeys.add(`${bond.a}:${bond.b}`);
    }
  }
  if (value.coordinates !== null) {
    exact(value.coordinates, ['kind', 'recordSHA256', 'unit', 'atomOrder', 'values']);
    if (value.coordinates.kind !== 'source-record' || value.coordinates.recordSHA256 !== value.recordSHA256 ||
        value.coordinates.unit !== 'angstrom' || value.coordinates.atomOrder !== 'record-order' ||
        !Array.isArray(value.coordinates.values) || value.coordinates.values.length < 1 || value.coordinates.values.length > 128 ||
        value.coordinates.values.some(point => !Array.isArray(point) || point.length !== 3 ||
          point.some(component => typeof component !== 'number' || !Number.isFinite(component) || Math.abs(component) > 1_000_000))) fail('VALIDATION_FAILED');
    const atomCount = value.atomLabels?.length ?? value.atomNumbers?.length;
    if (atomCount !== undefined && atomCount !== null && value.coordinates.values.length !== atomCount) fail('VALIDATION_FAILED');
  }
  if (!Array.isArray(value.missingFields) || value.missingFields.some(field => !missingFieldValues.has(field)) ||
      new Set(value.missingFields).size !== value.missingFields.length) fail('VALIDATION_FAILED');
  if (value.atomNumbers === null && !value.missingFields.includes('atomLabels') ||
      value.atomLabels === null && !value.missingFields.includes('atomLabels') ||
      value.bonds === null && !value.missingFields.includes('bondGraph')) fail('VALIDATION_FAILED');
  if (value.coordinates === null && !value.missingFields.includes('coordinateProvenance') ||
      value.coordinates !== null && value.missingFields.includes('coordinateProvenance')) fail('VALIDATION_FAILED');
  if (value.atomLabels !== null && value.atomNumbers !== null &&
      (value.atomLabels.length !== value.atomNumbers.length || value.atomLabels.some((atom, index) => atom.atomicNumber !== value.atomNumbers[index]))) fail('VALIDATION_FAILED');
  return value;
}

function canonicalBonds(bonds) {
  return bonds.map(({ a, b, order, stereo }) => `${a}:${b}:${order}:${stereo}`).sort();
}

/** Bind the proposed source coordinates and atom order to an independent extraction from the exact retained record bytes. */
export function assertMolecularSourceCoordinateExtraction(endpointValue, extractedValue) {
  inspectEvidence(endpointValue);
  inspectEvidence(extractedValue);
  const endpointData = endpoint(endpointValue);
  exact(extractedValue, ['recordSHA256', 'atomNumbers', 'coordinates']);
  digest(extractedValue.recordSHA256);
  if (extractedValue.recordSHA256 !== endpointData.recordSHA256 || !Array.isArray(extractedValue.atomNumbers) ||
      !Array.isArray(extractedValue.coordinates) || extractedValue.atomNumbers.length !== endpointData.atomNumbers?.length ||
      extractedValue.coordinates.length !== endpointData.coordinates?.values.length ||
      extractedValue.atomNumbers.some((number, index) => number !== endpointData.atomNumbers[index]) ||
      extractedValue.coordinates.some((point, index) => !Array.isArray(point) || point.length !== 3 ||
        point.some((component, axis) => component !== endpointData.coordinates.values[index][axis]))) fail('SOURCE_COORDINATE_BYTES_MISMATCH');
  return freeze({ state: 'source-coordinates-bound', recordSHA256: extractedValue.recordSHA256,
    atomCount: extractedValue.atomNumbers.length, unit: 'angstrom', atomOrder: 'record-order' });
}

function inspectOneMapping(reference, candidate, mapping) {
  const reasons = new Set();
  const count = reference.atomLabels.length;
  if (!Array.isArray(mapping) || mapping.length !== count || candidate.atomLabels.length !== count ||
      mapping.some(index => !Number.isSafeInteger(index) || index < 0 || index >= count) || new Set(mapping).size !== count) {
    reasons.add('MAPPING_NOT_BIJECTIVE');
    return reasons;
  }
  for (let sourceIndex = 0; sourceIndex < count; sourceIndex++) {
    const source = reference.atomLabels[sourceIndex], target = candidate.atomLabels[mapping[sourceIndex]];
    if (source.atomicNumber !== target.atomicNumber) reasons.add('ELEMENT_CONFLICT');
    if (source.isotopeMassNumber !== target.isotopeMassNumber) reasons.add('ISOTOPE_CONFLICT');
    if (source.formalCharge !== target.formalCharge) reasons.add('CHARGE_CONFLICT');
    if (source.stereo !== target.stereo) reasons.add('STEREO_CONFLICT');
  }
  const mappedBonds = reference.bonds.map(({ a, b, order, stereo }) => {
    const first = mapping[a], second = mapping[b];
    // Sorting an edge must not silently transfer its wedge to the other atom.
    if (first > second && (stereo === 'up' || stereo === 'down')) reasons.add('STEREO_ANCHOR_CONFLICT');
    return first < second ? { a: first, b: second, order, stereo } : { a: second, b: first, order, stereo };
  });
  if (canonicalBonds(mappedBonds).join('|') !== canonicalBonds(candidate.bonds).join('|')) reasons.add('BOND_GRAPH_CONFLICT');
  return reasons;
}

/** Verify supplied mapping proposals only. This module never searches for maps or chooses a molecule. */
export function checkMolecularAtomMapSelection(raw) {
  inspectEvidence(raw);
  exact(raw, ['schema', 'reference', 'candidate', 'mappingCandidates', 'mappingEnumeration']);
  if (raw.schema !== 'molecular-atom-map-selection@2') fail('VALIDATION_FAILED');
  const reference = endpoint(raw.reference), candidate = endpoint(raw.candidate);
  exact(raw.mappingEnumeration, ['state', 'evidenceSHA256']);
  if (!['not-run', 'incomplete', 'complete'].includes(raw.mappingEnumeration.state) ||
      !(raw.mappingEnumeration.evidenceSHA256 === null || typeof raw.mappingEnumeration.evidenceSHA256 === 'string' && sha256.test(raw.mappingEnumeration.evidenceSHA256)) ||
      raw.mappingEnumeration.state === 'complete' && !raw.mappingEnumeration.evidenceSHA256 ||
      raw.mappingEnumeration.state !== 'complete' && raw.mappingEnumeration.evidenceSHA256 !== null) fail('VALIDATION_FAILED');
  if (!Array.isArray(raw.mappingCandidates) || raw.mappingCandidates.length > 32) fail('VALIDATION_FAILED');
  for (const map of raw.mappingCandidates) if (!Array.isArray(map) || map.length > 128) fail('VALIDATION_FAILED');
  const missing = [];
  for (const [side, value] of [['reference', reference], ['candidate', candidate]]) {
    const graphFields = value.missingFields.filter(field => field !== 'coordinateProvenance');
    if (value.atomNumbers === null || value.atomLabels === null || value.bonds === null || graphFields.length)
      missing.push({ side, fields: [...new Set([...value.missingFields,
        ...(value.atomNumbers === null || value.atomLabels === null ? ['atomLabels'] : []), ...(value.bonds === null ? ['bondGraph'] : [])])].sort() });
  }
  if (missing.length) return freeze({ state: 'withheld', reason: 'SOURCE_GRAPH_INCOMPLETE', missing, automaticSelection: false });
  const missingCoordinates = [['reference', reference], ['candidate', candidate]]
    .filter(([, value]) => value.coordinates === null)
    .map(([side]) => side);
  if (missingCoordinates.length) return freeze({ state: 'withheld', reason: 'COORDINATE_PROVENANCE_INCOMPLETE', missingCoordinates, automaticSelection: false });
  if (reference.atomLabels.length !== candidate.atomLabels.length) return freeze({ state: 'withheld', reason: 'ATOM_COUNT_CONFLICT', automaticSelection: false });
  if ([reference,candidate].some(side => side.atomLabels.some(atom => atom.stereo === 'unspecified') ||
      side.bonds.some(bond => bond.stereo === 'unknown' || bond.stereo === 'either')))
    return freeze({ state: 'withheld', reason: 'SOURCE_STEREO_INCOMPLETE', automaticSelection: false });
  if (raw.mappingEnumeration.state !== 'complete') return freeze({ state: 'withheld', reason: 'MAPPING_ENUMERATION_INCOMPLETE', automaticSelection: false });
  if (raw.mappingCandidates.length === 0) return freeze({ state: 'withheld', reason: 'NO_MAPPING_CANDIDATE', automaticSelection: false });
  const reasons = new Set();
  for (const mapping of raw.mappingCandidates) for (const reason of inspectOneMapping(reference, candidate, mapping)) reasons.add(reason);
  if (reasons.size) return freeze({ state: 'withheld', reason: 'MAPPING_PROPOSAL_CONFLICT', conflictCodes: [...reasons].sort(), automaticSelection: false });
  if (raw.mappingCandidates.length !== 1) return freeze({ state: 'withheld', reason: 'AMBIGUOUS_MAPPING', candidateCount: raw.mappingCandidates.length, automaticSelection: false });
  return freeze({ state: 'reviewable-map-proposal', mapping: [...raw.mappingCandidates[0]],
    mappingEnumerationSHA256: raw.mappingEnumeration.evidenceSHA256, automaticSelection: false, scientificAdmission: false });
}

/** Retain only the review context. A custodian must hold reviewSHA256
 * separately if the proposal will be checked after a save or transfer. */
export async function bindMolecularAtomMapReview(request) {
  const result = checkMolecularAtomMapSelection(request);
  if (result.state !== 'reviewable-map-proposal') return result;

  // Both strings and the mapping are captured before the first digest yields.
  // Preserve record order even for repeated elements at different positions.
  const referenceText = canonical(request.reference);
  const candidateText = canonical(request.candidate);
  const identify = ({source,recordId,recordSHA256}) => ({source,recordId,recordSHA256});
  const reference = identify(request.reference), candidate = identify(request.candidate);
  const review = { schema: 'molecular-atom-map-review@1',
    reference: { ...reference, endpointSHA256: await sha256Text(referenceText) },
    candidate: { ...candidate, endpointSHA256: await sha256Text(candidateText) },
    indexBase: 0, order: 'reference-index-to-candidate-index',
    mapping: result.mapping, mappingEnumerationSHA256: result.mappingEnumerationSHA256 };
  const reviewSHA256 = await sha256Text(canonical(review));
  return freeze({ ...result, review, reviewSHA256 });
}

/** Rebuild the proposal from the current sources. An archived review cannot
 * authorize selection or replace the caller's prior, separately retained pin. */
export async function verifyMolecularAtomMapReview(request, expectedSHA256) {
  digest(expectedSHA256);
  const result = await bindMolecularAtomMapReview(request);
  if (result.state !== 'reviewable-map-proposal' || result.reviewSHA256 !== expectedSHA256)
    fail('STALE_ATOM_MAP_REVIEW');
  return result;
}
