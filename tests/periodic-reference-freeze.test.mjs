import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { replay, readDeclaration, readObservations, pinnedBytes, localDeclaration } from './reference-declaration-controls.mjs';
import { analyzeBandReferenceCoverage } from '../scripts/band-reference-coverage.mjs';
import { normalizePeriodicReferenceId, bandEvidenceSHA256, freezeBandReferenceProtocol,
  selectArchivedBandStudy, selectPeriodicBandReferencePoints, selectRetainedPeriodicBandReferencePoints, preflightBandReference, compareBandDeclarations,
  dispatchPeriodicBandReferenceAgent } from '../packages/sdk/src/periodic-reference-freeze.mjs';

const manifestText=readDeclaration();
const manifest=JSON.parse(manifestText);
const physicalManifestText=pinnedBytes(readFileSync(new URL('../../management/research/cd067-band-edge-holdout-20261224.json',import.meta.url)),
  'd4355aec99478dc2a3dd1b82fe2067a62ba6b82f467a4a74c0ccbf7433c9f93e');
const physicalManifest=JSON.parse(physicalManifestText);

const empty=()=>({manifestText,locks:[],split:null});
const mockHash=tag=>bandEvidenceSHA256({syntheticOnly:tag});
const wire=(arg,signal)=>dispatchPeriodicBandReferenceAgent(JSON.stringify({protocolVersion:1,requestId:'controls',
  method:'catalogue.periodic-reference-freeze',arguments:[arg]}),signal).then(JSON.parse);

replay('the dated record inventory leaves all 39 withheld with 13 comparator requests kept apart',async()=>{
  const protocol=empty(), snapshot=freezeBandReferenceProtocol(protocol);
  const historical=readObservations();
  const request={protocol,observations:historical,expectedFreezeSHA256:snapshot.freezeSHA256};
  const report=preflightBandReference(request);
  const old=analyzeBandReferenceCoverage(manifest,historical);
  assert.deepEqual([report.requested,report.observedPoints,report.reviewable,report.withheld],[39,0,0,39]);
  assert.equal(new Set(report.materials.flatMap(m=>m.requestIds)).size,39);
  assert.deepEqual(report.materials.map(m=>[m.formula,m.crystalSystem,m.requested]),
    [['Si','cubic',13],['C','hexagonal',13],['TiO2','tetragonal',13]]);
  assert.equal(report.comparator.rows.length,13);
  assert.deepEqual(report.comparator.rows.map(r=>r.fractionalReciprocal),old.rows.slice(39).map(r=>r.fractionalReciprocal));
  assert.equal(report.comparator.includedInStudy,false);
  assert.ok(report.materials.every(m=>m.rows.every(row=>row.exclusions.includes('scalar-only') &&
    row.exclusions.includes('training-and-selection-unregistered') && row.exclusions.includes('missing-review-lock'))));
  assert.equal(report.scoreComputed,false);
  assert.equal(report.modelAdmissionCount,0);
  assert.deepEqual((await wire({operation:'freeze',protocol})).value,snapshot);
  assert.deepEqual((await wire({operation:'preflight',request})).value,report);
});

replay('preserves exact registered request identities and rejects altered or aliased studies',()=>{
  assert.equal(normalizePeriodicReferenceId('jvasp-1002'),'JVASP-1002');
  assert.equal(normalizePeriodicReferenceId('MP-149'),'mp-149');
  for(const incorrect of ['JVASP-01002','Si','JVASP-1002:Si',' JVASP-1002']) assert.throws(()=>normalizePeriodicReferenceId(incorrect));
  assert.throws(()=>freezeBandReferenceProtocol({...empty(),manifestText:manifestText+' '}),{code:'MANIFEST_MISMATCH'});
  assert.throws(()=>freezeBandReferenceProtocol({...empty(),prediction:[]}));
  assert.equal(bandEvidenceSHA256({y:1,x:2}),bandEvidenceSHA256({x:2,y:1}));
  assert.notEqual(bandEvidenceSHA256([1,2]),bandEvidenceSHA256([2,1]));
});

test('serialized selection binds exact pinned physical geometry to its frozen points and rejects substituted points',async()=>{
  const entry=physicalManifest.cases[0];
  const selection={materialId:entry.id,structureId:entry.retainedStructureId,
    geometrySHA256:bandEvidenceSHA256({retainedStructureId:entry.retainedStructureId,
      retainedLatticeAngstrom:entry.retainedLatticeAngstrom,retainedSites:entry.retainedSites})};
  const direct=selectPeriodicBandReferencePoints({manifestText:physicalManifestText,selection});
  const serialized=await wire({operation:'select',manifestText:physicalManifestText,selection});
  assert.deepEqual(serialized.value,direct);
  assert.equal(direct.materialId,'JVASP-1002');
  assert.equal(direct.structureId,entry.retainedStructureId);
  assert.equal(direct.requests.length,13);
  assert.equal(direct.independentObservedEnergyCount,0);
  assert.equal(direct.scoreComputed,false);
  assert.equal(direct.comparisonEligible,false);
  const substituted=JSON.parse(physicalManifestText);
  substituted.sampling.fractionalPoints[0].fractionalReciprocal=[0.125,0,0];
  const rejected=await wire({operation:'select',manifestText:JSON.stringify(substituted),selection});
  assert.equal(rejected.ok,false);
  assert.equal(rejected.error.code,'MANIFEST_MISMATCH');
  const wrongStructure=await wire({operation:'select',manifestText:physicalManifestText,
    selection:{...selection,structureId:'same-composition-different-structure'}});
  assert.equal(wrongStructure.ok,false);
});

