import { test } from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inspectSelectedMaterialsCloudProducts, declaredPdwfCellSHA256, inspectMaterialsCloudProducts, dispatchMaterialsCloudProductsAgent }
  from '../packages/sdk/src/materials-cloud-product-inventory.mjs';

const synthetic=n=>n.toString(16).padStart(64,'0');
const uid=n=>'00000000-1010-4100-8100-'+n.toString().padStart(12,'0');
const agent=(data,signal)=>dispatchMaterialsCloudProductsAgent(JSON.stringify({
  requestId:'synthetic-control',protocolVersion:1,method:'catalogue.materials-cloud-products',arguments:[data]
}),signal).then(JSON.parse);
async function sample() {
  const cell={periodicity:[true,true,true],latticeVectorsAngstrom:[[3,0,0],[0,3,0],[0,0,4]],
    sites:[{id:'left',element:'Si',fractional:[0,0,0]},{id:'right',element:'Si',fractional:[0.25,0.25,0.25]}]};
  const projection={method:'test-only',assignments:cell.sites.map(x=>({siteId:x.id,orbitals:['s','p']}))};
  const meta={phase:'synthetic',formula:'Si2',siteCount:2,cell,projection};
  const reference={...meta,periodicity:cell.periodicity,minimumBands:40};
  const workflowUUID=uid(1);
  const shared={providerId:'materials-cloud',recordId:'synthetic-record',recordSHA256:synthetic(8),workflowUUID,
    structureId:'fixture:Si2',structureSHA256:synthetic(7),methodId:'fixture:only',basisSHA256:synthetic(9)};
  const selection={...shared,pack:{id:'synthetic',version:'1.0',manifestSHA256:synthetic(6)},reference};
  const binding={...shared,manifestSHA256:selection.pack.manifestSHA256,calculationUUID:uid(2),
    electronicSourceSHA256:synthetic(10),cellSHA256:await declaredPdwfCellSHA256(cell)};
  const files=['hamiltonian','displacement','wannier-grid','total-charge-grid','state-grid'].map((kind,i)=>({
    ...binding,fileId:'member:'+i,kind,scope:'individual',bytes:i+3,fileSHA256:synthetic(40+i),
    orbitalIndex:kind==='wannier-grid'?2:null,
    rights:{licenseId:'fictional-test',evidenceSHA256:synthetic(80+i),permittedUses:['local-review']}
  }));
  const metadata=structuredClone({...meta,id:workflowUUID,workflow:'synthetic/workflow',bandCount:40});
  return structuredClone({selection,candidates:[{...binding,metadata,files}],retain:8,purpose:'local-review'});
}

test('uses a single declared calculation and keeps distinct real-space product types under native and wire parity',async()=>{
  const input=await sample(),copy=structuredClone(input);
  const value=await inspectMaterialsCloudProducts(input);
  assert.deepEqual(input,copy);
  assert.deepEqual((await agent(input)).value,value);
  const row=value.rows[0];
  assert.equal(row.review,'independent-review-only',row.reasons.join(','));
  assert.equal(row.suppliedWannierGrids,1);
  assert.deepEqual(row.products.map(x=>x.matched),[1,1,1,1,1]);
  assert.equal(row.files[3].gridClass,'total-charge-grid');
  assert.equal(row.files[4].gridClass,'state-grid');
  assert.equal(row.files[2].gridClass,'wannier-grid');
  assert.equal(row.files[2].rightsEvidenceSHA256,synthetic(82));
  assert.equal(row.gridsRead,0);
  assert.equal(row.stateResolved,false);
  assert.equal(value.sourceVerified,false);
  assert.equal(value.rightsVerified,false);
  assert.equal(value.modelAdmissionCount,0);
  assert.equal(value.physicalValidationCount,0);
  assert.equal(value.solverExecuted,false);
  assert.equal(value.archiveBytesOpened,0);
});

test('reordering site blocks invalidates the numbered basis despite identical per-site labels',async()=>{
  const input=await sample();
  input.candidates[0].metadata.projection.assignments.reverse();
  const result=await inspectMaterialsCloudProducts(input);
  assert.deepEqual((await agent(input)).value,result);
  assert.equal(result.rows[0].review,'withheld');
  assert.ok(result.rows[0].reasons.includes('projection-order-mismatch'));
  assert.equal(result.rows[0].suppliedWannierGrids,0);
});

