import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { test } from 'node:test';
import { buildCafesSpatialPayload } from '../scripts/cafes-spatial-payload.mjs';
import { classifyRetainedMolecularRecord, inspectCafesPhysicalIntegrity, reviewMolecularInputs } from '../scripts/report-cafes-input-coverage.mjs';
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
    assert.equal(report.schema,'reviewed-molecular-inputs@4');
    assert.equal(report.execution,'not-run');
    assert.equal(report.authority,'none');
    assert.equal(report.scientificAdmissions,0);
    assert.equal(report.retainedPubChem.records,8);
    assert.equal(report.retainedPubChem.pairs.length,16);
    assert.ok(report.retainedPubChem.pairs.every(pair=>pair.firstFailure==='SOURCE_RIGHTS_UNASSESSED'));
    assert.equal(report.retainedPubChem.recordFirst.length,8);
    assert.equal(report.retainedPubChem.methodFirst.length,2);
    for(const row of report.retainedPubChem.recordFirst) {
      assert.equal(row.pairs.length,2);
      assert.ok(row.pairs.every(pair=>pair.firstFailure==='SOURCE_RIGHTS_UNASSESSED'));
    }
    for(const row of report.retainedPubChem.methodFirst) {
      assert.equal(row.records.length,8);
      assert.ok(row.records.every(pair=>pair.firstFailure==='SOURCE_RIGHTS_UNASSESSED'));
    }
    const {stored,recordFirst,methodFirst}=report;
    assert.equal(stored.rights.license,'CC BY 4.0');
    assert.equal(stored.frames,100);
    assert.equal(stored.formulas,59);
    assert.equal(new Set(stored.rows.map(row=>row.moleculeId)).size,100);
    assert.ok(stored.rows.every(row=>row.physicalIntegrity.status==='stored-input-integrity-consistent'));
    assert.ok(stored.rows.every(row=>row.physicalIntegrity.basis.sharedAOFrame));
    assert.ok(stored.rows.every(row=>row.physicalIntegrity.occupation.occupiedElectrons===row.physicalIntegrity.electronCount));
    assert.deepEqual(methodFirst.map(row=>row.matched),[100,100,100,0,0]);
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
      assert.equal(record.rights.status,'item-license-recorded');
      assert.equal(record.classes.ion.class,'neutral');
      assert.equal(record.classes.ion.status,'not-observed');
      assert.equal(record.classes.openShell.status,'unassessed');
      assert.equal(record.classes.openShell.evidence,'SOURCE_SPIN_CONVENTION_AND_PER_ORBITAL_SPIN_LABELS_UNAVAILABLE');
      assert.equal(record.classes.stereoisomer.evidence,'ITEM_ISOMERIC_SMILES_OR_STEREO_LABEL_ABSENT');
      assert.equal(record.classes.fragment.evidence,'ITEM_BOND_GRAPH_AND_FRAGMENT_MEMBERSHIP_ABSENT');
      assert.equal(record.checks[3].firstFailure,'RETAINED_SDF_BODY_ABSENT');
      assert.equal(record.checks[4].firstFailure,'RETAINED_ISOMERIC_SMILES_ABSENT');
      for (const [j,check] of record.checks.entries()) {
        assert.equal(check.method,methodFirst[j].method);
        assert.equal(methodFirst[j].records[index].sampleId,row.sampleId);
        assert.equal(methodFirst[j].records[index].firstFailure,check.firstFailure);
        assert.equal(methodFirst[j].records[index].disposition,check.disposition);
      }
    }
    const pair=stored.rows.filter(row=>['qm9_000014','qm9_000015'].includes(row.moleculeId));
    assert.deepEqual(pair.map(row=>row.formula),['C2H6O','C2H6O']);
    for (const key of ['sampleId','geometryFrameSHA256','sourceRecordSHA256','atomOrderSHA256','viewerSHA256'])
      assert.notEqual(pair[0][key],pair[1][key],key);
    for (const index of [0,1,2])
      assert.notEqual(pair[0].fields[index].selectedSHA256,pair[1].fields[index].selectedSHA256);
  });

