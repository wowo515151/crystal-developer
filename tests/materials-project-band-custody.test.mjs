import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {inspectMaterialsProjectBandCustodyPair,inspectMaterialsProjectBandsWithCustody}
  from '../packages/sdk/src/materials-project-band-custody.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
function fixture(projected=true,mapped=false) {
  const data={schema:'mp-projected-band-slice@1',materialId:'mp-149',taskId:'mp-987654321',
    structureSHA256:sha('structure'),methodSHA256:sha('method record'),sourceSHA256:sha('source record'),
    rightsSHA256:sha('rights record'),sampling:'line',spin:'nonpolarized',
    coordinateConvention:'fractional-reciprocal-includes-2pi',energyUnit:'eV',energyZero:'synthetic-zero',
    siteIds:projected?['site-1','site-2']:['site-1'],orbitals:projected?['s','px']:null,kpoints:[[0,0,0]],bands:{1:[[1]]},
    projections:projected?{1:[[[[0.25,0.75],[0.1,0.9]]]]}:null,
    ...((projected||mapped)?{sourceIndices:{bands:[0],kpoints:[0],sites:projected?[4,9]:[4],orbitals:projected?[0,3]:null},
      ...(projected?{projectorDefinition:'synthetic projection basis'}:{})}:{})};
  const sourceText=JSON.stringify(data), expected={materialId:data.materialId,taskId:data.taskId,
    structureSHA256:data.structureSHA256,exportSHA256:sha(sourceText),sourceSHA256:sha('source record'),
    methodSHA256:sha('method record'),rightsSHA256:sha('rights record')};
  if(projected||mapped) expected.sourcePoint={spin:'nonpolarized',sampling:'line',bandIndex:0,kIndex:0,kFractional:[0,0,0],energyEV:1,energyZero:'synthetic-zero'};
  if(projected) {
    expected.sourceChecks=[{siteId:'site-1',orbital:'s',siteIndex:0,orbitalIndex:0,sourceSiteIndex:4,sourceOrbitalIndex:0,energyEV:1,rawValue:0.25},{siteId:'site-2',orbital:'s',siteIndex:1,orbitalIndex:0,sourceSiteIndex:9,sourceOrbitalIndex:0,energyEV:1,rawValue:0.75}];
    expected.projectorDefinition=data.projectorDefinition;
  }
  return {expected,selection:{spin:'nonpolarized',bandIndex:0,kIndex:0,siteId:projected?'site-1':null,orbital:projected?'s':null},sourceText,sourceRecordText:'source record',methodRecordText:'method record',rightsRecordText:'rights record'};
}
test('a group with missing members cannot acquire a total or disclose raw weights in the custody receipt',async()=>{
  const request=fixture();
  request.expected.sourceGroup={groupId:'doublet',spin:'nonpolarized',kIndex:0,siteIndex:4,orbitalIndex:0,
    multiplicity:2,members:[{bandIndex:0,energyEV:1,rawValue:0.25},{bandIndex:1,energyEV:1,rawValue:0.35}]};
  const result=await inspectMaterialsProjectBandsWithCustody(request);
  assert.equal(result.groupReview,'withheld');
  assert.equal(result.sourceVerified,false);
  assert.doesNotMatch(JSON.stringify(result),/doublet|0\.25|0\.35|members|rawSum/);
});