test('one grid digest cannot establish two different orbital indices',async()=>{
  const input=await sample(), files=input.candidates[0].files;
  files.push({...files[2],fileId:'another-index',orbitalIndex:3});
  const result=await inspectMaterialsCloudProducts(input);
  assert.deepEqual((await agent(input)).value,result);
  const row=result.rows[0];
  assert.equal(row.suppliedWannierGrids,0);
  assert.ok([2,5].every(i=>row.files[i].issues.includes('conflicting-grid-indices')));
  assert.equal(row.review,'independent-review-only');
});

test('binds only unique ordered basis indices, withholding grid ambiguity without losing unrelated products',async()=>{
  const x=await sample(),r=x.candidates[0];
  assert.equal((await inspectMaterialsCloudProducts(x)).rows[0].orbitalCount,4);
  r.files[2].orbitalIndex=5;
  assert.equal((await inspectMaterialsCloudProducts(x)).rows[0].suppliedWannierGrids,0);
  r.files[2].orbitalIndex=2;
  r.files.push({...r.files[2],fileId:'second-for-two',fileSHA256:synthetic(89)});
  r.files[4].orbitalIndex=2;
  const result=(await inspectMaterialsCloudProducts(x)).rows[0];
  assert.equal(result.suppliedWannierGrids,0);
  assert.equal(result.review,'independent-review-only');
  assert.ok(result.files[4].issues.includes('not-a-wannier-grid'));
  assert.ok(result.files[2].issues.includes('ambiguous-orbital-grid'));
});

test('a named archive never supplies a member and total charge or a state never fills a Wannier grid',async()=>{
  const x=await sample(),r=x.candidates[0];
  r.files.splice(2,1);
  assert.equal((await inspectMaterialsCloudProducts(x)).rows[0].suppliedWannierGrids,0);
  r.files=r.files.slice(0,2);
  for (const f of r.files) f.scope='archive';
  r.files[0].fileId='calculation_hr.dat';
  r.files[1].fileId='calculation_r.dat';
  const row=(await inspectMaterialsCloudProducts(x)).rows[0];
  assert.equal(row.archiveOnly,true);
  assert.deepEqual(row.bundleReasons,['hamiltonian-missing','displacement-missing']);
  assert.equal(row.files.length,2);
});

test('mismatched record, pack, method, cell, parent or child invalidates every attached declaration',async()=>{
  for (const mutate of [c=>c.providerId='elsewhere',c=>c.recordId='other',c=>c.recordSHA256=synthetic(11),
    c=>c.workflowUUID=uid(4),c=>c.calculationUUID=c.workflowUUID,c=>c.calculationUUID=null,
    c=>c.structureId='other',c=>c.structureSHA256=synthetic(21),c=>c.manifestSHA256=synthetic(23),
    c=>c.metadata.phase='other',c=>c.metadata.formula='Ge2',c=>c.metadata.bandCount=39,
    c=>c.metadata.cell.sites.reverse(),c=>c.metadata.cell.latticeVectorsAngstrom[0][0]+=1e-7,
    c=>c.metadata.cell.sites[1].element='C',c=>c.metadata.cell=null,c=>c.metadata.projection=null,
    c=>c.metadata.projection.assignments[1].orbitals.reverse(),c=>c.cellSHA256=synthetic(37),
    c=>c.methodId='other',c=>c.basisSHA256=synthetic(97),c=>c.electronicSourceSHA256=null]){
    const input=await sample();
    mutate(input.candidates[0]);
    const row=(await inspectMaterialsCloudProducts(input)).rows[0];
    assert.equal(row.review,'withheld');
    assert.ok(row.reasons.length);
    assert.ok(row.files.every(file=>!file.declarationMatches));
  }
});

test('checks each member identity and keeps digest, byte count and rights independent',async()=>{
  for (const field of ['recordId','recordSHA256','workflowUUID','calculationUUID','cellSHA256','structureId',
    'structureSHA256','manifestSHA256','methodId','basisSHA256','providerId','electronicSourceSHA256','bytes','fileSHA256']) {
    const input=await sample();
    input.candidates[0].files[1][field]=null;
    const row=(await inspectMaterialsCloudProducts(input)).rows[0];
    assert.equal(row.review,'withheld',field);
    assert.equal(row.files[0].declarationMatches,true);
    assert.equal(row.files[1].declarationMatches,false);
  }
  const input=await sample();
  input.purpose='public-redistribution';
  const result=(await inspectMaterialsCloudProducts(input)).rows[0];
  assert.equal(result.products[0].matched,1);
  assert.equal(result.products[0].reviewable,0);
  assert.equal(result.files[2].rights,'use-not-declared');
  assert.equal(result.suppliedWannierGrids,0);
  assert.equal(result.review,'withheld');
  input.candidates[0].files[0].rights=null;
  assert.equal((await inspectMaterialsCloudProducts(input)).rows[0].files[0].rights,'unknown');
});