test('class decisions preserve evidence gaps and do not infer stereochemistry or fragments',()=>{
  const neutral=classifyRetainedMolecularRecord({charge:0,sourceSpin:0});
  assert.deepEqual(neutral.ion,{status:'not-observed',class:'neutral',evidence:'SOURCE_CHARGE_RECORDED',charge:0});
  assert.equal(neutral.openShell.status,'unassessed');
  assert.equal(neutral.openShell.sourceSpin,0);
  assert.equal(neutral.stereoisomer.status,'unassessed');
  assert.equal(neutral.fragment.status,'unassessed');
  const ion=classifyRetainedMolecularRecord({charge:1,sourceSpin:null});
  assert.deepEqual(ion.ion,{status:'observed',class:'ion',evidence:'SOURCE_CHARGE_RECORDED',charge:1});
  assert.equal(ion.openShell.evidence,'SOURCE_SPIN_CONVENTION_AND_PER_ORBITAL_SPIN_LABELS_UNAVAILABLE');
  const missing=classifyRetainedMolecularRecord({});
  assert.equal(missing.ion.status,'unassessed');
  assert.equal(missing.ion.evidence,'SOURCE_CHARGE_MISSING');
  assert.equal(missing.stereoisomer.evidence,'ITEM_ISOMERIC_SMILES_OR_STEREO_LABEL_ABSENT');
  assert.equal(missing.fragment.evidence,'ITEM_BOND_GRAPH_AND_FRAGMENT_MEMBERSHIP_ABSENT');
});

test('pinned frame checks independently enforce atom, electron, RHF, basis, MO and CCSD coherence',()=>{
  const index=JSON.parse(readFileSync(new URL('../electronic-pipeline/fixtures/cafes-qm9/catalogue/catalogue.json',import.meta.url),'utf8'));
  const entry=index.samples[0];
  const raw=JSON.parse(gunzipSync(readFileSync(new URL(`../electronic-pipeline/fixtures/cafes-qm9/catalogue/${entry.artifact}`,import.meta.url))));
  const payload=buildCafesSpatialPayload(raw).payload;
  const accepted=inspectCafesPhysicalIntegrity(raw,payload);
  assert.equal(accepted.status,'stored-input-integrity-consistent');
  assert.equal(accepted.basis.nao,raw.nao);
  assert.equal(accepted.basis.nmo,raw.nmo);
  assert.equal(accepted.occupation.occupiedElectrons,accepted.electronCount);
  assert.ok(accepted.rhfOverlapOrthonormality.independentMaxAbsResidual<=accepted.rhfOverlapOrthonormality.tolerance);
  assert.ok(Math.abs(accepted.ccsdDensityTrace.independentTraceOverlap-accepted.electronCount)<=accepted.ccsdDensityTrace.tolerance);

  const changedCharge=structuredClone(raw);
  const changedChargeMetadata=JSON.parse(changedCharge.basis_metadata.raw_basis_metadata_json);
  changedChargeMetadata.ccsd.charge+=1;
  changedCharge.basis_metadata.raw_basis_metadata_json=JSON.stringify(changedChargeMetadata);
  assert.throws(()=>inspectCafesPhysicalIntegrity(changedCharge,buildCafesSpatialPayload(changedCharge).payload),{code:'ELECTRON_COUNT_ATOM_CHARGE'});

  const changedOccupation=structuredClone(raw); changedOccupation.mo_occ_source_values[0]=1;
  assert.throws(()=>inspectCafesPhysicalIntegrity(changedOccupation,buildCafesSpatialPayload(changedOccupation).payload),{code:'RHF_OCCUPATION_UNSUPPORTED'});

  const changedMO=structuredClone(raw); changedMO.C_HF_AO_rows_MO_columns[0][0]+=0.1;
  assert.throws(()=>inspectCafesPhysicalIntegrity(changedMO,buildCafesSpatialPayload(changedMO).payload),{code:'RHF_OVERLAP_ORTHONORMALITY'});

  const reorderedPayload=structuredClone(payload); reorderedPayload.atoms.reverse();
  assert.throws(()=>inspectCafesPhysicalIntegrity(raw,reorderedPayload),{code:'ATOM_ORDER_IDENTITY'});

  const changedDensity=structuredClone(raw); changedDensity.D_CCSD_spin_summed_unrelaxed[0][0]+=0.1;
  assert.throws(()=>inspectCafesPhysicalIntegrity(changedDensity,buildCafesSpatialPayload(changedDensity).payload),{code:'CCSD_TRACE_ELECTRON_COUNT'});
});
