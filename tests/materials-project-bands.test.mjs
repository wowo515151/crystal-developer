import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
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

test('saved inspection binds the original checks, selection, source bytes and computed value across agents',async()=>{
  const input=make();
  input.expected.methodSHA256=JSON.parse(input.sourceText).methodSHA256;
  const original=await inspect(input);
  assert.match(original.inspectionSHA256,/^[a-f0-9]{64}$/);
  input.expected.inspectionSHA256=original.inspectionSHA256;
  assert.deepEqual((await wire(input)).value,original);
  for (const change of [
    x=>delete x.expected.methodSHA256,
    x=>x.selection.kIndex=0,
    x=>{x.sourceText+=' ';x.expected.exportSHA256=sha(x.sourceText);},
    x=>x.expected.inspectionSHA256=sha('other inspection')
  ]) {
    const changed=structuredClone(input);
    change(changed);
    assert.equal((await wire(changed)).error.code,'STALE_SELECTION');
  }
});

function mappedSlice(projected=true) {
  const request=make(data=>{
    data.sourceIndices={bands:[10,14],kpoints:[12,13,58],sites:[7,2,9],orbitals:projected ? [0,3] : null};
    if (!projected) data.orbitals=data.projections=null;
  });
  const {methodSHA256,sourceSHA256,rightsSHA256}=JSON.parse(request.sourceText);
  Object.assign(request.expected,{methodSHA256,sourceSHA256,rightsSHA256,
    sourcePoint:{spin:'nonpolarized',sampling:'line',bandIndex:14,kIndex:58,kFractional:[0,0,0],
      energyEV:2,energyZero:'original-file-zero'}});
  request.selection.kIndex=2;
  if (!projected) request.selection.siteId=request.selection.orbital=null;
  return request;
}

function groupedSlice(edit=()=>{}) {
  const request=mappedSlice();
  const data=JSON.parse(request.sourceText);
  data.bands[1][0][2]=2;
  data.projectorDefinition='Synthetic overlapping basis';
  const group={groupId:'test-doublet',spin:'nonpolarized',kIndex:58,siteIndex:9,orbitalIndex:3,
    multiplicity:2,members:[{bandIndex:14,energyEV:2,rawValue:2.2},{bandIndex:10,energyEV:2,rawValue:1.2}]};
  edit(data,group);
  request.expected.sourceGroup=group;
  request.expected.projectorDefinition=data.projectorDefinition;
  request.expected.sourceChecks=[
    {siteId:'site-3',siteIndex:2,sourceSiteIndex:9,orbital:'px',orbitalIndex:1,sourceOrbitalIndex:3,energyEV:2,rawValue:2.2},
    {siteId:'site-2',siteIndex:1,sourceSiteIndex:2,orbital:'s',orbitalIndex:0,sourceOrbitalIndex:0,energyEV:2,rawValue:0.5}
  ];
  request.sourceText=JSON.stringify(data);
  request.expected.exportSHA256=sha(request.sourceText);
  return request;
}