test('does not join separate children or ignore hidden duplicate identities outside the retained prefix',async()=>{
  const input=await sample();
  const a=input.candidates[0],b=structuredClone(a);
  b.calculationUUID=uid(8);
  b.files=[{...b.files[1],calculationUUID:b.calculationUUID,fileId:'new:1'}];
  a.files=[a.files[0]];
  input.candidates.push(b);
  assert.equal((await inspectMaterialsCloudProducts(input)).reviewableBeforeLimit,0);
  a.files.push({...b.files[0],calculationUUID:a.calculationUUID,fileId:'new:2'});
  input.retain=1;
  const compare=await inspectMaterialsCloudProducts(input);
  assert.deepEqual([compare.received,compare.retained,compare.truncated,compare.reviewableBeforeLimit],[2,1,1,1]);
  b.files[0].fileId='new:2';
  assert.equal((await inspectMaterialsCloudProducts(input)).reviewableBeforeLimit,0);
  b.calculationUUID=a.calculationUUID;
  assert.ok((await inspectMaterialsCloudProducts(input)).rows[0].reasons.includes('ambiguous-calculation'));
});

test('withholds ambiguous or reused pair declarations and returns cancellation without data',async()=>{
  const input=await sample(),row=input.candidates[0];
  row.files[0].fileSHA256=row.files[1].fileSHA256;
  assert.ok((await inspectMaterialsCloudProducts(input)).rows[0].files[0].issues.includes('conflicting-file-roles'));
  row.files[0].fileSHA256=row.recordSHA256;
  assert.ok((await inspectMaterialsCloudProducts(input)).rows[0].files[0].issues.includes('parent-digest-is-not-member-evidence'));
  row.files[0].fileSHA256=synthetic(40);
  row.files.push({...row.files[0],fileId:'other',fileSHA256:synthetic(432)});
  assert.ok((await inspectMaterialsCloudProducts(input)).rows[0].bundleReasons.includes('hamiltonian-ambiguous'));
  assert.equal((await agent(input,AbortSignal.abort())).error.code,'CANCELLED');
  const old=inspectMaterialsCloudProducts(input);
  row.files.length=0;
  assert.equal((await old).declaredFiles,6);
  assert.equal((await agent({...input,retain:0})).ok,false);
  assert.equal((await agent({...input,candidates:Array(33).fill(row)})).ok,false);
  assert.equal((await agent({...input,acquire:true})).ok,false);
  assert.equal((await agent({...input,candidates:[{...row,files:Array(33).fill({})}]})).ok,false);
});

async function checkParentLabels({selected:rows,archiveBytesRead},recordId,recordSHA256) {
  assert.equal(rows.length,8);
  assert.equal(archiveBytesRead,0);
  for (const item of rows) {
    const {selection,candidates:[stub]}=await sample();
    selection.workflowUUID=item.parent;
    selection.recordId=recordId;
    selection.recordSHA256=recordSHA256;
    const carbon=item.sites==='C2';
    selection.reference={phase:carbon?'diamond':'unspecified-phase',formula:item.sites,siteCount:2,periodicity:[true,true,true],
      minimumBands:40,cell:null,projection:null};
    const row={...stub,recordId:selection.recordId,recordSHA256:selection.recordSHA256,
      workflowUUID:item.parent,calculationUUID:null,files:[],cellSHA256:null,electronicSourceSHA256:null,
      basisSHA256:null,methodId:null,structureId:null,structureSHA256:null,manifestSHA256:null,
      metadata:{id:item.parent,workflow:item.group,formula:item.sites,siteCount:2,phase:carbon?'graphene':null,cell:null,
        projection:null,bandCount:item.nbnd}};
    const result=await inspectMaterialsCloudProducts({selection,candidates:[row],retain:1,purpose:'local-review'});
    assert.equal(result.rows[0].review,'withheld');
    assert.equal(result.rows[0].metadataStatus,carbon?'exclude':'unresolved');
    assert.equal(result.declaredFiles,0);
    assert.equal(result.reviewableBeforeLimit,0);
  }
}