test('retained catalogue host loads only inside the explicit native selection action',()=>{
  const source=readFileSync(new URL('../packages/sdk/src/periodic-reference-freeze.mjs',import.meta.url),'utf8');
  assert(!/from\s+['"]\.\/retained-structure-native\.mjs['"]/.test(source));
  assert(source.includes("await import('./retained-structure-native.mjs')"));
});

test('archive selection binds three exact ordered structures to all 39 requests without a catalogue host',async()=>{
  const structureText=readFileSync(new URL('../apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/structures/structures_000_bb9b5e88b383c3fc.json',import.meta.url),'utf8');
  const request={manifestText:physicalManifestText,structureText};
  const result=selectArchivedBandStudy(request);
  assert.equal(result.shardSHA256,physicalManifest.sourceRecords.retainedPackSHA256);
  assert.equal(result.requested,39);
  assert.equal(result.comparisonEligible,false);
  assert.equal(result.independentObservedEnergyCount,0);
  assert.equal(result.scoreComputed,false);
  assert.deepEqual(result.materials.map(m=>m.sites.length),[2,4,6]);
  // Separate pins from the registered cell-comparison record, in study order.
  assert.deepEqual(result.materials.map(m=>m.referenceSHA256),[
    '5fd22f8c754d2803a8992baf4f49465d5267ea647a5dd2a2dd3ed42ac2319b6b',
    '2db6fdb745a98af40fd9c7281372ef791a8c57b186bea7e234df5937a9424d05',
    '33053de1f74b995b82c50f64b8676ed34cd7f878e43eff5522f04e232fa919c9'
  ]);
  const sourceRows=JSON.parse(structureText);
  for(const [i,material] of result.materials.entries()){
    const entry=physicalManifest.cases[i];
    const source=sourceRows.find(row=>row.id===entry.retainedStructureId);
    assert.equal(material.source.originalRecord,entry.id);
    assert.equal(material.structureSHA256,bandEvidenceSHA256(source));
    assert.equal(material.orderedSitesSHA256,bandEvidenceSHA256(source.sites));
    assert.deepEqual(material.sites,source.sites);
    assert.deepEqual(material.lattice.vectors,entry.retainedLatticeAngstrom);
    assert.deepEqual(material.requests.map(row=>row.fractionalReciprocal),
      physicalManifest.sampling.fractionalPoints.map(row=>row.fractionalReciprocal));
  }
  const serialized=await wire({operation:'select-archive',...request});
  assert.deepEqual(serialized.value,result);
  sourceRows[0].sites.reverse();
  for(const changed of [structureText+' ',JSON.stringify(sourceRows)]){
    assert.throws(()=>selectArchivedBandStudy({...request,structureText:changed}),{code:'MANIFEST_MISMATCH'});
    const denied=await wire({operation:'select-archive',...request,structureText:changed});
    assert.equal(denied.ok,false);
    assert.equal(Object.hasOwn(denied,'value'),false);
  }
  assert.throws(()=>selectArchivedBandStudy(request,{aborted:true}),{code:'CANCELLED'});
});

test('native retained selection binds exact source bytes and the three frozen ordered 13-point sets',async()=>{
  const {inspectRetainedStructure}=await import('../packages/sdk/src/retained-structure-native.mjs');
  const expectedIds=['JVASP-1002','JVASP-48','JVASP-5'];
  const results=[];
  for(const materialId of expectedIds){
    const entry=physicalManifest.cases.find(row=>row.id===materialId);
    const retained=await inspectRetainedStructure({operation:'inspect',structureId:entry.retainedStructureId});
    const direct=await selectRetainedPeriodicBandReferencePoints({manifestText:physicalManifestText,materialId,
      expectedStructureSHA256:retained.structureSHA256});
    const serialized=JSON.parse(await dispatchPeriodicBandReferenceAgent(JSON.stringify({protocolVersion:1,
      requestId:'retained-'+materialId,method:'catalogue.periodic-reference-freeze',arguments:[{
        operation:'select-retained',manifestText:physicalManifestText,materialId,
        expectedStructureSHA256:retained.structureSHA256
      }]})));
    assert.equal(serialized.ok,true,JSON.stringify(serialized));
    assert.deepEqual(serialized.value,direct);
    assert.equal(direct.materialId,materialId);
    assert.equal(direct.structureId,entry.retainedStructureId);
    assert.equal(direct.structureSHA256,retained.structureSHA256);
    assert.equal(direct.frozenGeometrySHA256,bandEvidenceSHA256({retainedStructureId:entry.retainedStructureId,
      retainedLatticeAngstrom:entry.retainedLatticeAngstrom,retainedSites:entry.retainedSites}));
    assert.equal(direct.requests.length,13);
    assert.deepEqual(direct.requests.map(row=>row.fractionalReciprocal),
      physicalManifest.sampling.fractionalPoints.map(row=>row.fractionalReciprocal));
    results.push(direct);
  }
  assert.deepEqual(results.map(row=>row.requests.map(point=>point.requestId)),
    physicalManifest.cases.map(entry=>physicalManifest.sampling.fractionalPoints.map(point=>
      entry.id+'/8/'+point.fractionalReciprocal.map(axis=>8*axis).join(','))));
  const wrongPin=await dispatchPeriodicBandReferenceAgent(JSON.stringify({protocolVersion:1,requestId:'wrong-pin',
    method:'catalogue.periodic-reference-freeze',arguments:[{operation:'select-retained',manifestText:physicalManifestText,
      materialId:'JVASP-1002',expectedStructureSHA256:'0'.repeat(64)}]}));
  assert.equal(JSON.parse(wrongPin).ok,false);
  const wrongPhase=await dispatchPeriodicBandReferenceAgent(JSON.stringify({protocolVersion:1,requestId:'wrong-phase',
    method:'catalogue.periodic-reference-freeze',arguments:[{operation:'select-retained',manifestText:physicalManifestText,
      materialId:'JVASP-104',expectedStructureSHA256:'0'.repeat(64)}]}));
  assert.equal(JSON.parse(wrongPhase).ok,false);
  const abort=new AbortController(); abort.abort();
  await assert.rejects(selectRetainedPeriodicBandReferencePoints({manifestText:physicalManifestText,
    materialId:'JVASP-1002',expectedStructureSHA256:results[0].structureSHA256},abort.signal),{code:'CANCELLED'});
});

// Fabricated control values for the reader, never controls for a physical material or a release.
function control(manifestTextOverride=manifestText) {
  const declaration=JSON.parse(manifestTextOverride);
  const protocol={manifestText:manifestTextOverride,locks:[],split:null}, first=freezeBandReferenceProtocol(protocol).materials[0];
  const {materialId,structureId,geometrySHA256}=first;
  const pointEnergies=declaration.sampling.fractionalPoints.map(({fractionalReciprocal})=>({
    fractionalReciprocal:[...fractionalReciprocal],bandEnergiesEV:[-1,2]
  }));
  const edgeEvidence={
    searchEvidence:[
      {fractionalReciprocal:[0,0,0],bandEnergiesEV:[-1,2]},
      {fractionalReciprocal:[0.125,0.125,0.125],bandEnergiesEV:[-1,2]}
    ],
    valenceMaximum:{fractionalReciprocal:[0,0,0],bandIndex:4,spin:'fixture-spin',energyEV:-1},
    conductionMinimum:{fractionalReciprocal:[0.125,0.125,0.125],bandIndex:5,spin:'fixture-spin',energyEV:2}
  };
  const lock={materialId,structureId,geometrySHA256,axes:[1,2,3],sitePermutation:
      Array.from({length:declaration.cases[0].retainedSites},(_,index)=>index),
    functional:declaration.referenceBasis.functional,spin:'fixture-spin',spinOrbit:false,
    firstBand:4,lastBand:5,energyReferenceId:'fixture-reference',alignment:'common-source-zero-eV',
    precisionEV:1e-4,tolerances:{absoluteSignedMeanEV:0.1,maeEV:0.2,rmseEV:0.25,maxAbsoluteEV:0.3,
      edgeLocationFractional:0.01,directGapEV:0.2,indirectGapEV:0.2},
    payloadSHA256:bandEvidenceSHA256({pointEnergies,edgeEvidence})};
  for(const key of ['fileSHA256','rightsSHA256','sourceCellSHA256','transformEvidenceSHA256','orderedSitesSHA256',
    'bandOrderSHA256','methodSHA256','potentialSHA256','precisionEvidenceSHA256','toleranceEvidenceSHA256'])
    lock[key]=mockHash(key);
  protocol.locks=[lock];
  protocol.split={evidenceSHA256:mockHash('split'),records:[]};
  const {fileSHA256,bandOrderSHA256,energyReferenceId,firstBand,lastBand,methodSHA256,sourceCellSHA256,spin,spinOrbit}=lock;
  const states={fileSHA256,bandOrderSHA256,energyReferenceId,firstBand,lastBand,methodSHA256,sourceCellSHA256,spin,spinOrbit,energyUnit:'eV'};
  const one={materialId,structureId,functional:lock.functional,transformStatus:'verified',rightsStatus:'verified',
    pointEnergies,edgeEvidence,scalarGapEV:null,states,lockSHA256:bandEvidenceSHA256(lock)};
  return {protocol,expectedFreezeSHA256:freezeBandReferenceProtocol(protocol).freezeSHA256,observations:[one]};
}
function predictionControl(manifestTextOverride=manifestText) {
  const reference=control(manifestTextOverride), runSHA256=mockHash('candidate-run');
  const {materialId,lockSHA256,pointEnergies}=reference.observations[0];
  const {geometrySHA256,bandOrderSHA256,energyReferenceId,spin,spinOrbit,firstBand,lastBand}=reference.protocol.locks[0];
  const {functional,orderedSitesSHA256,alignment}=reference.protocol.locks[0];
  const states={geometrySHA256,bandOrderSHA256,energyReferenceId,energyUnit:'eV',spin,spinOrbit,firstBand,lastBand,
    functional,orderedSitesSHA256,alignment,
    coordinateConvention:'retained-fractional-includes-2pi'};
  const points=pointEnergies.map(({fractionalReciprocal},i)=>({fractionalReciprocal:[...fractionalReciprocal],
    bandEnergiesEV:i===0 ? [-2,5] : [-1,2]})).reverse();
  const predictions=[{materialId,lockSHA256,runSHA256,fileSHA256:mockHash('prediction'),states,points}];
  return {reference,runSHA256,predictions,expectedPredictionsSHA256:bandEvidenceSHA256(predictions)};
}

replay('compares by frozen coordinate without fitting and keeps unpaired positions in the denominator',async()=>{
  const request=predictionControl();
  const result=compareBandDeclarations(request);
  assert.deepEqual([result.requested,result.paired,result.withheld],[39,13,26]);
  assert.deepEqual(result.materials[0].rows[0].errorsEV,[-1,3]);
  assert.equal(result.materials[1].statistics,null);
  assert.equal(result.pooledByState.states,26);
  assert.ok(Math.abs(result.pooledByState.maeEV-4/26)<1e-12);
  assert.ok(Math.abs(result.pooledByState.signedMeanEV-2/26)<1e-12);
  assert.ok(Math.abs(result.pooledByState.rmseEV-Math.sqrt(10/26))<1e-12);
  assert.equal(result.pooledByState.maxAbsoluteEV,3);
  assert.deepEqual(result.materials[0].byBand.map(b=>[b.bandIndex,b.statistics.maxAbsoluteEV]),[[4,1],[5,3]]);
  assert.equal(result.comparisonEligible,false);
  assert.equal(result.modelAdmissionCount,0);
  assert.deepEqual((await wire({operation:'compare-declarations',request})).value,result);
  request.predictions[0].points.pop();
  assert.throws(()=>compareBandDeclarations(request),{code:'MANIFEST_MISMATCH'});
  request.expectedPredictionsSHA256=bandEvidenceSHA256(request.predictions);
  const partial=compareBandDeclarations(request);
  assert.equal(partial.paired,12);
  assert.equal(partial.materials[0].rows[0].errorsEV,null);
  assert.equal(partial.pooledByState.states,24);
  assert.equal(partial.pooledByState.maeEV,0);
  request.reference.observations[0].rightsStatus='unverified';
  assert.equal(compareBandDeclarations(request).pooledByState,null);
});

test('standalone held-out energy tables are excluded in both frames across all split roles',async()=>{
  for(const role of ['fit','model-selection','tolerance-selection']) {
    for(const field of [null,'pointEnergies','points']) {
      const input=control(physicalManifestText), lock=input.protocol.locks[0];
      const source=input.observations[0];
      const retained=structuredClone(source.pointEnergies);
      lock.axes=[2,-1,3];
      for (const row of [...source.pointEnergies,...source.edgeEvidence.searchEvidence,
          source.edgeEvidence.valenceMaximum,source.edgeEvidence.conductionMinimum]) {
        const [x,y,z]=row.fractionalReciprocal;
        row.fractionalReciprocal=[y===-0.5 ? -0.5 : -y,x,z];
      }
      const digest=rows=>bandEvidenceSHA256(field ? {[field]:rows} : rows);
      assert.notEqual(digest(retained),digest(source.pointEnergies));
      const record={id:'other',role,atomCounts:{Na:1,Cl:1},fileSHA256:mockHash('different table')};
      input.protocol.split.records.push(record);
      reseal(input);
      assert.equal(preflightBandReference(input).reviewable,13);
      for (const rows of [source.pointEnergies,retained]) {
        record.fileSHA256=digest(rows);
        reseal(input);
        const report=preflightBandReference(input);
        assert.equal(report.requested,39);
        assert.equal(report.reviewable,0);
        assert.ok(report.materials.every(m=>m.rows.every(row=>row.exclusions.includes('held-out-energy-table-leak'))));
        assert.equal(report.scoreComputed,false);
        if(role==='fit') {
          const reply=await wire({operation:'preflight',request:input});
          assert.deepEqual(reply.value,report);
        }
      }
      source.pointEnergies[0].bandEnergiesEV[0]-=0.125;
      const changed=preflightBandReference(input);
      assert.ok(changed.materials[0].reasons.includes('reference-payload-mismatch'));
      assert.ok(!changed.materials[0].reasons.includes('held-out-energy-table-leak'));
    }
  }
});

test('selection files cannot reuse prediction tables, records or the committed prediction batch',async()=>{
  for (const role of ['fit','model-selection','tolerance-selection']) {
    for (const field of ['array','points','pointEnergies','record','batch']) {
      const request=predictionControl(physicalManifestText);
      const {points}=request.predictions[0];
      const record={id:'other',role,atomCounts:{Na:1,Cl:1},fileSHA256:mockHash('independent control')};
      request.reference.protocol.split.records.push(record);
      reseal(request.reference);
      assert.equal(compareBandDeclarations(request).paired,13);
      const copies={array:points,points:{points},pointEnergies:{pointEnergies:points},
        record:request.predictions[0],batch:request.predictions};
      record.fileSHA256=bandEvidenceSHA256(copies[field]);
      reseal(request.reference);
      assert.equal(preflightBandReference(request.reference).reviewable,13);
      assert.throws(()=>compareBandDeclarations(request),{code:'VALIDATION_FAILED'});
      const reply=await wire({operation:'compare-declarations',request});
      assert.equal(reply.ok,false);
      assert.equal(Object.hasOwn(reply,'value'),false);
    }
  }
});

test('same-point search separates direct and indirect gaps and rejects smaller competing gaps',async()=>{
  const input=predictionControl(physicalManifestText);
  const source=input.reference.observations[0], candidate=input.predictions[0];
  const reference=source.edgeEvidence;
  // All path rows have a 5 eV separation. The search has a 3 eV indirect
  // gap and a 4 eV direct minimum at a separately supplied point.
  for (const row of source.pointEnergies) row.bandEnergiesEV=[-2,3];
  reference.valenceMaximum.fractionalReciprocal=reference.searchEvidence[0].fractionalReciprocal=[0.213,0,0];
  reference.searchEvidence[0].bandEnergiesEV=[-1,3];
  reference.searchEvidence[1].bandEnergiesEV=[-2,2];
  candidate.points=structuredClone(source.pointEnergies);
  reseal(input.reference);
  candidate.lockSHA256=source.lockSHA256;
  const evidence=candidate.edgeEvidence=structuredClone(reference);
  const read=()=>{
    input.expectedPredictionsSHA256=bandEvidenceSHA256(input.predictions);
    return compareBandDeclarations(input).materials[0];
  };
  evidence.directMinimum=[0.213,0,0];
  assert.equal(read().edgeComparison.directGap.reason,'missing-reference-direct-minimum');
  reference.directMinimum=[0.213,0,0];
  assert.equal(read().paired,0);
  reseal(input.reference);
  candidate.lockSHA256=source.lockSHA256;
  delete evidence.directMinimum;
  assert.equal(read().edgeComparison.directGap.reason,'missing-candidate-direct-minimum');
  evidence.directMinimum=[0.213,0,0];
  assert.equal(read().edgeComparison.directGap.errorEV,0);
  evidence.directMinimum=[0.5,0,0];
  assert.ok(read().edgeComparison.reasons.includes('invalid-direct-minimum'));
  evidence.directMinimum=[0.125,0.125,0.125];
  evidence.searchEvidence[1].bandEnergiesEV[0]=-1.5;
  const comparison=read().edgeComparison;
  const reply=await wire({operation:'compare-declarations',request:input});
  assert.deepEqual(reply.value.materials[0].edgeComparison,comparison);
  assert.equal(reply.value.requested,39);
  assert.equal(comparison.indirectGap.errorEV,0);
  assert.deepEqual(comparison.directGap,{referenceEV:4,candidateEV:3.5,errorEV:-0.5,limitEV:0.2,withinFrozenLimit:false});
  assert.equal(comparison.locations.directMinimum.withinFrozenLimit,false);
  evidence.directMinimum=[0.213,0,0];
  assert.ok(read().edgeComparison.reasons.includes('direct-minimum-bound-conflict'));
  evidence.directMinimum=[0.341,0,0];
  assert.ok(read().edgeComparison.reasons.includes('missing-direct-search-vector'));
  evidence.directMinimum=[0.125,0.125,0.125];
  candidate.points.find(row=>row.fractionalReciprocal.some(x=>x!==0)).bandEnergiesEV=[-1,2];
  assert.ok(read().edgeComparison.reasons.includes('direct-minimum-bound-conflict'));
  reference.directMinimum=[0.341,0,0];
  reseal(input.reference);
  candidate.lockSHA256=source.lockSHA256;
  const missing=read();
  assert.equal(missing.paired,0);
  assert.ok(missing.rows.every(row=>row.exclusions.includes('missing-direct-search-vector')));
});

test('separate extrema support indirect gap and periodic location checks only for complete aligned windows',async()=>{
  const input=predictionControl(physicalManifestText);
  const source=input.reference.observations[0], candidate=input.predictions[0];
  const evaluate=()=>{
    input.expectedPredictionsSHA256=bandEvidenceSHA256(input.predictions);
    return compareBandDeclarations(input).materials[0];
  };
  assert.equal(Object.hasOwn(evaluate(),'edgeComparison'),false);
  candidate.points=structuredClone(source.pointEnergies).reverse();
  const edge=candidate.edgeEvidence=structuredClone(source.edgeEvidence);
  const initial=evaluate().edgeComparison;
  assert.equal(initial.status,'declared-only');
  assert.equal(initial.indirectGap.errorEV,0);
  assert.equal(initial.independentSearchVerified,false);
  assert.equal(initial.locations.valenceMaximum.withinFrozenLimit,true);
  edge.searchEvidence[1].bandEnergiesEV[1]=edge.conductionMinimum.energyEV=1.5;
  edge.searchEvidence[1].fractionalReciprocal=edge.conductionMinimum.fractionalReciprocal=[0.47,0.125,0.125];
  const changed=evaluate().edgeComparison;
  assert.equal(changed.indirectGap.errorEV,-0.5);
  assert.equal(changed.indirectGap.withinFrozenLimit,false);
  assert.equal(changed.locations.conductionMinimum.withinFrozenLimit,false);
  edge.searchEvidence[1].bandEnergiesEV[1]=edge.conductionMinimum.energyEV=2.5;
  const conflict=evaluate();
  assert.equal(conflict.paired,13);
  assert.ok(conflict.edgeComparison.reasons.includes('edge-bound-conflict-conductionMinimum'));
  assert.equal(Object.hasOwn(conflict.edgeComparison,'indirectGap'),false);
  candidate.edgeEvidence=structuredClone(source.edgeEvidence);
  const lock=input.reference.protocol.locks[0];
  lock.axes=[2,-1,3];
  for(const row of [...source.pointEnergies,...source.edgeEvidence.searchEvidence,
      source.edgeEvidence.valenceMaximum,source.edgeEvidence.conductionMinimum]) {
    const [x,y,z]=row.fractionalReciprocal;
    row.fractionalReciprocal=[y===-0.5?-0.5:-y,x,z];
  }
  const original=source.edgeEvidence;
  original.conductionMinimum.fractionalReciprocal=original.searchEvidence[1].fractionalReciprocal=[-0.125,-0.499,0.125];
  const proposed=candidate.edgeEvidence;
  proposed.conductionMinimum.fractionalReciprocal=proposed.searchEvidence[1].fractionalReciprocal=[0.499,0.125,0.125];
  reseal(input.reference);
  candidate.lockSHA256=source.lockSHA256;
  const wrapped=evaluate().edgeComparison.locations.conductionMinimum;
  assert.ok(Math.abs(wrapped.maximumOffset-0.002)<1e-14);
  assert.equal(wrapped.withinFrozenLimit,true);
  candidate.points.pop();
  assert.ok(evaluate().edgeComparison.reasons.includes('incomplete-point-pairing'));
  candidate.edgeEvidence=null;
  assert.ok(evaluate().edgeComparison.reasons.includes('missing-independent-extrema'));
});

test('synthetic comparisons use frozen limits only for complete windows and preserve the wire ceiling',async()=>{
  const fullRequest=predictionControl(physicalManifestText);
  const full=compareBandDeclarations(fullRequest);
  assert.equal(full.materials[0].pairing.complete,true);
  assert.deepEqual(full.materials[0].pairing,{requested:13,paired:13,withheld:0,complete:true});
  assert.deepEqual(full.materials[0].descriptiveWithinFrozenLimits,[true,true,false,false]);
  assert.deepEqual(full.materials[0].byBand.map(row=>row.pairing),[
    {requested:13,paired:13,withheld:0,complete:true},
    {requested:13,paired:13,withheld:0,complete:true}
  ]);
  const wireText=await dispatchPeriodicBandReferenceAgent(JSON.stringify({protocolVersion:1,requestId:'synthetic-controls',
    method:'catalogue.periodic-reference-freeze',arguments:[{operation:'compare-declarations',request:fullRequest}]}));
  assert.ok(Buffer.byteLength(wireText,'utf8')<=131072);
  assert.deepEqual(JSON.parse(wireText).value,full);
  assert.equal(full.comparisonEligible,false);
  assert.equal(full.sourceVerified,false);
  assert.equal(full.methodVerified,false);
  assert.equal(full.qualificationVerified,false);

  const negativeRequest=predictionControl(physicalManifestText);
  negativeRequest.predictions[0].points=negativeRequest.reference.observations[0].pointEnergies.map(point=>({
    fractionalReciprocal:[...point.fractionalReciprocal],bandEnergiesEV:point.bandEnergiesEV.map(value=>value-0.5)
  }));
  negativeRequest.expectedPredictionsSHA256=bandEvidenceSHA256(negativeRequest.predictions);
  const negative=compareBandDeclarations(negativeRequest);
  assert.ok(negative.materials[0].statistics.signedMeanEV<0);
  assert.deepEqual(negative.materials[0].descriptiveWithinFrozenLimits,[false,false,false,false]);

  const request=predictionControl(physicalManifestText);
  request.predictions[0].points=request.reference.observations[0].pointEnergies.slice(0,12).map(row=>structuredClone(row));
  request.expectedPredictionsSHA256=bandEvidenceSHA256(request.predictions);
  const partial=compareBandDeclarations(request);
  assert.equal(partial.materials[0].statistics.maeEV,0);
  assert.deepEqual(partial.materials[0].pairing,{requested:13,paired:12,withheld:1,complete:false});
  assert.equal(partial.materials[0].descriptiveWithinFrozenLimits,null);
  assert.equal(partial.materials[0].rows.filter(row=>row.status==='withheld').length,1);
  assert.ok(partial.materials[0].byBand.every(b=>b.statistics.maeEV===0 &&
    b.pairing.paired===12 && b.pairing.withheld===1 && !b.pairing.complete &&
    b.descriptiveWithinFrozenLimits===null));
  assert.equal(partial.comparisonEligible,false);
  assert.equal(partial.sourceVerified,false);
  assert.equal(partial.methodVerified,false);
  assert.equal(partial.qualificationVerified,false);

  request.predictions=[];
  request.expectedPredictionsSHA256=bandEvidenceSHA256(request.predictions);
  const missing=compareBandDeclarations(request);
  assert.equal(missing.requested,39);
  assert.equal(missing.paired,0);
  assert.equal(missing.withheld,39);
  assert.deepEqual(missing.materials[0].pairing,{requested:13,paired:0,withheld:13,complete:false});
  assert.equal(missing.materials[0].statistics,null);
  assert.ok(missing.materials[0].byBand.every(b=>b.statistics===null &&
    b.pairing.paired===0 && b.pairing.withheld===13 && b.descriptiveWithinFrozenLimits===null));
  assert.equal(missing.materials.some(row=>row.materialId==='mp-149'),false);
  assert.equal(missing.comparisonEligible,false);
  assert.equal(missing.methodVerified,false);
  assert.equal(missing.qualificationVerified,false);
});

replay('separates all three phases under one run and weights a partial phase by the submitted state count',()=>{
  const input=predictionControl();
  const {protocol,observations}=input.reference;
  for (const item of freezeBandReferenceProtocol(protocol).materials.slice(1)) {
    const {materialId,structureId,geometrySHA256}=item;
    const entry=manifest.cases.find(c=>c.id===materialId);
    const lock={...protocol.locks[0],materialId,structureId,geometrySHA256,fileSHA256:mockHash(materialId),
      sitePermutation:Array.from({length:entry.retainedSites},(_,i)=>i)};
    const lockSHA256=bandEvidenceSHA256(lock);
    protocol.locks.push(lock);
    const source=structuredClone(observations[0]);
    observations.push({...source,materialId,structureId,lockSHA256,states:{...source.states,fileSHA256:lock.fileSHA256}});
    const original=input.predictions[0];
    const points=original.points.slice(0,1).map(p=>({...p,bandEnergiesEV:[1,4]}));
    input.predictions.push({...original,materialId,lockSHA256,fileSHA256:mockHash('pred-'+materialId),
      states:{...original.states,geometrySHA256},points});
  }
  input.reference.expectedFreezeSHA256=freezeBandReferenceProtocol(protocol).freezeSHA256;
  input.expectedPredictionsSHA256=bandEvidenceSHA256(input.predictions);
  const report=compareBandDeclarations(input);
  assert.deepEqual(report.materials.map(m=>m.paired),[13,1,1]);
  assert.equal(report.pooledByState.states,30);
  assert.equal(report.withheld,24);
  assert.ok(Math.abs(report.pooledByState.maeEV-12/30)<1e-12);
  assert.equal(report.materials[2].statistics.maeEV,2);
  const other=protocol.locks[2];
  other.spinOrbit=true;
  const changed=bandEvidenceSHA256(other);
  observations[2].lockSHA256=input.predictions[2].lockSHA256=changed;
  observations[2].states.spinOrbit=input.predictions[2].states.spinOrbit=true;
  input.reference.expectedFreezeSHA256=freezeBandReferenceProtocol(protocol).freezeSHA256;
  input.expectedPredictionsSHA256=bandEvidenceSHA256(input.predictions);
  const separate=compareBandDeclarations(input);
  assert.equal(separate.pooledByState,null);
  assert.equal(separate.poolingGap,'incompatible-spin-or-method');
  assert.equal(separate.materials[2].statistics.maeEV,2);
});

replay('maps the signed source frame only once and withholds a local duplicate in both band groups',()=>{
  const input=predictionControl();
  const source=input.reference.observations[0];
  input.reference.protocol.locks[0].axes=[2,-1,3];
  for (const row of [...source.pointEnergies,...source.edgeEvidence.searchEvidence,
      source.edgeEvidence.valenceMaximum,source.edgeEvidence.conductionMinimum]) {
    const [x,y,z]=row.fractionalReciprocal;
    row.fractionalReciprocal=[y===-0.5 ? -0.5 : -y,x,z];
  }
  source.pointEnergies.push(structuredClone(source.pointEnergies[1]));
  reseal(input.reference);
  input.predictions[0].lockSHA256=source.lockSHA256;
  input.expectedPredictionsSHA256=bandEvidenceSHA256(input.predictions);
  const report=compareBandDeclarations(input);
  assert.equal(report.paired,12);
  assert.deepEqual(report.materials[0].rows[1].exclusions,['duplicate-source-point']);
  assert.deepEqual(report.materials[0].byBand.map(b=>b.statistics.states),[12,12]);
  assert.equal(report.materials[0].rows[1].errorsEV,null);
});

replay('rejects changed phase, axis, calculation, duplicate and reference reuse before pairing',()=>{
  for (const change of [
    p=>p.materialId='mp-149',p=>p.states.energyReferenceId='other',p=>p.states.energyUnit='Ha',
    p=>p.states.bandOrderSHA256=mockHash('reordered'),p=>p.states.spinOrbit=true,
    p=>p.states.functional='other',p=>p.states.orderedSitesSHA256=mockHash('permutation'),
    p=>p.states.alignment='fitted',
    p=>p.runSHA256=mockHash('different'),p=>p.points.push(p.points[0]),
    p=>p.points[0].bandEnergiesEV.pop(),(p,r)=>p.fileSHA256=r.protocol.locks[0].fileSHA256,
    (p,r)=>r.expectedFreezeSHA256=mockHash('stale')
  ]) {
    const input=predictionControl();
    change(input.predictions[0],input.reference);
    input.expectedPredictionsSHA256=bandEvidenceSHA256(input.predictions);
    assert.throws(()=>compareBandDeclarations(input));
  }
});

function reseal(input) {
  const record=input.observations[0], lock=input.protocol.locks[0];
  lock.payloadSHA256=bandEvidenceSHA256({pointEnergies:record.pointEnergies,edgeEvidence:record.edgeEvidence});
  record.lockSHA256=bandEvidenceSHA256(lock);
  input.expectedFreezeSHA256=freezeBandReferenceProtocol(input.protocol).freezeSHA256;
}

replay('retains unsubmitted materials and performs no scoring even for complete synthetic arrays',async()=>{
  const input=control(),before=structuredClone(input);
  const value=preflightBandReference(input);
  assert.deepEqual(value.materials.map(m=>m.reviewable),[13,0,0]);
  assert.equal(value.withheld,26);
  assert.equal(value.scoreComputed,false);
  assert.equal(value.sourceVerified,false);
  assert.equal(value.independentValidation,false);
  assert.equal(value.comparisonEligible,false);
  assert.deepEqual(value.comparisonEligibilityReasons,
    ['prediction-records-not-submitted','independent-search-provenance-unverified']);
  assert.deepEqual((await wire({operation:'preflight',request:input})).value,value);
  assert.deepEqual(input,before);
  const mapped=control();
  mapped.protocol.locks[0].axes=[2,-1,3];
  // Express the fixture in the file frame before applying the signed row map.
  for (const row of mapped.observations[0].pointEnergies) {
    const x=row.fractionalReciprocal[0];
    row.fractionalReciprocal[0]=x===-0.5 ? -0.5 : -x;
  }
  mapped.observations[0].pointEnergies.pop();
  reseal(mapped);
  const report=preflightBandReference(mapped);
  assert.equal(report.reviewable,12);
  assert.equal(report.materials[0].rows.find(r=>r.status==='withheld').requestId,'JVASP-1002@0,0,-0.5');
});

replay('detects post-freeze method, basis, spin, map, tolerances, origin and reference mutations',()=>{
  for(const mutate of [l=>l.tolerances.maeEV++,l=>l.methodSHA256=mockHash('different'),l=>l.axes=[2,-1,3],
    l=>l.sitePermutation.reverse(),l=>l.energyReferenceId='other',l=>l.spinOrbit=true,l=>l.precisionEV=0.5,
    l=>l.bandOrderSHA256=mockHash('other'),l=>l.rightsSHA256=mockHash('other')]) {
    const state=control();
    mutate(state.protocol.locks[0]);
    const result=preflightBandReference(state);
    assert.equal(result.commitmentMatches,false);
    assert.equal(result.withheld,39);
  }
  for(const mutate of [l=>l.alignment='fit-test-mean',l=>l.axes=[1,1,3],l=>l.sitePermutation=[1,1],
    l=>l.firstBand=-1,l=>l.functional='PBE',l=>delete l.rightsSHA256,l=>l.geometrySHA256=mockHash('other'),
    l=>l.tolerances.rmseEV=-1,l=>l.tolerances.directGapEV=Infinity]) {
    const state=control();
    mutate(state.protocol.locks[0]);
    assert.throws(()=>freezeBandReferenceProtocol(state.protocol));
  }
  const leaked=control();
  leaked.observations[0].pointEnergies[0].bandEnergiesEV[0]=-2;
  const result=preflightBandReference(leaked);
  assert.ok(result.materials[0].reasons.includes('reference-payload-mismatch'));
  assert.equal(result.reviewable,0);
});

replay('withholds exactly the affected cell for local gaps and refuses ambiguous duplicate mappings',()=>{
  const state=control();
  const points=state.observations[0].pointEnergies;
  points[1].bandEnergiesEV=[0];
  points[2].bandEnergiesEV=[0,null];
  points.push(structuredClone(points[3]));
  reseal(state);
  const result=preflightBandReference(state);
  assert.equal(result.reviewable,10);
  const rows=result.materials[0].rows;
  assert.deepEqual(rows[1].exclusions,['band-window-size-mismatch']);
  assert.deepEqual(rows[2].exclusions,['invalid-state-values']);
  assert.deepEqual(rows[3].exclusions,['duplicate-source-point']);
  assert.throws(()=>preflightBandReference({...state,observations:[...state.observations,
    {...state.observations[0],materialId:'jvasp-1002'}]}));
  assert.throws(()=>preflightBandReference({...state,observations:[{...state.observations[0],materialId:'JVASP-7577'}]}));
});

replay('never treats the grid as automatic extrema and rejects changed energy and spin axes',()=>{
  for (const mutate of [r=>r.edgeEvidence=null,r=>delete r.edgeEvidence.searchEvidence,
    r=>r.edgeEvidence.searchEvidence[1].bandEnergiesEV=[-1],
    r=>r.edgeEvidence.searchEvidence.push(structuredClone(r.edgeEvidence.searchEvidence[0])),
    r=>r.edgeEvidence.valenceMaximum.energyEV=-3,
    r=>r.edgeEvidence.conductionMinimum.spin='different',r=>r.edgeEvidence.valenceMaximum.bandIndex=8,
    r=>r.states.energyUnit='meV',r=>r.states.spinOrbit=true,r=>r.states.energyReferenceId='fit',
    r=>r.states.methodSHA256=mockHash('m'),r=>r.states.firstBand=0,
    r=>r.pointEnergies[0].fractionalReciprocal=[0.5,0,0]]) {
    const state=control();
    mutate(state.observations[0]);
    reseal(state);
    assert.equal(preflightBandReference(state).reviewable,0);
  }
});

replay('keeps complete 39-point coverage separate from search-backed comparison readiness',()=>{
  const input=control();
  const baseline=preflightBandReference(input);
  assert.equal(baseline.observedPoints,13);
  assert.equal(baseline.reviewable,13);
  assert.equal(baseline.scoreComputed,false);
  assert.equal(baseline.comparisonEligible,false);
  delete input.observations[0].edgeEvidence.searchEvidence;
  reseal(input);
  const missingSearch=preflightBandReference(input);
  assert.equal(missingSearch.observedPoints,13);
  assert.equal(missingSearch.reviewable,0);
  assert.ok(missingSearch.materials[0].reasons.includes('missing-extrema-search-evidence'));
  assert.equal(missingSearch.scoreComputed,false);
  const emptyReport=preflightBandReference({protocol:empty(),observations:[],expectedFreezeSHA256:
    freezeBandReferenceProtocol(empty()).freezeSHA256});
  assert.deepEqual([emptyReport.requested,emptyReport.observedPoints,emptyReport.reviewable,emptyReport.withheld],[39,0,0,39]);
});

replay('a sampled energy can contradict an independently supplied extremum away from its location',async()=>{
  for (const [name,index,value] of [['valenceMaximum',0,-0.75],['conductionMinimum',1,1.5]]) {
    const input=control(), record=input.observations[0];
    reseal(input);
    assert.equal(preflightBandReference(input).reviewable,13);
    record.pointEnergies.at(-1).bandEnergiesEV[index]=value;
    reseal(input);
    const result=preflightBandReference(input);
    assert.equal(result.reviewable,0);
    assert.equal(result.observedPoints,13);
    assert.deepEqual(result.materials[0].reasons,['edge-bound-conflict-'+name]);
    assert.deepEqual((await wire({operation:'preflight',request:input})).value,result);
  }
});

replay('off-grid search vectors can disprove declared extrema in either direction',()=>{
  for (const [name,index,value] of [['valenceMaximum',0,0.5],['conductionMinimum',1,1.5]]) {
    const input=control(), record=input.observations[0];
    record.edgeEvidence.searchEvidence[1].bandEnergiesEV[index]=value;
    reseal(input);
    const result=preflightBandReference(input);
    assert.equal(result.observedPoints,13);
    assert.equal(result.reviewable,0);
    assert.ok(result.materials[0].reasons.includes('edge-bound-conflict-'+name));
    assert.equal(result.comparisonEligible,false);
    assert.equal(result.scoreComputed,false);
  }
});

replay('rejects reused files, selected identities and the same composition across all training roles',()=>{
  for (const role of ['fit','model-selection','tolerance-selection']) {
    for(const patch of [{id:'jvasp-1002'},{id:'JVASP-7577'},{id:'JVASP-104'},{id:'MP-149'},
      {atomCounts:{Si:2}},{atomCounts:{C:4}},{atomCounts:{Ti:2,O:4}},{fileSHA256:mockHash('fileSHA256')}]) {
      const input=control();
      input.protocol.split.records.push({id:'other',atomCounts:{Na:1,Cl:1},role,fileSHA256:mockHash('training'),...patch});
      reseal(input);
      assert.equal(preflightBandReference(input).reviewable,0);
    }
  }
  const x=control();
  x.protocol.split.records.push({id:'other',atomCounts:{Na:1,Cl:1},role:'fit',fileSHA256:mockHash('training')});
  reseal(x);
  assert.equal(preflightBandReference(x).reviewable,13);
});

replay('rejects a held-out canonical energy payload digest in every declared split role',()=>{
  for (const role of ['fit','model-selection','tolerance-selection']) {
    const input=control(), lock=input.protocol.locks[0];
    input.protocol.split.records.push({id:'renamed-unrelated-material',atomCounts:{Na:1,Cl:1},role,
      fileSHA256:lock.payloadSHA256});
    reseal(input);
    const result=preflightBandReference(input);
    assert.equal(result.reviewable,0);
    assert.ok(result.materials[0].reasons.includes('held-out-payload-leak'));
    assert.equal(result.scoreComputed,false);
    assert.equal(result.comparisonEligible,false);
  }
  const unrelated=control();
  unrelated.protocol.split.records.push({id:'unrelated-material',atomCounts:{Na:1,Cl:1},role:'fit',
    fileSHA256:mockHash('unrelated-payload')});
  reseal(unrelated);
  const result=preflightBandReference(unrelated);
  assert.equal(result.reviewable,13);
  assert.ok(!result.materials[0].reasons.includes('held-out-payload-leak'));
  assert.equal(result.scoreComputed,false);
  assert.equal(result.comparisonEligible,false);
});

test('wire rejects malformed bodies, cancellation and resource overflow',async()=>{
  const x={protocol:empty()};
  assert.equal((await wire({operation:'preflight',request:x},AbortSignal.abort())).error.code,'CANCELLED');
  assert.equal((await wire({operation:'score',request:x})).ok,false);
  assert.equal(JSON.parse(await dispatchPeriodicBandReferenceAgent(' '.repeat(1048577))).error.code,'RESOURCE_LIMIT');
  assert.equal((await wire({operation:'freeze',protocol:{...x.protocol,split:{records:[]}}})).ok,false);
});

test('synthetic grid keeps 39 exact requests apart from an unregistered comparison source',()=>{
  const trial=localDeclaration();
  const controls=[...trial.cases,{id:'mock-unbound',retainedStructureId:'unbound'}]
    .map(entry=>({materialId:entry.id,structureId:entry.retainedStructureId,
      functional:'synthetic-only',rightsStatus:'unknown',transformStatus:'unknown',
      pointEnergies:[],scalarGapEV:null,edgeEvidence:null}));
  const report=analyzeBandReferenceCoverage(trial,controls);
  assert.equal(report.materialCount,3);
  assert.equal(report.requestedPointCount,13);
  assert.equal(report.rows.length,52);
  assert(report.rows.every(row=>row.status==='withheld' && !row.scoreComputed));
  assert.equal(report.rows.slice(39).filter(row=>row.materialId==='mock-unbound').length,13);
  assert(report.rows.slice(0,39).every(row=>row.materialId!=='mock-unbound'));
  assert.equal(report.scoreComputed,false);
  assert.throws(()=>analyzeBandReferenceCoverage(trial,[...controls,controls[0]]));
  const repeated=localDeclaration();
  repeated.sampling.fractionalPoints[12]=repeated.sampling.fractionalPoints[0];
  assert.throws(()=>analyzeBandReferenceCoverage(repeated,[]));
});

test('the integrity guard rejects a one-byte edit before parsing',()=>{
  const bytes=Buffer.from('synthetic');
  const pin='b3cc0475bb78a5026098858e9889acf666d31062d513d303314eca31d36e72f2';
  assert.equal(pinnedBytes(bytes,pin),'synthetic');
  bytes[1]^=1;
  assert.throws(()=>pinnedBytes(bytes,pin),/archive bytes changed/);
});
