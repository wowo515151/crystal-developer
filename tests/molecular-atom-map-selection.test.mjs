import test from 'node:test';
import assert from 'node:assert/strict';
import { assertMolecularSourceCoordinateExtraction, checkMolecularAtomMapSelection } from '../packages/chains/src/molecular-atom-map-selection.mjs';

const sha = character => character.repeat(64);
const atom = (atomicNumber, overrides = {}) => ({ atomicNumber, isotopeMassNumber: null, formalCharge: 0, stereo: 'none', ...overrides });
const endpoint = (source, recordId, atomLabels, bonds) => ({
  source, recordId, recordSHA256: sha(source === 'PubChem' ? 'a' : 'b'),
  atomNumbers: atomLabels.map(row => row.atomicNumber), atomLabels, bonds,
  coordinates: { kind: 'source-record', recordSHA256: sha(source === 'PubChem' ? 'a' : 'b'),
    unit: 'angstrom', atomOrder: 'record-order', values: atomLabels.map((_, index) => [index, index + 1, index + 2]) }, missingFields: []
});
const request = (reference, candidate, mappingCandidates, mappingEnumeration = { state: 'complete', evidenceSHA256: sha('c') }) => ({
  schema: 'molecular-atom-map-selection@2', reference, candidate, mappingCandidates, mappingEnumeration
});

test('validates an explicit atom-order permutation and exact labeled bond graph', () => {
  const reference = endpoint('PubChem', 'CID-1', [atom(6), atom(7), atom(8)], [
    { a: 0, b: 1, order: 1, stereo: 'none' }, { a: 1, b: 2, order: 2, stereo: 'none' }
  ]);
  const candidate = endpoint('CAFES', 'sample-1', [atom(8), atom(7), atom(6)], [
    { a: 0, b: 1, order: 2, stereo: 'none' }, { a: 1, b: 2, order: 1, stereo: 'none' }
  ]);
  const result = checkMolecularAtomMapSelection(request(reference, candidate, [[2, 1, 0]]));
  assert.equal(result.state, 'reviewable-map-proposal');
  assert.deepEqual(result.mapping, [2, 1, 0]);
  assert.equal(result.automaticSelection, false);
  assert.equal(result.scientificAdmission, false);
});

test('withholds equivalent symmetric atom maps instead of choosing by order', () => {
  const water = endpoint('PubChem', 'CID-water', [atom(8), atom(1), atom(1)], [
    { a: 0, b: 1, order: 1, stereo: 'none' }, { a: 0, b: 2, order: 1, stereo: 'none' }
  ]);
  const same = endpoint('CAFES', 'water', [atom(8), atom(1), atom(1)], [
    { a: 0, b: 1, order: 1, stereo: 'none' }, { a: 0, b: 2, order: 1, stereo: 'none' }
  ]);
  const result = checkMolecularAtomMapSelection(request(water, same, [[0, 1, 2], [0, 2, 1]]));
  assert.equal(result.state, 'withheld');
  assert.equal(result.reason, 'AMBIGUOUS_MAPPING');
  assert.equal(result.candidateCount, 2);
});

test('withholds charge, isotope and stereochemistry conflicts separately', () => {
  const reference = endpoint('PubChem', 'CID-stereo', [atom(6, { stereo: 'R' }), atom(8)], [
    { a: 0, b: 1, order: 1, stereo: 'none' }
  ]);
  const candidate = endpoint('CAFES', 'sample-stereo', [atom(6, { isotopeMassNumber: 13, formalCharge: 1, stereo: 'S' }), atom(8)], [
    { a: 0, b: 1, order: 1, stereo: 'none' }
  ]);
  const result = checkMolecularAtomMapSelection(request(reference, candidate, [[0, 1]]));
  assert.equal(result.state, 'withheld');
  assert.equal(result.reason, 'MAPPING_PROPOSAL_CONFLICT');
  assert.deepEqual(result.conflictCodes, ['CHARGE_CONFLICT', 'ISOTOPE_CONFLICT', 'STEREO_CONFLICT']);
});