test('custody binds exact records and returns a minimal full-control receipt',async()=>{
  const result=await inspectMaterialsProjectBandsWithCustody(fixture());
  assert.equal(result.status,'full-raw-control');assert.equal(result.custody.sourceSHA256,sha('source record'));
  assert.equal(result.originalPoint,'matched');assert.equal(result.sourceVerified,false);
  assert.deepEqual(result.sourcePosition,{spin:'nonpolarized',bandIndex:0,kIndex:0});
  assert.equal(result.rightsVerified,false);assert.equal(result.modelAdmissionCount,0);
  assert.equal('sourceRecordText' in result,false);assert.equal('rawValue' in result,false);assert.equal(JSON.stringify(result).includes('source record'),false);
});
test('SDK accepts a saved inspection receipt and rejects a changed selection or receipt digest',async()=>{
  const request=fixture();
  const baseline=await inspectMaterialsProjectBandsWithCustody(request);
  const saved={...request,expected:{...request.expected,inspectionSHA256:baseline.inspectionSHA256}};
  assert.equal((await inspectMaterialsProjectBandsWithCustody(saved)).inspectionSHA256,baseline.inspectionSHA256);
  const tampered={...saved,selection:{...saved.selection,siteId:'site-2'}};
  await assert.rejects(inspectMaterialsProjectBandsWithCustody(tampered),{code:'STALE_SELECTION'});
  const badDigest={...saved,expected:{...saved.expected,inspectionSHA256:sha('different inspection')}};
  await assert.rejects(inspectMaterialsProjectBandsWithCustody(badDigest),{code:'STALE_SELECTION'});
  const sibling=fixture();
  const pair=await inspectMaterialsProjectBandCustodyPair([saved,tampered]);
  assert.deepEqual(pair.phases.map(phase=>phase.status),['inspected','unavailable']);
  assert.equal(pair.pointAgreement,null);
  assert.equal(pair.projectionAgreement,null);
  assert.equal(pair.phases[0].value.inspectionSHA256,baseline.inspectionSHA256);
  assert.equal(pair.phases[1].code,'STALE_SELECTION');
  const both=await inspectMaterialsProjectBandCustodyPair([saved,sibling]);
  assert.deepEqual(both.phases.map(phase=>phase.status),['inspected','inspected']);
});
test('square custody requires a witness that distinguishes the site and orbital axes', async () => {
  const request = fixture();
  const data = JSON.parse(request.sourceText);
  const table = data.projections[1][0][0];
  const repin = () => {
    request.sourceText = JSON.stringify(data);
    request.expected.exportSHA256 = sha(request.sourceText);
  };
  const second = request.expected.sourceChecks[1];
  // Two distinct diagonal entries still agree after a transpose.
  request.expected.sourceChecks[1] = {
    ...second, orbital:'px', orbitalIndex:1, sourceOrbitalIndex:3, rawValue:0.9
  };
  await assert.rejects(inspectMaterialsProjectBandsWithCustody(request), {code:'VALIDATION_FAILED'});
  request.expected.sourceChecks[1] = second;
  [table[0][1], table[1][0]] = [table[1][0], table[0][1]];
  repin();
  await assert.rejects(inspectMaterialsProjectBandsWithCustody(request), {code:'STALE_SELECTION'});
  // An off-diagonal position alone cannot distinguish symmetric weights.
  table[0][1] = table[1][0] = second.rawValue;
  repin();
  await assert.rejects(inspectMaterialsProjectBandsWithCustody(request), {code:'VALIDATION_FAILED'});
});

test('custody is EOL-sensitive and rejects each record mismatch',async()=>{
  for(const field of ['sourceRecordText','methodRecordText','rightsRecordText']){const f=fixture();f[field]+='\r\n';await assert.rejects(inspectMaterialsProjectBandsWithCustody(f),e=>e.code==='STALE_SELECTION');}
});
test('energy-only is explicit and does not claim raw projection control',async()=>{
  const result=await inspectMaterialsProjectBandsWithCustody(fixture(false));
  assert.equal(result.status,'energy-only');assert.equal(result.projection,'unavailable-not-supplied');
  assert.equal(result.originalPoint,'unavailable-not-supplied');
  const mapped=await inspectMaterialsProjectBandsWithCustody(fixture(false,true));
  assert.equal(mapped.originalPoint,'matched');assert.equal(mapped.status,'energy-only');
  assert.deepEqual(mapped.sourcePosition,{spin:'nonpolarized',bandIndex:0,kIndex:0});
});

test('full raw custody requires an independent original point and nonblank exact records',async()=>{
  const noPoint=fixture();delete noPoint.expected.sourcePoint;
  await assert.rejects(inspectMaterialsProjectBandsWithCustody(noPoint),e=>e.code==='STALE_SELECTION');
  for(const value of ['', '   ', '\t\r\n']) {
    const f=fixture();
    for(const field of ['sourceRecordText','methodRecordText','rightsRecordText']) {
      f[field]=value;f.expected[field.replace('RecordText','SHA256')]=sha(value);
    }
    await assert.rejects(inspectMaterialsProjectBandsWithCustody(f),e=>e.code==='VALIDATION_FAILED');
  }
});
test('bounds, cancellation, and caller mutation are handled before receipt return',async()=>{
  const f=fixture(),pending=inspectMaterialsProjectBandsWithCustody(f);f.sourceRecordText='mutated';
  assert.equal((await pending).status,'full-raw-control');
  await assert.rejects(inspectMaterialsProjectBandsWithCustody(fixture(),AbortSignal.abort('secret')),e=>e.code==='CANCELLED');
  const big=fixture();big.sourceRecordText='x'.repeat(1048577);
  await assert.rejects(inspectMaterialsProjectBandsWithCustody(big),e=>e.code==='RESOURCE_LIMIT');
});

test('SDK custody pair compares raw requests and keeps sameSelection local to its selectors',async()=>{
  const first=fixture(),second=fixture();
  const source=JSON.parse(second.sourceText);source.projectorDefinition='different synthetic basis';
  second.sourceText=JSON.stringify(source);second.expected.exportSHA256=sha(second.sourceText);
  second.expected.projectorDefinition=source.projectorDefinition;
  const pair=await inspectMaterialsProjectBandCustodyPair([first,second]);
  assert.deepEqual(pair.phases.map(phase=>phase.status),['inspected','inspected']);
  assert.equal(pair.reuse.sameInspection,false);assert.equal(pair.reuse.sameSelection,true);
  assert.deepEqual(pair.pointAgreement,{status:'consistent',conflicts:[]});
  assert.deepEqual(pair.projectionAgreement,{status:'different-projector',compared:0,conflicts:0});
  assert.equal(pair.reuse.sameMappedOccurrence,true);
  assert.equal(pair.phases[0].value.rightsVerified,false);assert.equal(pair.phases[1].value.modelAdmissionCount,0);
});

