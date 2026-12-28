import test from 'node:test';
import assert from 'node:assert/strict';
import { bindMolecularAtomMapReview, verifyMolecularAtomMapReview, assertMolecularSourceCoordinateExtraction, checkMolecularAtomMapSelection } from '../packages/chains/src/molecular-atom-map-selection.mjs';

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

test('coordinate binding requires every ordered atom and all three own coordinate components', () => {
  const source=endpoint('PubChem','CID-dense',[atom(6),atom(8)],[]);
  const extraction=()=>({recordSHA256:source.recordSHA256,atomNumbers:[6,8],coordinates:[[0,1,2],[1,2,3]]});
  for(const mutate of [
    item=>delete item.atomNumbers[1],
    item=>delete item.coordinates[0],
    item=>delete item.coordinates[0][2],
    item=>item.coordinates[1].extra='unbound'
  ]){
    const incomplete=extraction();
    mutate(incomplete);
    assert.throws(()=>assertMolecularSourceCoordinateExtraction(source,incomplete),{code:'VALIDATION_FAILED'});
  }
  let calls=0;
  const accessor=extraction();
  Object.defineProperty(accessor.coordinates[1],0,{get(){calls++;return 1;}});
  assert.throws(()=>assertMolecularSourceCoordinateExtraction(source,accessor),{code:'VALIDATION_FAILED'});
  assert.equal(calls,0);
});

test('sparse evidence cannot become a reviewable proposal or invoke a getter',()=>{
  const left=endpoint('PubChem','CID-order',[atom(6),atom(8)],[]);
  const right=endpoint('CAFES','record-order',[atom(6),atom(8)],[]);
  for(const remove of [
    data=>delete data.reference.atomNumbers[0],
    data=>delete data.candidate.coordinates.values[0],
    data=>delete data.candidate.coordinates.values[0][1],
    data=>delete data.mappingCandidates[0][0],
    data=>delete data.mappingCandidates[0]
  ]){
    const data=structuredClone(request(left,right,[[0,1]]));
    remove(data);
    assert.throws(()=>checkMolecularAtomMapSelection(data),{code:'VALIDATION_FAILED'});
  }
  let called=false;
  Object.defineProperty(left.atomLabels[0],'formalCharge',{get(){called=true;return 0;}});
  assert.throws(()=>checkMolecularAtomMapSelection(request(left,right,[[0,1]])),{code:'VALIDATION_FAILED'});
  assert.equal(called,false);
});

test('uncertain stereochemistry and reversed directional bond anchors withhold review',()=>{
  function inspect(stereo,bondStereo,reverse=false){
    const labels=[atom(6,{stereo}),atom(8)];
    const bonds=[{a:0,b:1,order:1,stereo:bondStereo}];
    const left=endpoint('PubChem','CID-anchor',labels,bonds);
    const right=endpoint('CAFES','sample-anchor',reverse?[...labels].reverse():labels,bonds);
    return checkMolecularAtomMapSelection(request(left,right,[reverse?[1,0]:[0,1]]));
  }
  for(const [label,code] of [['unspecified','none'],['none','unknown'],['none','either']]){
    const result=inspect(label,code);
    assert.equal(result.state,'withheld');
    assert.equal(result.reason,'SOURCE_STEREO_INCOMPLETE');
  }
  for(const direction of ['up','down']){
    assert.equal(inspect('R',direction).state,'reviewable-map-proposal');
    assert.deepEqual(inspect('R',direction,true).conflictCodes,['STEREO_ANCHOR_CONFLICT']);
  }
  assert.equal(inspect('R','none',true).state,'reviewable-map-proposal');
});

test('review pin covers the direction, enumeration, coordinate order, atom labels and exact records',async()=>{
  const left=endpoint('PubChem','CID-review',[atom(6),atom(8)],[]);
  const right=endpoint('CAFES','record-review',[atom(8),atom(6)],[]);
  const original=request(left,right,[[1,0]]);
  const result=await bindMolecularAtomMapReview(original);
  const pin=result.reviewSHA256;
  assert.match(pin,/^[a-f0-9]{64}$/);
  assert.equal(result.review.reference.recordId,left.recordId);
  assert.equal(result.review.candidate.recordSHA256,right.recordSHA256);
  assert.deepEqual(result.review.mapping,[1,0]);
  assert.equal(result.review.indexBase,0);
  assert.equal(result.automaticSelection,false);
  assert.equal(result.scientificAdmission,false);
  assert.equal(JSON.stringify(result).includes('coordinates'),false);
  assert.ok(Object.isFrozen(result.review.mapping));
  assert.throws(()=>result.mapping.reverse(),TypeError);
  const reopened=await verifyMolecularAtomMapReview(JSON.parse(JSON.stringify(original)),pin);
  assert.deepEqual(reopened,result);
  for(const edit of [
    row=>row.candidate.recordId='different-control',
    row=>row.reference.source='alternate-source',
    row=>row.reference.coordinates.values.reverse(),
    row=>row.candidate.coordinates.values[0][1]+=0.001,
    row=>row.mappingEnumeration.evidenceSHA256=sha('d'),
    row=>{row.candidate.atomLabels[0].formalCharge=1;row.reference.atomLabels[1].formalCharge=1;},
    row=>{row.reference.recordSHA256=sha('e');row.reference.coordinates.recordSHA256=sha('e');},
    row=>{[row.reference,row.candidate]=[row.candidate,row.reference];},
    row=>row.mappingCandidates.push([1,0])
  ]){
    const replay=structuredClone(original);
    edit(replay);
    await assert.rejects(verifyMolecularAtomMapReview(replay,pin),{code:'STALE_ATOM_MAP_REVIEW'});
  }
  await assert.rejects(verifyMolecularAtomMapReview(original,null),{code:'VALIDATION_FAILED'});
});

test('captured mapping and endpoint bytes cannot change during asynchronous hashing',async()=>{
  const left=endpoint('PubChem','CID-stable',[atom(8),atom(1)],[]);
  const right=endpoint('CAFES','record-stable',[atom(8),atom(1)],[]);
  const input=request(left,right,[[0,1]]);
  const clone=structuredClone(input);
  const pending=bindMolecularAtomMapReview(input);
  input.mappingCandidates[0].reverse();
  right.coordinates.values[0][0]=77;
  left.recordId='replacement';
  input.mappingEnumeration.evidenceSHA256=sha('f');
  const result=await pending;
  assert.deepEqual(result,await bindMolecularAtomMapReview(clone));
  assert.deepEqual(result.mapping,[0,1]);
  assert.equal(result.review.reference.recordId,'CID-stable');
  assert.equal(result.review.candidate.recordId,'record-stable');
});

test('two bijections on identical labels produce distinct pins and ambiguity produces none',async()=>{
  const left=endpoint('PubChem','CID-similar',[atom(6),atom(6)],[]);
  const right=endpoint('CAFES','record-similar',[atom(6),atom(6)],[]);
  const forward=await bindMolecularAtomMapReview(request(left,right,[[0,1]]));
  const reverse=await bindMolecularAtomMapReview(request(left,right,[[1,0]]));
  assert.notEqual(forward.reviewSHA256,reverse.reviewSHA256);
  const ambiguous=await bindMolecularAtomMapReview(request(left,right,[[0,1],[1,0]]));
  assert.equal(ambiguous.state,'withheld');
  assert.equal(ambiguous.reason,'AMBIGUOUS_MAPPING');
  assert.equal(Object.hasOwn(ambiguous,'reviewSHA256'),false);
});
