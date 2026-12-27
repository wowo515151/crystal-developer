import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { inspectMaterialsProjectBands as inspect, dispatchMaterialsProjectBandsAgent as dispatch }
  from '../packages/sdk/src/materials-project-bands.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
// Fabricated asymmetric array dimensions, values and task IDs. No provider records.
function make(change=()=>{}) {
  const data={schema:'mp-projected-band-slice@1', materialId:'mp-149',taskId:'mp-987654321',
    structureSHA256:sha('synthetic-cell'),methodSHA256:sha('synthetic-method'),
    sourceSHA256:sha('synthetic-source'),rightsSHA256:sha('test-only'),sampling:'line',
    spin:'nonpolarized',coordinateConvention:'fractional-reciprocal-includes-2pi',
    energyUnit:'eV',energyZero:'original-file-zero',siteIds:['site-1','site-2','site-3'],
    orbitals:['s','px'],kpoints:[[0,0,0],[0.5,0,0],[0,0,0]],bands:{1:[[-3,-2,-3],[2,4,2]]},
    projections:{1:Array.from({length:2},(_,b)=>Array.from({length:3},(_,k)=>
      [[0.25,0.5,0.75],[0.2,0.4,1+b+k/10]]))}};
  change(data);
  const sourceText=JSON.stringify(data);
  const {materialId,taskId,structureSHA256}=data;
  return {sourceText,expected:{materialId,taskId,structureSHA256,exportSHA256:sha(sourceText)},
    selection:{spin:'nonpolarized',bandIndex:1,kIndex:1,siteId:'site-3',orbital:'px'}};
}
const wire=(input,signal)=>dispatch(JSON.stringify({requestId:'test',protocolVersion:1,
  method:'catalogue.materials-project-bands',arguments:[input]}),signal).then(JSON.parse);

test('compares independent receipts even when the changed export has a fresh digest',async()=>{
  const receipts = {methodSHA256:sha('synthetic-method'),sourceSHA256:sha('synthetic-source'),
    rightsSHA256:sha('test-only')};
  const request = make();
  Object.assign(request.expected,receipts);
  assert.deepEqual((await wire(request)).value,await inspect(request));
  for (const key of Object.keys(receipts)) {
    const changed = make(data=>{ data[key]=sha('replacement'); });
    changed.expected[key]=receipts[key];
    await assert.rejects(inspect(changed),{code:'STALE_SELECTION'});
    assert.equal((await wire(changed)).error.code,'STALE_SELECTION');
    changed.expected[key]=null;
    assert.equal((await wire(changed)).error.code,'VALIDATION_FAILED');
  }
});

test('compares two source entries on equal-size orbital and site axes',async()=>{
  const makeSquare=transpose=>make(d=>{
    d.siteIds.pop();
    for(const band of d.projections[1]) for(const point of band) {
      for(const orbital of point) orbital.pop();
      if(transpose) [point[0][1],point[1][0]]=[point[1][0],point[0][1]];
    }
  });
  const request=makeSquare(false);
  request.selection.siteId='site-1';
  const rows=[
    {siteId:'site-1',orbital:'px',siteIndex:0,orbitalIndex:1,energyEV:4,rawValue:0.2},
    {siteId:'site-2',orbital:'s',siteIndex:1,orbitalIndex:0,energyEV:4,rawValue:0.5}
  ];
  request.expected.sourceChecks=rows;
  const result=await inspect(request);
  assert.deepEqual(result.matchedSourceChecks,rows);
  assert.deepEqual((await wire(request)).value,result);
  assert.equal(result.sourceVerified,false);
  const swapped=makeSquare(true);
  swapped.selection=request.selection;
  swapped.expected.sourceChecks=rows;
  await assert.rejects(inspect(swapped),{code:'STALE_SELECTION'});
  assert.equal((await wire(swapped)).error.code,'STALE_SELECTION');
  for(const changes of [[rows[0]], [rows[0],rows[0]], [rows[0],{...rows[1],energyEV:3}],
    [rows[0],{...rows[1],siteIndex:0}],null]) {
    request.expected.sourceChecks=changes;
    assert.equal((await wire(request)).ok,false);
  }
  request.expected.sourceChecks=rows;
  request.selection.orbital='s';
  assert.equal((await wire(request)).ok,false);
});

