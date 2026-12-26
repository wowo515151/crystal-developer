import test from 'node:test';
import assert from 'node:assert/strict';
import profile from '../solver-pipeline/hosted-pubchem-identity-structure/profile.json' with { type: 'json' };
import { projectPubChemIdentityStructureSummary } from '../scripts/project-pubchem-identity-structure-summary.mjs';

const capture = () => ({ format: 'pubchem-chemical-identity-capture@1',
  cids: profile.cohort.map(row => row.cid),
  records: profile.cohort.map(({ cid }, index) => ({ cid,
    sdf: { status: 'captured', dimension: index === 0 ? 3 : 2, cidCheck: 'matched', sha256: 'a'.repeat(64),
      url: `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${cid}/SDF?record_type=${index === 0 ? '3d' : '2d'}`,
    },
    sdfAttempts: [{ url: `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${cid}/SDF?record_type=${index === 0 ? '3d' : '2d'}`,
      recordedAt: '2026-12-26T00:00:00.000Z', outcome: 'response-received', sha256: 'a'.repeat(64), rawText: null, selected: true }],
    properties: { status: 'captured', cidCheck: 'matched', sha256: 'b'.repeat(64),
      url: `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${cid}/property/SMILES,ConnectivitySMILES,InChIKey,MolecularFormula,Charge/JSON`,
      properties: { cid, SMILES: 'private', ConnectivitySMILES: null, InChIKey: 'private', MolecularFormula: 'private', Charge: 0 } } })) });

test('binds only the eight pinned new positions and keeps all six controls and the holdout unqueried', () => {
  const value = projectPubChemIdentityStructureSummary(capture(), profile);
  assert.deepEqual(value.records.map(row => row.cid), profile.cohort.map(row => row.cid));
  assert.deepEqual(value.records.map(row => row.priorPosition), [1,2,3,4,5,6,8,10]);
  assert.deepEqual(value.priorInventory.overlappingPriorCandidateCids, ['223']);
  assert.deepEqual(value.priorInventory.overlappingCandidateExcludedFromThisCohort, ['223']);
  assert.deepEqual(value.priorInventory.priorControlCids, ['962','702','241','5234','223','123591']);
  assert.equal(value.priorInventory.independentHoldoutQueriesSearched, false);
});

test('distinguishes CID-matched 3D sources from 2D-only records by query class', () => {
  const value = projectPubChemIdentityStructureSummary(capture(), profile);
  assert.equal(value.records[0].disposition, 'cid-matched-3d-available');
  assert.equal(value.records[1].disposition, 'cid-matched-2d-only');
  assert.equal(value.summaryByQueryClass.ring.cidMatched3dAvailable, 1);
  assert.equal(value.summaryByQueryClass.ring.cidMatched2dOnly, 1);
});

test('retains identity conflicts and missing capture as class-specific exclusions', () => {
  const value = capture();
  value.records[2].sdf.cidCheck = 'mismatch';
  value.records[4].sdf.cidCheck = 'missing';
  value.records[3].sdf = { status: 'unavailable', reason: 'not-found' };
  const summary = projectPubChemIdentityStructureSummary(value, profile);
  assert.equal(summary.records[2].disposition, 'identity-conflict');
  assert.equal(summary.records[3].disposition, 'unavailable-or-incomplete');
  assert.equal(summary.records[4].disposition, 'identity-incomplete');
  assert.equal(summary.summaryByQueryClass['candidate-isomer'].identityConflict, 1);
  assert.equal(summary.summaryByQueryClass['candidate-isomer'].unavailableOrIncomplete, 1);
});

test('publishes no raw property text or chemical identity claim', () => {
  const summary = projectPubChemIdentityStructureSummary(capture(), profile);
  const text = JSON.stringify(summary);
  assert.equal(text.includes('private'), false);
  assert.equal(summary.interpretation.rawProviderPropertyValuesPublished, false);
  assert.deepEqual(summary.records[0].properties.fieldsPresent, {
    SMILES: true, ConnectivitySMILES: false, InChIKey: true, MolecularFormula: true, Charge: true
  });
  assert.equal(summary.interpretation.chemicalNameOrIsomerIdentityEstablished, false);
});
