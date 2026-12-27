import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replay, readDeclaration, localDeclaration } from './reference-declaration-controls.mjs';
import { bandEvidenceSHA256, freezeBandReferenceProtocol, preflightBandReference,
  dispatchPeriodicBandReferenceAgent } from '../packages/sdk/src/periodic-reference-freeze.mjs';

const manifestText=readDeclaration();
const manifest=JSON.parse(manifestText);
const mock=(materialId,label)=>bandEvidenceSHA256({fixtureOnly:true,materialId,label});
const contract=JSON.parse(readFileSync(new URL('../docs/native-evidence-contracts.json',import.meta.url),'utf8'));

async function wire(operation,input) {
  const method=contract.methods.find(row=>row.operation===operation).method;
  const argument=operation==='freeze'?{operation,protocol:input}:{operation,request:input};
  const envelope={requestId:'synthetic1',protocolVersion:1,method,arguments:[argument]};
  const reply=JSON.parse(await dispatchPeriodicBandReferenceAgent(JSON.stringify(envelope)));
  assert.equal(reply.protocolVersion,1);
  assert.equal(reply.method,method);
  assert.equal(reply.requestId,'synthetic1');
  assert.equal(reply.ok,true,reply.error?.code);
  return reply.value;
}

function syntheticStudy() {
  const protocol={manifestText,locks:[],split:{evidenceSHA256:mock('all','empty-synthetic-split'),records:[]}};
  const requested=freezeBandReferenceProtocol(protocol).materials;
  const observations=[];
  for(const [i,entry] of requested.entries()) {
    const {materialId,structureId,geometrySHA256}=entry;
    const registered=manifest.cases.find(row=>row.id===materialId);
    const pointEnergies=manifest.sampling.fractionalPoints.map(({fractionalReciprocal})=>({
      fractionalReciprocal:[...fractionalReciprocal],bandEnergiesEV:[-2-i,4+i]
    }));
    const edgeEvidence={
      valenceMaximum:{fractionalReciprocal:[0,0,0],bandIndex:4,spin:'fixture-spin',energyEV:-2-i},
      conductionMinimum:{fractionalReciprocal:[.25,0,0],bandIndex:5,spin:'fixture-spin',energyEV:4+i},
      // Separate, independently declared search observations at the centre and
      // edge. These synthetic rows exercise the reader only; they are not
      // copied from the frozen point records or represented as sourced data.
      searchEvidence:[
        {fractionalReciprocal:[0,0,0],bandEnergiesEV:[-2-i,4+i]},
        {fractionalReciprocal:[.25,0,0],bandEnergiesEV:[-2-i,4+i]}
      ]
    };
    const lock={materialId,structureId,geometrySHA256,axes:[1,2,3],
      sitePermutation:Array.from({length:registered.retainedSites},(_,n)=>n),
      functional:manifest.referenceBasis.functional,spin:'fixture-spin',spinOrbit:false,firstBand:4,lastBand:5,
      energyReferenceId:'fixture-zero-'+i,alignment:'common-source-zero-eV',precisionEV:1e-4,
      tolerances:{absoluteSignedMeanEV:.1,maeEV:.2,rmseEV:.25,maxAbsoluteEV:.3,
        edgeLocationFractional:.01,directGapEV:.2,indirectGapEV:.2},
      payloadSHA256:bandEvidenceSHA256({pointEnergies,edgeEvidence})};
    for (const key of ['fileSHA256','rightsSHA256','sourceCellSHA256','transformEvidenceSHA256','orderedSitesSHA256',
      'bandOrderSHA256','methodSHA256','potentialSHA256','precisionEvidenceSHA256','toleranceEvidenceSHA256'])
      lock[key]=mock(materialId,key);
    protocol.locks.push(lock);
    const {fileSHA256,bandOrderSHA256,energyReferenceId,firstBand,lastBand,methodSHA256,sourceCellSHA256,spin,spinOrbit}=lock;
    const states={fileSHA256,bandOrderSHA256,energyReferenceId,firstBand,lastBand,methodSHA256,sourceCellSHA256,spin,spinOrbit,energyUnit:'eV'};
    // These tokens exercise the declarations branch in memory and attest to no source or grant.
    observations.push({materialId,structureId,functional:lock.functional,transformStatus:'verified',rightsStatus:'verified',
      pointEnergies,edgeEvidence,scalarGapEV:null,states,lockSHA256:bandEvidenceSHA256(lock)});
  }
  const expectedFreezeSHA256=freezeBandReferenceProtocol(protocol).freezeSHA256;
  return {protocol,expectedFreezeSHA256,observations};
}

async function parity(input) {
  const original=structuredClone(input);
  const report=preflightBandReference(input);
  assert.deepEqual(await wire('preflight',input),report);
  assert.deepEqual(input,original);
  assert.equal(report.requested,39);
  assert.equal(report.comparator.requested,13);
  assert.equal(report.comparator.includedInStudy,false);
  assert(report.comparator.rows.every(row=>row.status==='withheld'));
  for (const key of ['scoreComputed','sourceVerified','alignmentFit','independentValidation'])assert.equal(report[key],false);
  assert.equal(report.modelAdmissionCount,0);
  return report;
}