test('declared doublet follows the original row order and keeps every unnormalized value across SDK, agent and command',async t=>{
  const request=groupedSlice();
  const result=await inspect(request);
  assert.equal(result.sourceGroup.status,'declared-group-only');
  assert.equal(result.sourceGroup.completenessVerified,false);
  assert.deepEqual(result.sourceGroup.members.map(row=>[row.sourceBandIndex,row.bandIndex,row.rawValue]),[[10,0,1.2],[14,1,2.2]]);
  assert.equal(result.sourceGroup.rawSum,1.2+2.2);
  assert.equal(result.projection.rawValue,2.2);
  assert.equal(result.omittedWeight,null);
  assert.equal(result.normalized,false);
  assert.equal(result.stateDensity,null);
  assert.equal(result.modelAdmissionCount,0);
  assert.equal(result.includedInJarvisReference,false);
  assert.deepEqual((await wire(request)).value,result);
  const root=mkdtempSync(join(tmpdir(),'mp-group-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const path=join(root,'group.json');
  writeFileSync(path,JSON.stringify({expected:request.expected,selection:request.selection}),{flag:'wx'});
  const run=cli(['inspect',path],request.sourceText);
  assert.equal(run.status,0,run.stderr);
  assert.deepEqual(JSON.parse(run.stdout),result);
  const saved=structuredClone(request);
  saved.expected.inspectionSHA256=result.inspectionSHA256;
  saved.expected.sourceGroup.groupId='different-declaration';
  assert.equal((await wire(saved)).error.code,'STALE_SELECTION');
});

test('withholds every incomplete or split group total while retaining the selected site entry',async()=>{
  for (const [reason,edit] of [
    ['MISSING_GROUP_MEMBER',data=>{data.sourceIndices.bands[0]=8;}],
    ['GROUP_SPAN_TOO_WIDE',(data,group)=>{data.bands[1][0][2]=group.members[1].energyEV=2.000003;}],
    ['NEARBY_BAND_OUTSIDE_GROUP',data=>{
      data.sourceIndices.bands.push(17);
      data.bands[1].push([-3,-2,2.0000002]);
      data.projections[1].push(data.projections[1][0]);
    }]
  ]) {
    const result=await inspect(groupedSlice(edit));
    assert.equal(result.sourceGroup.status,'withheld');
    assert.equal(result.sourceGroup.reason,reason);
    assert.equal(result.sourceGroup.rawSum,null);
    assert.equal(Object.hasOwn(result.sourceGroup,'members'),false);
    assert.equal(result.energyEV,2);
    assert.equal(result.projection.rawValue,2.2);
    assert.equal(result.omittedWeight,null);
  }
});

test('group review keeps the selected spin channel and rejects a nearby extra row beyond the last energy',async()=>{
  const request=groupedSlice(data=>{
    data.spin='collinear';
    data.bands[-1]=structuredClone(data.bands[1]);
    data.projections[-1]=structuredClone(data.projections[1]);
    data.projections[1][0][2][1][2]=91;
    data.projections[1][1][2][1][2]=92;
  });
  request.expected.sourcePoint.spin=request.expected.sourceGroup.spin=request.selection.spin='down';
  assert.equal((await inspect(request)).sourceGroup.rawSum,1.2+2.2);
  request.expected.sourceGroup.spin='up';
  assert.equal((await wire(request)).error.code,'STALE_SELECTION');
  const boundary=await inspect(groupedSlice((data,group)=>{
    data.bands[1][0][2]=group.members[1].energyEV=2.0000008;
    data.sourceIndices.bands.push(19);
    data.bands[1].push([-4,-4,2.0000015]);
    data.projections[1].push(data.projections[1][0]);
  }));
  assert.equal(boundary.sourceGroup.reason,'NEARBY_BAND_OUTSIDE_GROUP');
  assert.equal(boundary.sourceGroup.rawSum,null);
});

test('withdraws the sum for ambiguous square controls or overflowing raw projections',async()=>{
  const ambiguous=groupedSlice(data=>{
    data.siteIds.shift();
    data.sourceIndices.sites.shift();
    for(const points of data.projections[1])
      for(const orbitals of points) for(const sites of orbitals) sites.shift();
  });
  ambiguous.expected.sourceChecks[0].siteIndex=1;
  ambiguous.expected.sourceChecks[1].siteIndex=0;
  const square=await inspect(ambiguous);
  assert.equal(square.sourceGroup.reason,'AMBIGUOUS_PROJECTION_ORDER');
  assert.equal(square.sourceGroup.rawSum,null);
  const large=groupedSlice((data,group)=>{
    for(const row of group.members) {
      row.rawValue=Number.MAX_VALUE;
      data.projections[1][data.sourceIndices.bands.indexOf(row.bandIndex)][2][1][2]=row.rawValue;
    }
  });
  large.expected.sourceChecks[0].rawValue=Number.MAX_VALUE;
  const overflow=await inspect(large);
  assert.equal(overflow.sourceGroup.reason,'NONFINITE_GROUP_SUM');
  assert.equal(overflow.sourceGroup.rawSum,null);
});

test('source group binds original site, orbital, spin, occurrence, method pins, and both raw entries',async()=>{
  for (const edit of [
    r=>r.expected.sourceGroup.kIndex=12, r=>r.expected.sourceGroup.spin='down',
    r=>r.expected.sourceGroup.siteIndex=2, r=>r.expected.sourceGroup.orbitalIndex=0,
    r=>r.expected.sourceGroup.members[1].rawValue=1.1, r=>r.expected.sourceGroup.members[1].energyEV=1,
    r=>r.expected.sourceGroup.members[1].bandIndex=14, r=>r.expected.sourceGroup.multiplicity=3,
    r=>delete r.expected.sourcePoint, r=>delete r.expected.sourceChecks,
    r=>delete r.expected.projectorDefinition, r=>delete r.expected.methodSHA256
  ]) {
    const request=groupedSlice();
    edit(request);
    assert.equal((await wire(request)).ok,false);
  }
});

const command=fileURLToPath(new URL('../apps/headless/commands/materials-project-bands.mjs',import.meta.url));
function cli(args,input) {
  const result=spawnSync(process.execPath,[command,...args],{input,encoding:'utf8',timeout:5000,
    env:{...process.env,NODE_OPTIONS:'',NODE_PATH:''},windowsHide:true});
  assert.ifError(result.error);
  return result;
}

test('reads an exact local slice independently of its selection and emits a bounded agent response',async t=>{
  const root=mkdtempSync(join(tmpdir(),'band-inspection-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const path=join(root,'selection.json');
  const request=mappedSlice(false);
  request.sourceText+='\r\n';
  request.expected.exportSHA256=sha(request.sourceText);
  const {expected,selection,sourceText}=request;
  writeFileSync(path,JSON.stringify({expected,selection}),{flag:'wx'});
  const result=cli(['inspect',path],sourceText);
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stdout),await inspect(request));
  const stale=cli(['inspect',path],sourceText.trim());
  assert.equal(stale.status,1);
  assert.equal(stale.stdout,'');
  assert.match(stale.stderr,/BAND_SELECTION_REJECTED STALE_SELECTION/);
  const envelope=JSON.stringify({requestId:'local',protocolVersion:1,
    method:'catalogue.materials-project-bands',arguments:[request]});
  const agent=cli(['agent'],envelope);
  assert.equal(agent.status,0);
  assert.deepEqual(JSON.parse(agent.stdout).value,JSON.parse(result.stdout));
  const duplicate=cli(['agent'],envelope.replace('{','{"requestId":"another",'));
  assert.equal(duplicate.status,1);
  assert.equal(JSON.parse(duplicate.stdout).ok,false);
  const invalid=cli(['inspect',path],Buffer.from([0xff]));
  assert.equal(invalid.status,1);
  assert.equal(invalid.stdout,'');
  assert.ok(!invalid.stderr.includes(root));
  const large=cli(['agent'],' '.repeat(1048577));
  assert.equal(large.status,1);
  assert.match(large.stderr,/RESOURCE_LIMIT/);
});

test('binds the original point even when two path endpoints share coordinates and energy',async()=>{
  const request=mappedSlice();
  const result=await inspect(request);
  assert.deepEqual(result.sourcePosition,{spin:'nonpolarized',bandIndex:14,kIndex:58,siteIndex:9,orbitalIndex:3});
  assert.deepEqual(result.matchedSourcePoint,request.expected.sourcePoint);
  assert.equal(result.projectionGap,null);
  assert.equal(result.sourceVerified,false);
  assert.deepEqual((await wire(request)).value,result);
  request.selection.kIndex=0;
  assert.equal((await wire(request)).error.code,'STALE_SELECTION');
  request.expected.sourcePoint.kIndex=12;
  assert.equal((await inspect(request)).projection.rawValue,2);
});

test('checks both original ion and orbital positions against the independent rows',async()=>{
  const request=mappedSlice();
  request.expected.sourceChecks=[
    {siteId:'site-3',siteIndex:2,sourceSiteIndex:9,orbital:'px',orbitalIndex:1,sourceOrbitalIndex:3,energyEV:2,rawValue:2.2},
    {siteId:'site-2',siteIndex:1,sourceSiteIndex:2,orbital:'s',orbitalIndex:0,sourceOrbitalIndex:0,energyEV:2,rawValue:0.5}
  ];
  assert.deepEqual((await wire(request)).value.matchedSourceChecks,request.expected.sourceChecks);
  for(const key of ['sourceSiteIndex','sourceOrbitalIndex']) {
    const changed=structuredClone(request);
    changed.expected.sourceChecks[1][key]++;
    assert.equal((await wire(changed)).error.code,'STALE_SELECTION');
    delete changed.expected.sourceChecks[1][key];
    assert.equal((await wire(changed)).error.code,'VALIDATION_FAILED');
  }
});

test('records the projection gap while retaining an independently checked energy',async()=>{
  const request=mappedSlice(false);
  const result=await inspect(request);
  assert.equal(result.energyEV,2);
  assert.equal(result.projection,null);
  assert.equal(result.projectionGap,'NO_SITE_PROJECTIONS_IN_SLICE');
  assert.deepEqual(result.sourcePosition,{spin:'nonpolarized',bandIndex:14,kIndex:58,siteIndex:null,orbitalIndex:null});
  assert.deepEqual((await wire(request)).value,result);
  for (const delta of [{sampling:'uniform'},{spin:'down'},{bandIndex:1},{energyEV:2.01},
    {energyZero:'fermi'},{kFractional:[0,0,1]}]) {
    const changed=structuredClone(request);
    Object.assign(changed.expected.sourcePoint,delta);
    assert.equal((await wire(changed)).error.code,'STALE_SELECTION');
  }
  const missingZero=structuredClone(request);
  delete missingZero.expected.sourcePoint.energyZero;
  assert.equal((await wire(missingZero)).error.code,'VALIDATION_FAILED');
  for (const key of ['sourceSHA256','methodSHA256','rightsSHA256']) {
    const incomplete=structuredClone(request);
    delete incomplete.expected[key];
    assert.equal((await wire(incomplete)).error.code,'VALIDATION_FAILED');
  }
});

test('rejects malformed mappings including errors outside the selected row',async()=>{
  for (const delta of [{bands:[4,4]},{kpoints:[0,1]},{sites:[0,-1,2]},{orbitals:[0,1.2]},
    {sites:[0,1,2**53]},{orbitals:null},{other:[]}]){
    const request=mappedSlice();
    const data=JSON.parse(request.sourceText);
    Object.assign(data.sourceIndices,delta);
    request.sourceText=JSON.stringify(data);
    request.expected.exportSHA256=sha(request.sourceText);
    assert.equal((await wire(request)).error.code,'VALIDATION_FAILED');
  }
  const unmapped=make();
  unmapped.expected=mappedSlice().expected;
  unmapped.expected.exportSHA256=sha(unmapped.sourceText);
  assert.equal((await wire(unmapped)).error.code,'VALIDATION_FAILED');
});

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

test('preserves an explicit projector definition and independently checks its pin',async()=>{
  const input=make(data=>{ data.projectorDefinition='Weights are supplied by the source projection export.'; });
  assert.equal((await inspect(input)).identity.projectorDefinition,
    'Weights are supplied by the source projection export.');
  assert.equal((await wire(input)).value.matchedProjectorDefinition,undefined);
  input.expected.projectorDefinition='Weights are supplied by the source projection export.';
  const result=await inspect(input);
  assert.equal(result.identity.projectorDefinition,input.expected.projectorDefinition);
  assert.equal(result.matchedProjectorDefinition,true);
  assert.deepEqual((await wire(input)).value,result);
  const changed=structuredClone(input);
  changed.expected.projectorDefinition='A different explicit description.';
  assert.equal((await wire(changed)).error.code,'STALE_SELECTION');
  for (const description of ['', '  ', 'bad\ntext', 'x'.repeat(513), 3]) {
    const invalid=make(data=>{ data.projectorDefinition=description; });
    assert.equal((await wire(invalid)).error.code,'VALIDATION_FAILED');
  }
  const energyOnly=make(data=>{ data.projections=data.orbitals=null;
    data.projectorDefinition='Declared despite absent projection tensor.'; });
  energyOnly.selection.siteId=energyOnly.selection.orbital=null;
  assert.equal((await wire(energyOnly)).error.code,'VALIDATION_FAILED');
});

test('keeps legacy exports and independent source pins unchanged without a projector definition',async()=>{
  const input=mappedSlice();
  input.expected.sourceChecks=[
    {siteId:'site-3',siteIndex:2,sourceSiteIndex:9,orbital:'px',orbitalIndex:1,sourceOrbitalIndex:3,energyEV:2,rawValue:2.2},
    {siteId:'site-2',siteIndex:1,sourceSiteIndex:2,orbital:'s',orbitalIndex:0,sourceOrbitalIndex:0,energyEV:2,rawValue:0.5}
  ];
  const result=await inspect(input);
  assert.equal(Object.hasOwn(result.identity,'projectorDefinition'),false);
  assert.deepEqual(result.matchedSourceChecks,input.expected.sourceChecks);
  assert.equal(Object.hasOwn(result,'matchedProjectorDefinition'),false);
  assert.deepEqual((await wire(input)).value,result);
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
