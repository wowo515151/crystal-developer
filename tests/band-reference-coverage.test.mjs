import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeBandReferenceCoverage, selectFrozenBandReferencePoints } from '../scripts/band-reference-coverage.mjs';

const holdout = () => ({
  referenceBasis:{functional:'optB88-vdW'},
  sampling:{fractionalPoints:[{fractionalReciprocal:[0,0,0]},
    {fractionalReciprocal:[0.125,0,0]}]},
  cases:[{id:'JVASP-A',retainedStructureId:'retained:A'},
    {id:'JVASP-B',retainedStructureId:'retained:B'}]
});
const observation = (materialId, changes = {}) => ({
  materialId, structureId:`retained:${materialId.at(-1)}`, functional:'optB88-vdW',
  rightsStatus:'verified', transformStatus:'verified',
  pointEnergies:[{fractionalReciprocal:[0,0,0],bandEnergiesEV:[-1,0.4]}],
  scalarGapEV:null,
  edgeEvidence:{
    valenceMaximum:{fractionalReciprocal:[0,0,0],bandIndex:1,spin:'none',energyEV:0},
    conductionMinimum:{fractionalReciprocal:[0.125,0,0],bandIndex:2,spin:'none',energyEV:0.4}
  },
  ...changes
});

test('reports exact declared coverage without scoring or interpolation', () => {
  const report = analyzeBandReferenceCoverage(holdout(), [observation('JVASP-A')]);
  assert.equal(report.schema, 'band-reference-coverage@1');
  assert.equal(report.rows.length, 4);
  assert.deepEqual(report.rows.slice(0, 2).map(row => row.pointCoverage),
    ['declared-point-coverage','no-point-evidence']);
  assert.equal(report.rows[0].status, 'metadata-ready-for-separate-review');
  assert.equal(report.rows[1].status, 'withheld');
  assert.equal(report.rows.every(row => row.scoreComputed === false), true);
  assert.equal(report.scoreComputed, false);
});

test('distinguishes missing and wrong method, unmatched ID, absent rights and unverified transform', () => {
  const report = analyzeBandReferenceCoverage(holdout(), [
    observation('JVASP-A', {functional:null,rightsStatus:'unknown',transformStatus:'missing',edgeEvidence:null,
      scalarGapEV:0.7}),
    observation('JVASP-B', {structureId:'wrong-structure',functional:'PBE',rightsStatus:'missing',
      transformStatus:'missing',pointEnergies:[],scalarGapEV:0.2}),
    observation('mp-149', {structureId:null,functional:'PBE',rightsStatus:'unknown',transformStatus:'missing',
      pointEnergies:[],scalarGapEV:null,edgeEvidence:null})
  ]);
  const a = report.rows[0];
  assert.equal(a.methodStatus, 'missing-method');
  assert.equal(a.rightsStatus, 'no-rights');
  assert.equal(a.transformStatus, 'no-transform');
  assert.equal(a.pointCoverage, 'unmapped-point-evidence');
  assert.equal(a.edgeEvidence, 'unavailable-edge-evidence');
  const b = report.rows[2];
  assert.equal(b.idStatus, 'unmatched-id');
  assert.equal(b.methodStatus, 'wrong-method');
  assert.equal(b.pointCoverage, 'scalar-only');
  const mp = report.rows.at(-1);
  assert.equal(mp.materialId, 'mp-149');
  assert.equal(mp.idStatus, 'unmatched-id');
  assert.equal(mp.methodStatus, 'wrong-method');
});

test('rejects repeated requested points, duplicate observations and duplicate point records', () => {
  const repeated = holdout();
  repeated.sampling.fractionalPoints.push({fractionalReciprocal:[0,0,0]});
  assert.throws(() => analyzeBandReferenceCoverage(repeated, []), {code:'VALIDATION_FAILED'});
  assert.throws(() => analyzeBandReferenceCoverage(holdout(), [observation('JVASP-A'),observation('JVASP-A')]),
    {code:'VALIDATION_FAILED'});
  assert.throws(() => analyzeBandReferenceCoverage(holdout(), [observation('JVASP-A', {
    pointEnergies:[{fractionalReciprocal:[0,0,0],bandEnergiesEV:[1]},
      {fractionalReciprocal:[0,0,0],bandEnergiesEV:[2]}]
  })]), {code:'VALIDATION_FAILED'});
});

test('rejects empty or aliased holdouts, sparse vectors and energy lists, and malformed edge metadata', () => {
  const empty = holdout();
  empty.cases = [];
  assert.throws(() => analyzeBandReferenceCoverage(empty, []), {code:'VALIDATION_FAILED'});

  const aliased = holdout();
  aliased.cases[1].retainedStructureId = aliased.cases[0].retainedStructureId;
  assert.throws(() => analyzeBandReferenceCoverage(aliased, []), {code:'VALIDATION_FAILED'});

  const sparsePoint = [];
  sparsePoint.length = 3;
  sparsePoint[0] = 0;
  sparsePoint[2] = 0;
  assert.throws(() => analyzeBandReferenceCoverage(holdout(), [observation('JVASP-A', {
    pointEnergies:[{fractionalReciprocal:sparsePoint,bandEnergiesEV:[1]}]
  })]), {code:'VALIDATION_FAILED'});

  const sparseBands = [];
  sparseBands.length = 2;
  sparseBands[0] = 1;
  assert.throws(() => analyzeBandReferenceCoverage(holdout(), [observation('JVASP-A', {
    pointEnergies:[{fractionalReciprocal:[0,0,0],bandEnergiesEV:sparseBands}]
  })]), {code:'VALIDATION_FAILED'});

  assert.throws(() => analyzeBandReferenceCoverage(holdout(), [observation('JVASP-A', {
    edgeEvidence:false
  })]), {code:'VALIDATION_FAILED'});
});

test('selects only exact frozen retained geometry points and explicitly withholds energy scoring', () => {
  const frozen={referenceBasis:{functional:'optB88-vdW'},sampling:{fractionalPoints:[
    {fractionalReciprocal:[0,0,0]},{fractionalReciprocal:[0.125,0,0]}]},
    cases:[{id:'JVASP-1002',retainedStructureId:'retained:Si',referenceSHA256:'a'.repeat(64)},
      {id:'JVASP-48',retainedStructureId:'retained:C',referenceSHA256:'b'.repeat(64)}]};
  const selected=selectFrozenBandReferencePoints(frozen,{materialId:'JVASP-1002',structureId:'retained:Si',referenceSHA256:'a'.repeat(64)});
  assert.deepEqual(selected.requests.map(row=>row.key),['JVASP-1002/8/0,0,0','JVASP-1002/8/1,0,0']);
  assert.equal(selected.independentObservedEnergyCount,0);
  assert.equal(selected.scoreComputed,false);
  assert.throws(()=>selectFrozenBandReferencePoints(frozen,{materialId:'JVASP-1002',structureId:'retained:Si',referenceSHA256:'b'.repeat(64)}),
    {code:'VALIDATION_FAILED'});
  assert.throws(()=>selectFrozenBandReferencePoints(frozen,{materialId:'mp-149',structureId:'retained:Si',referenceSHA256:'a'.repeat(64)}),
    {code:'VALIDATION_FAILED'});
});