replay('freeze accepts three independent declared locks; preflight preserves 39 distinct requested identities and 13 separate controls',async()=>{
  const data=syntheticStudy();
  for (const observation of data.observations) {
    assert.equal(observation.edgeEvidence.searchEvidence.length,2);
    for (const search of observation.edgeEvidence.searchEvidence)
      assert(!observation.pointEnergies.some(point=>point===search));
  }
  const frozen=freezeBandReferenceProtocol(data.protocol);
  assert.deepEqual(await wire('freeze',data.protocol),frozen);
  assert.equal(frozen.freezeSHA256,data.expectedFreezeSHA256);
  const report=await parity(data);
  assert.equal(report.commitmentMatches,true);
  assert.equal(report.observedPoints,39);
  assert.equal(report.reviewable,39,JSON.stringify(report.materials.map(r=>r.reasons)));
  assert.equal(report.withheld,0);
  assert.equal(report.comparator.received,false);
  const points=report.materials.flatMap((entry,index)=>{
    assert.equal(entry.materialId,manifest.cases[index].id);
    assert.equal(entry.reviewable,13);
    assert(entry.rows.every(row=>row.status==='supplied-for-review'));
    return entry.rows;
  });
  assert.equal(new Set(points.map(row=>row.requestId)).size,39);
  assert.equal(new Set([...points,...report.comparator.rows].map(row=>row.requestId)).size,52);
});

replay('missing independent centre-edge search records withhold all 39 slots over native and wire',async()=>{
  const data=syntheticStudy();
  for (const [index,observation] of data.observations.entries()) {
    delete observation.edgeEvidence.searchEvidence;
    data.protocol.locks[index].payloadSHA256=bandEvidenceSHA256({
      pointEnergies:observation.pointEnergies,edgeEvidence:observation.edgeEvidence
    });
    observation.lockSHA256=bandEvidenceSHA256(data.protocol.locks[index]);
  }
  data.expectedFreezeSHA256=freezeBandReferenceProtocol(data.protocol).freezeSHA256;
  const report=await parity(data);
  assert.equal(report.observedPoints,39);
  assert.equal(report.reviewable,0);
  assert(report.materials.every(material=>material.reasons.includes('missing-extrema-search-evidence')));
});

replay('an extra comparator carrying copied synthetic declarations cannot enter any of the 39 slots',async()=>{
  const data=syntheticStudy();
  const before=await parity(data);
  const comparator=structuredClone(data.observations[0]);
  comparator.materialId=before.comparator.materialId;
  data.observations.push(comparator);
  const after=await parity(data);
  assert.equal(after.comparator.received,true);
  assert.equal(after.reviewable,39);
  assert.equal(after.observedPoints,before.observedPoints);
  assert.deepEqual(after.materials,before.materials);
  assert.deepEqual(after.comparator.rows,before.comparator.rows);
});

replay('swapping declarations across exact phases withholds both affected materials',async()=>{
  const input=syntheticStudy();
  const [first,second]=input.observations;
  [first.materialId,second.materialId]=[second.materialId,first.materialId];
  const result=await parity(input);
  assert.deepEqual(result.materials.map(r=>r.reviewable),[0,0,13]);
});

replay('a training-file leak blocks the declarations even after recomputing the commitment',async()=>{
  const input=syntheticStudy();
  input.protocol.split.records.push({id:'synthetic-fit',role:'fit',atomCounts:{Na:1,Cl:1},
    fileSHA256:input.protocol.locks[2].fileSHA256});
  input.expectedFreezeSHA256=freezeBandReferenceProtocol(input.protocol).freezeSHA256;
  const result=await parity(input);
  assert.equal(result.reviewable,0);
  assert(result.materials.every(m=>m.reasons.includes('held-out-identity-leak')));
});

replay('payload edits and stale protocol digests remain withheld after transport',async()=>{
  const input=syntheticStudy();
  input.observations[2].pointEnergies[1].bandEnergiesEV[0]-=.125;
  const result=await parity(input);
  assert.deepEqual(result.materials.map(r=>r.reviewable),[13,13,0]);
  assert(result.materials[2].reasons.includes('reference-payload-mismatch'));
  const tampered=syntheticStudy();
  tampered.protocol.locks[0].methodSHA256=mock('first','substitution');
  const stale=await parity(tampered);
  assert.equal(stale.commitmentMatches,false);
  assert.equal(stale.withheld,39);
});

test('unregistered fixture cannot activate either operation, even with consistent shape',async()=>{
  const protocol={manifestText:JSON.stringify(localDeclaration()),locks:[],split:null};
  const request={protocol,observations:[],expectedFreezeSHA256:mock('fixture','absent')};
  const prior=structuredClone(request);
  for(const [operation,call,arg] of [['freeze',freezeBandReferenceProtocol,{operation:'freeze',protocol}],
    ['preflight',preflightBandReference,{operation:'preflight',request}]]) {
    assert.throws(()=>call(operation==='freeze'?protocol:request),{code:'MANIFEST_MISMATCH'});
    const method=contract.methods.find(row=>row.operation===operation).method;
    const reply=JSON.parse(await dispatchPeriodicBandReferenceAgent(JSON.stringify({
      protocolVersion:1,requestId:'local1',method,arguments:[arg]})));
    assert.equal(reply.ok,false);
    assert.equal(reply.error.code,'MANIFEST_MISMATCH');
    assert(!Object.hasOwn(reply,'value'));
  }
  assert.deepEqual(request,prior);
});
