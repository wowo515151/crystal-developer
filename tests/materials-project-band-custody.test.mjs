import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {inspectMaterialsProjectBandsWithCustody} from '../packages/sdk/src/materials-project-band-custody.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
function fixture(projected=true) {
  const data={schema:'mp-projected-band-slice@1',materialId:'mp-149',taskId:'mp-987654321',
    structureSHA256:sha('structure'),methodSHA256:sha('method record'),sourceSHA256:sha('source record'),
    rightsSHA256:sha('rights record'),sampling:'line',spin:'nonpolarized',
    coordinateConvention:'fractional-reciprocal-includes-2pi',energyUnit:'eV',energyZero:'synthetic-zero',
    siteIds:projected?['site-1','site-2']:['site-1'],orbitals:projected?['s','px']:null,kpoints:[[0,0,0]],bands:{1:[[1]]},
    projections:projected?{1:[[[[0.25,0.75],[0.1,0.9]]]]}:null,
    ...(projected?{sourceIndices:{bands:[0],kpoints:[0],sites:[4,9],orbitals:[0,3]},projectorDefinition:'synthetic projection basis'}:{})};
  const sourceText=JSON.stringify(data), expected={materialId:data.materialId,taskId:data.taskId,
    structureSHA256:data.structureSHA256,exportSHA256:sha(sourceText),sourceSHA256:sha('source record'),
    methodSHA256:sha('method record'),rightsSHA256:sha('rights record')};
  if(projected){expected.sourcePoint={spin:'nonpolarized',sampling:'line',bandIndex:0,kIndex:0,kFractional:[0,0,0],energyEV:1,energyZero:'synthetic-zero'};
    expected.sourceChecks=[{siteId:'site-1',orbital:'s',siteIndex:0,orbitalIndex:0,sourceSiteIndex:4,sourceOrbitalIndex:0,energyEV:1,rawValue:0.25},{siteId:'site-2',orbital:'px',siteIndex:1,orbitalIndex:1,sourceSiteIndex:9,sourceOrbitalIndex:3,energyEV:1,rawValue:0.9}];expected.projectorDefinition=data.projectorDefinition;}
  return {expected,selection:{spin:'nonpolarized',bandIndex:0,kIndex:0,siteId:projected?'site-1':null,orbital:projected?'s':null},sourceText,sourceRecordText:'source record',methodRecordText:'method record',rightsRecordText:'rights record'};
}
test('custody binds exact records and returns a minimal full-control receipt',async()=>{
  const result=await inspectMaterialsProjectBandsWithCustody(fixture());
  assert.equal(result.status,'full-raw-control');assert.equal(result.custody.sourceSHA256,sha('source record'));
  assert.equal('sourceRecordText' in result,false);assert.equal('rawValue' in result,false);assert.equal(JSON.stringify(result).includes('source record'),false);
});
test('custody is EOL-sensitive and rejects each record mismatch',async()=>{
  for(const field of ['sourceRecordText','methodRecordText','rightsRecordText']){const f=fixture();f[field]+='\r\n';await assert.rejects(inspectMaterialsProjectBandsWithCustody(f),e=>e.code==='STALE_SELECTION');}
});
test('energy-only is explicit and does not claim raw projection control',async()=>{
  const result=await inspectMaterialsProjectBandsWithCustody(fixture(false));
  assert.equal(result.status,'energy-only');assert.equal(result.projection,'unavailable-not-supplied');
});
test('bounds, cancellation, and caller mutation are handled before receipt return',async()=>{
  const f=fixture(),pending=inspectMaterialsProjectBandsWithCustody(f);f.sourceRecordText='mutated';
  assert.equal((await pending).status,'full-raw-control');
  await assert.rejects(inspectMaterialsProjectBandsWithCustody(fixture(),AbortSignal.abort('secret')),e=>e.code==='CANCELLED');
  const big=fixture();big.sourceRecordText='x'.repeat(1048577);
  await assert.rejects(inspectMaterialsProjectBandsWithCustody(big),e=>e.code==='RESOURCE_LIMIT');
});
