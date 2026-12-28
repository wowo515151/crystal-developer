import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { reviewMolecularInputs } from '../scripts/report-cafes-input-coverage.mjs';
import { retainedMolecularSample } from '../packages/sdk/src/molecular-compatibility.mjs';

const receipt=readFileSync(new URL('../../'+retainedMolecularSample.path,import.meta.url),'utf8');

test('the second intake refuses caller-granted access even when the row claims a successful review',async()=>{
  const modified=JSON.parse(receipt);
  modified.cohort.records[0].rights={status:'permitted'};
  await assert.rejects(reviewMolecularInputs(JSON.stringify(modified)),{code:'RECEIPT_DIGEST'});
  await assert.rejects(reviewMolecularInputs(receipt+' '),{code:'RECEIPT_DIGEST'});
});

test('retained source, SDK, serialized agent and viewer inputs agree on the frozen three-field cohort',
  {timeout:90000},async()=>{
    const report=await reviewMolecularInputs(receipt);
    assert.equal(report.schema,'reviewed-molecular-inputs@2');
    assert.equal(report.execution,'not-run');
    assert.equal(report.authority,'none');
    assert.equal(report.scientificAdmissions,0);
    assert.equal(report.retainedPubChem.records,8);
    assert.equal(report.retainedPubChem.pairs.length,16);
    assert.ok(report.retainedPubChem.pairs.every(pair=>pair.firstFailure==='SOURCE_RIGHTS_UNASSESSED'));
    const {stored,recordFirst,methodFirst}=report;
    assert.equal(stored.rights.license,'CC BY 4.0');
    assert.equal(stored.frames,100);
    assert.equal(stored.formulas,59);
    assert.equal(new Set(stored.rows.map(row=>row.moleculeId)).size,100);
    assert.deepEqual(methodFirst.map(row=>row.matched),[100,100,100,0]);
    assert.equal(recordFirst.length,100);
    for (const [index,record] of recordFirst.entries()) {
      const row=stored.rows[index];
      assert.equal(row.sampleId,record.sampleId);
      assert.equal(row.sourceRecordSHA256,record.sourceRecordSHA256);
      assert.equal(row.geometryFrameSHA256,record.geometryFrameSHA256);
      assert.equal(row.fields.length,3);
      const [occupied,empty,density]=row.fields;
      assert.equal(occupied.field.occupation,2);
      assert.equal(empty.field.occupation,0);
      assert.equal(occupied.matrixSHA256,empty.matrixSHA256);
      assert.equal(density.field.index,null);
      assert.equal(density.field.quantity,'electron-density');
      assert.notEqual(density.matrixSHA256,empty.matrixSHA256);
      assert.equal(row.stereochemistry,'unassessed');
      assert.equal(row.connectivity,'unassessed');
      assert.equal(record.checks[3].firstFailure,'RETAINED_ISOMERIC_SMILES_ABSENT');
      for (const [j,check] of record.checks.entries()) {
        assert.equal(check.method,methodFirst[j].method);
        assert.deepEqual(methodFirst[j].records[index],{sampleId:row.sampleId,firstFailure:check.firstFailure});
      }
    }
    const pair=stored.rows.filter(row=>['qm9_000014','qm9_000015'].includes(row.moleculeId));
    assert.deepEqual(pair.map(row=>row.formula),['C2H6O','C2H6O']);
    for (const key of ['sampleId','geometryFrameSHA256','sourceRecordSHA256','atomOrderSHA256','viewerSHA256'])
      assert.notEqual(pair[0][key],pair[1][key],key);
    for (const index of [0,1,2])
      assert.notEqual(pair[0].fields[index].selectedSHA256,pair[1].fields[index].selectedSHA256);
  });