test('preserves the supplied band, k, orbital and ion axes without manufacturing probability',async()=>{
  const input=make(), output=await inspect(input);
  assert.deepEqual((await wire(input)).value,output);
  assert.deepEqual(output.projection,{siteIndex:2,orbitalIndex:1,rawValue:2.1});
  assert.equal(output.energyEV,4);
  assert.deepEqual(output.kFractional,[0.5,0,0]);
  assert.equal(output.omittedWeight,null);
  assert.equal(output.modelAdmissionCount,0);
  assert.equal(output.includedInJarvisReference,false);
  assert.equal(output.motionQualified,false);
  assert.equal(output.rightsVerified,false);
  input.selection.kIndex=2;
  assert.equal((await inspect(input)).projection.rawValue,2.2);
});

test('keeps material and task namespaces distinct across numeric and alphabetic identifiers',async()=>{
  for (const [materialId, taskId] of [['mp-149','aaahilze'],['mp-aaaaaaft','hilze'],['mp-hilze','mp-149']]) {
    const input=make(d=>Object.assign(d,{materialId,taskId}));
    const result=await inspect(input);
    assert.equal(result.identity.materialId,materialId);
    assert.equal(result.identity.taskId,taskId);
    assert.deepEqual((await wire(input)).value,result);
    input.expected.taskId=taskId==='hilze' ? 'aaahilze' : 'hilze';
    assert.equal((await wire(input)).error.code,'STALE_SELECTION');
  }
  for (const [materialId,taskId] of [['hilze','mp-149'],['mp-149','mp-hilze'],['mp-149','149'],
    ['mp-149','aaahiLze'],['mp-149','aaaaaaabz'],['mp-149','aaaab2dc'],['mp-149','aaaaaaaa'],
    ['mp-0','hilze'],['mp-aaaa','hilze'],['mp-149',null]]) {
    const input=make(d=>Object.assign(d,{materialId,taskId}));
    await assert.rejects(inspect(input));
    assert.equal((await wire(input)).error.code,'VALIDATION_FAILED');
  }
});

test('distinguishes a nonpolarized single channel from a declared collinear pair and absent projections',async()=>{
  const single=make();
  single.selection.spin='up';
  assert.equal((await wire(single)).error.code,'UNSUPPORTED_SPIN');
  const pair=make(d=>{
    d.materialId='mp-123456789'; d.spin='collinear'; d.sampling='uniform';
    d.bands[-1]=[[1,2,3],[4,5,6]]; d.projections[-1]=structuredClone(d.projections[1]);
    d.projections[-1][1][1][1][2]=0.125;
  });
  pair.selection.spin='down';
  assert.equal((await inspect(pair)).projection.rawValue,0.125);
  assert.equal((await inspect(pair)).energyEV,5);
  const absent=make(d=>{ d.projections=d.orbitals=null; });
  await assert.rejects(inspect(absent));
  absent.selection.siteId=absent.selection.orbital=null;
  assert.equal((await inspect(absent)).projection,null);
});

test('withholds wrong tasks, transposed or ragged tensors, incomplete spins, changed pins and cancelled input',async()=>{
  for(const change of [d=>d.projections[1][0][0]=[[1,2],[3,4],[5,6]],
    d=>d.bands[1][0].pop(),d=>d.siteIds[2]='site-1',d=>d.projections[1][0][0][0][0]=null,
    d=>d.spin='collinear',d=>d.spin='spinor',d=>d.energyUnit='Ry',d=>d.kpoints[0].pop(),
    d=>d['@class']='Executable',d=>d.projections[-1]=[],d=>d.sampling='unknown']) {
    const input=make(change);
    await assert.rejects(inspect(input));
    assert.equal((await wire(input)).ok,false);
  }
  for(const change of [x=>x.expected.taskId='mp-10',x=>x.expected.materialId='mp-12',
    x=>x.expected.structureSHA256=sha('other'),x=>x.sourceText+=' ',x=>x.selection.orbital='other']) {
    const input=make(); change(input);
    assert.equal((await wire(input)).error.code,'STALE_SELECTION');
  }
  assert.equal((await wire(make(),AbortSignal.abort())).error.code,'CANCELLED');
  const input=make(), inFlight=inspect(input);
  input.selection.kIndex=2;
  assert.equal((await inFlight).selection.kIndex,1);
});