test('withholds unmatched, non-bijective and incomplete source cases', () => {
  const reference = endpoint('PubChem', 'CID-chain', [atom(6), atom(8)], [
    { a: 0, b: 1, order: 1, stereo: 'none' }
  ]);
  const wrongElements = endpoint('CAFES', 'sample-other', [atom(6), atom(7)], [
    { a: 0, b: 1, order: 1, stereo: 'none' }
  ]);
  assert.deepEqual(checkMolecularAtomMapSelection(request(reference, wrongElements, [[0, 1]])).conflictCodes, ['ELEMENT_CONFLICT']);
  assert.deepEqual(checkMolecularAtomMapSelection(request(reference, endpoint('CAFES', 'sample-duplicate', [atom(6), atom(8)], [
    { a: 0, b: 1, order: 1, stereo: 'none' }
  ]), [[0, 0]])).conflictCodes, ['MAPPING_NOT_BIJECTIVE']);
  const incomplete = { source: 'CAFES', recordId: 'sample-incomplete', recordSHA256: sha('d'), atomNumbers: [6, 8],
    atomLabels: null, bonds: null, coordinates: null,
    missingFields: ['atomLabels', 'bondGraph', 'formalCharge', 'isotope', 'stereo', 'coordinateProvenance'] };
  const blocked = checkMolecularAtomMapSelection(request(reference, incomplete, [], { state: 'not-run', evidenceSHA256: null }));
  assert.equal(blocked.reason, 'SOURCE_GRAPH_INCOMPLETE');
  assert.deepEqual(blocked.missing[0].fields, ['atomLabels', 'bondGraph', 'coordinateProvenance', 'formalCharge', 'isotope', 'stereo']);
});

test('requires source-bound coordinate provenance and never accepts generated coordinates as source evidence', () => {
  const reference = endpoint('PubChem', 'CID-coordinates', [atom(6), atom(8)], [
    { a: 0, b: 1, order: 1, stereo: 'none' }
  ]);
  const candidate = endpoint('CAFES', 'sample-coordinates', [atom(6), atom(8)], [
    { a: 0, b: 1, order: 1, stereo: 'none' }
  ]);
  const noCoordinates = { ...candidate, coordinates: null, missingFields: ['coordinateProvenance'] };
  assert.equal(checkMolecularAtomMapSelection(request(reference, noCoordinates, [[0, 1]])).reason,
    'COORDINATE_PROVENANCE_INCOMPLETE');
  assert.throws(() => checkMolecularAtomMapSelection(request(reference, { ...candidate,
    coordinates: { ...candidate.coordinates, kind: 'generated-conformer' } }, [[0, 1]])),
  error => error.code === 'VALIDATION_FAILED');
  assert.throws(() => checkMolecularAtomMapSelection(request(reference, { ...candidate,
    coordinates: { ...candidate.coordinates, recordSHA256: sha('e') } }, [[0, 1]])),
  error => error.code === 'VALIDATION_FAILED');
});

test('rejects endpoint coordinate or atom-order tampering against independent exact-record extraction', () => {
  const source = endpoint('CAFES', 'sample-bound', [atom(8), atom(1), atom(1)], [
    { a: 0, b: 1, order: 1, stereo: 'none' }, { a: 0, b: 2, order: 1, stereo: 'none' }
  ]);
  const extracted = { recordSHA256: source.recordSHA256, atomNumbers: [8, 1, 1],
    coordinates: [[0.1, 0.2, 0.3], [0.4, 0.5, 0.6], [0.7, 0.8, 0.9]] };
  const exactSource = { ...source, coordinates: { ...source.coordinates, values: extracted.coordinates } };
  assert.equal(assertMolecularSourceCoordinateExtraction(exactSource, extracted).state, 'source-coordinates-bound');
  assert.throws(() => assertMolecularSourceCoordinateExtraction({ ...exactSource,
    coordinates: { ...exactSource.coordinates, values: [[9, 9, 9], ...extracted.coordinates.slice(1)] } }, extracted),
  error => error.code === 'SOURCE_COORDINATE_BYTES_MISMATCH');
  assert.throws(() => assertMolecularSourceCoordinateExtraction(exactSource, { ...extracted, atomNumbers: [1, 8, 1] }),
  error => error.code === 'SOURCE_COORDINATE_BYTES_MISMATCH');
});