test('same source occurrence exposes conflicting point claims without returning scientific values',async()=>{
  const first=fixture(),second=fixture(false,true);
  const data=JSON.parse(second.sourceText);
  data.bands[1][0][0]=7;
  data.kpoints[0]=[0.25,0,0];
  data.energyZero='another-synthetic-origin';
  data.sampling='uniform';
  second.sourceText=JSON.stringify(data);
  second.expected.exportSHA256=sha(second.sourceText);
  Object.assign(second.expected.sourcePoint,{energyEV:7,kFractional:data.kpoints[0],energyZero:data.energyZero,sampling:data.sampling});
  const pair=await inspectMaterialsProjectBandCustodyPair([first,second]);
  assert.equal(pair.reuse.sameMappedOccurrence,true);
  assert.deepEqual(pair.pointAgreement,{status:'conflict',conflicts:['sampling','energyZero','energyEV','kFractional']});
  assert.deepEqual(pair.phases.map(row=>row.status),['inspected','inspected']);
  assert.ok(!JSON.stringify(pair).includes(data.energyZero));
  data.sourceIndices.kpoints=[17];
  second.expected.sourcePoint.kIndex=17;
  second.sourceText=JSON.stringify(data);
  second.expected.exportSHA256=sha(second.sourceText);
  const other=await inspectMaterialsProjectBandCustodyPair([first,second]);
  assert.equal(other.reuse.sameMappedOccurrence,false);
  assert.equal(other.pointAgreement,null);
});

test('pair aligns raw controls by original site and orbital even when both local axes reverse',async()=>{
  const first=fixture(),second=fixture();
  const data=JSON.parse(second.sourceText);
  for(const axis of [data.siteIds,data.orbitals,data.sourceIndices.sites,data.sourceIndices.orbitals]) axis.reverse();
  data.projections[1][0][0]=[[0.9,0.1],[0.75,0.25]];
  second.expected.sourceChecks.reverse();
  for(const row of second.expected.sourceChecks) {
    row.siteIndex=1-row.siteIndex;
    row.orbitalIndex=1;
  }
  async function compare() {
    second.sourceText=JSON.stringify(data);
    second.expected.exportSHA256=sha(second.sourceText);
    return (await inspectMaterialsProjectBandCustodyPair([first,second])).projectionAgreement;
  }
  // Both controls use s. A conflicting px entry must still prevent agreement.
  data.projections[1][0][0][0][0]=0.6;
  assert.deepEqual(await compare(),{status:'conflict',compared:4,conflicts:1});
  data.projections[1][0][0][0][0]=0.9;
  assert.deepEqual(await compare(),{status:'consistent',compared:4,conflicts:0});
  data.projections[1][0][0][1][0]=second.expected.sourceChecks[0].rawValue=0.82;
  assert.deepEqual(await compare(),{status:'conflict',compared:4,conflicts:1});
  data.sourceIndices.sites[0]=second.expected.sourceChecks[0].sourceSiteIndex=27;
  assert.deepEqual(await compare(),{status:'consistent',compared:2,conflicts:0});
  // The s controls no longer overlap, but the px entry still does.
  data.sourceIndices.orbitals[1]=5;
  for(const row of second.expected.sourceChecks) row.sourceOrbitalIndex=5;
  assert.deepEqual(await compare(),{status:'consistent',compared:1,conflicts:0});
  data.orbitals[0]='py';
  assert.deepEqual(await compare(),{status:'conflict',compared:1,conflicts:1});
  data.sourceIndices.orbitals[0]=8;
  assert.deepEqual(await compare(),{status:'no-overlap',compared:0,conflicts:0});
  second.methodRecordText='separate synthetic method';
  data.methodSHA256=second.expected.methodSHA256=sha(second.methodRecordText);
  assert.deepEqual(await compare(),{status:'different-method',compared:0,conflicts:0});
});

test('SDK custody pair snapshots both requests before the first digest',async()=>{
  const first=fixture(),second=fixture();
  const pending=inspectMaterialsProjectBandCustodyPair([first,second]);
  second.sourceText='changed after pair invocation';
  second.selection.kIndex=8;
  const pair=await pending;
  assert.deepEqual(pair.phases.map(phase=>phase.status),['inspected','inspected']);
  assert.equal(pair.reuse.sameInspection,true);assert.equal(pair.reuse.sameSelection,true);
  assert.deepEqual(pair.projectionAgreement,{status:'consistent',compared:4,conflicts:0});
  assert.equal(pair.reuse.sameMappedOccurrence,true);
});