test('synthetic parent labels with no child identity, products or permission stay withheld',async()=>{
  const selected=Array.from({length:8},(_,i)=>({
    parent:uid(100+i),group:'synthetic/parent',sites:i%2===0?'C2':'Si2',nbnd:48+i
  }));
  await checkParentLabels({selected,archiveBytesRead:0},'synthetic-record',synthetic(101));
});

// Local management evidence lives outside the source checkout. An explicit replay fails on missing or changed bytes.
test('the retained eight parent UUIDs remain labels with no child identity, products or permission',{
  skip:process.env.CD067_REPLAY===undefined?'Historical evidence unavailable in a standalone checkout. Set CD067_REPLAY=1 in the project workspace.':false
},async()=>{
  assert.equal(process.env.CD067_REPLAY,'1');
  const receipt=readFileSync(new URL('../../.runtime/cd067-pdwf-20261225-v1/receipt.json',import.meta.url));
  const digest=createHash('sha256').update(receipt).digest('hex');
  assert.equal(digest,'281d59506bca5ae57eaba736f476b0b625545dc1b04f97be2c9da6f6619045d9');
  await checkParentLabels(JSON.parse(receipt.toString('utf8')),'fnssr-dhs62',digest);
});

test('retains incompatible rows ahead of a valid declaration and honors rights, byte and identifier limits',async()=>{
  const x=await sample(), valid=x.candidates[0];
  const other={...structuredClone(valid),calculationUUID:uid(3),files:[],recordId:'unrelated'};
  x.candidates.unshift(other);
  x.retain=1;
  const report=await inspectMaterialsCloudProducts(x);
  assert.equal(report.reviewableBeforeLimit,1);
  assert.equal(report.rows[0].index,0);
  assert.equal(report.rows[0].review,'withheld');
  assert.equal(report.truncated,1);
  valid.files[0].rights.permittedUses=['local-review','local-review'];
  valid.files[1].rights.evidenceSHA256=null;
  assert.equal((await inspectMaterialsCloudProducts(x)).reviewableBeforeLimit,0);
  assert.equal((await agent({...x,selection:{...x.selection,workflowUUID:'label-only'}})).ok,false);
  assert.equal((await agent({...x,selection:{...x.selection,providerId:'materials-project'}})).ok,false);
  assert.equal((await agent({...x,retain:33})).ok,false);
  assert.equal(JSON.parse(await dispatchMaterialsCloudProductsAgent(' '.repeat(1048577))).error.code,'RESOURCE_LIMIT');
});

test('the host compares ordered geometry even when the supplied identity strings are unchanged', async () => {
  const input = await sample(), s = input.selection, cell = s.reference.cell;
  const selected = structuredClone({ structureSHA256:s.structureSHA256, pack:s.pack,
    structure:{id:s.structureId,periodic:cell.periodicity,
      lattice:{unit:'angstrom',convention:'row_vectors',vectors:cell.latticeVectorsAngstrom},
      sites:cell.sites.map(({id,element,fractional})=>({id,fractional,species:[{element,occupancy:1}]}))} });
  assert.deepEqual(await inspectSelectedMaterialsCloudProducts(selected,input),
    await inspectMaterialsCloudProducts(input));
  for (const change of [
    a=>a.structure.lattice.vectors[0][0]+=0.001, a=>a.structure.sites.reverse(),
    a=>a.structure.sites[0].fractional[1]+=1, a=>a.structure.sites[0].species[0].element='C',
    a=>a.structure.sites[0].species[0].occupancy=0.5, a=>a.structure.periodic[2]=false,
    a=>a.structure.sites.pop(), a=>a.structure.id='unrelated', a=>a.pack.version='2.0',
    a=>a.structureSHA256='0'.repeat(64)
  ]) {
    const other = structuredClone(selected);
    change(other);
    await assert.rejects(inspectSelectedMaterialsCloudProducts(other,input),{code:'STALE_SELECTION'});
  }
  await assert.rejects(inspectSelectedMaterialsCloudProducts(selected,input,AbortSignal.abort()),{code:'CANCELLED'});
  s.reference.cell = s.reference.projection = null;
  const unresolved = await inspectSelectedMaterialsCloudProducts(selected,input);
  assert.equal(unresolved.reviewableBeforeLimit,0);
});
