import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { prepareMolecularMapReview, reopenMolecularMapReview, dispatchMolecularMapAgent }
  from '../packages/sdk/src/molecular-atom-map.mjs';
import { readMolecularMapReview, exportMolecularMapPackage, saveMolecularMapReview, inspectMolecularMapPackage } from '../apps/headless/src/molecular-atom-map-project.mjs';
import { canonical } from '../packages/imports/src/json.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { createProjectResearchPackage } from '../apps/headless/src/project-research-package.ts';

const hash=text=>createHash('sha256').update(text).digest('hex');
const projectId='project:map-history';
async function sessionFor() {
  const source='',inputs={};
  const store=createOwnedProjectStore(new MemoryProjectBackend(),{hash:async text=>hash(text),
    timestamp:()=>new Date().toISOString()});
  return WorkbenchProjectSession.open(store,projectId,'Inert map proposal',{
    source:{documentId:'document:inventory',revision:1,source,hash:hash(source)},
    input:{revision:1,schemaId:'urn:crystal:v1:JsonRecord',schemaVersion:'1',
      schemaHash:ownedProjectSchemaPins.JsonRecord,inputs,hash:hash(canonical(inputs))},
    packs:[],priceOverrides:{},authoredRecords:[],preferences:{}
  });
}
const molecule=(id,numbers)=>({
  source:'private-provider',recordId:id,recordSHA256:hash(id),atomNumbers:numbers,
  atomLabels:numbers.map(atomicNumber=>({atomicNumber,isotopeMassNumber:null,formalCharge:0,stereo:'none'})),
  bonds:[{a:0,b:1,order:1,stereo:'none'}],
  coordinates:{kind:'source-record',recordSHA256:hash(id),unit:'angstrom',atomOrder:'record-order',
    values:[[0,0,0],[1.21,0,0]]},missingFields:[]
});
const fixture=()=>({schema:'molecular-atom-map-selection@2',reference:molecule('private-left',[6,8]),
  candidate:molecule('private-right',[8,6]),mappingCandidates:[[1,0]],
  mappingEnumeration:{state:'complete',evidenceSHA256:hash('fixture only')}});
const wire=arg=>JSON.stringify({protocolVersion:1,requestId:'check-1',method:'molecular.atom-map.review',arguments:[arg]});
const cli=(mode,input)=>spawnSync(process.execPath,[fileURLToPath(new URL('../apps/headless/commands/molecular-atom-map.mjs',
  import.meta.url)),mode],{input,windowsHide:true,encoding:'utf8',timeout:7000,
  env:{SystemRoot:process.env.SystemRoot,NODE_PATH:'',NODE_OPTIONS:''}});

test('SDK, serialized agent and command agree in prepare and host-pinned reopen modes',async()=>{
  const selection=fixture();
  const first=await prepareMolecularMapReview(selection);
  assert.deepEqual(first.artifact.mapping,[1,0]);
  assert.equal(first.artifact.indexBase,0);
  assert.equal(first.artifact.order,'reference-index-to-candidate-index');
  assert.ok(Object.isFrozen(first.artifact.mapping));
  const {reviewSHA256,artifact}=first;
  const verified=await reopenMolecularMapReview(selection,artifact,reviewSHA256);
  assert.equal(verified.independentIdentityVerified,false);
  for(const [mode,pin,payload,expected] of [
    ['prepare',undefined,wire({selection}),first],['reopen',reviewSHA256,wire({selection,artifact}),verified]
  ]){
    const agent=await dispatchMolecularMapAgent(payload,pin);
    const result=cli(mode,pin?pin+'\r\n'+payload:payload);
    assert.equal(result.status,0,result.stderr);
    assert.equal(result.stdout.trim(),agent);
    assert.equal(result.stderr,'');
    assert.deepEqual(JSON.parse(agent).value,expected);
    assert.doesNotMatch(agent,/private-|atomLabels|coordinates|mappingCandidates/);
    assert.equal(expected.authority,'none');
    assert.equal(expected.automaticSelection,false);
    assert.equal(expected.scientificAdmission,false);
  }
});

test('a submitted pin cannot replace host custody and invalid or cancelled requests have no projection',async()=>{
  const selection=fixture();
  const {reviewSHA256,artifact}=await prepareMolecularMapReview(selection);
  const stale=structuredClone(selection);
  stale.reference.coordinates.values.reverse();
  const duplicate=wire({selection}).replace('"protocolVersion":1','"protocolVersion":1,"protocolVersion":1');
  for(const [text,pin,signal] of [
    [wire({selection,reviewSHA256})],[wire({selection,artifact})],[duplicate],
    [wire({selection,artifact}),hash('foreign')],[wire({selection}),reviewSHA256],
    [wire({selection,artifact:{...artifact,authority:'run'}}),reviewSHA256],
    [wire({selection:stale,artifact}),reviewSHA256],[wire({selection}),undefined,AbortSignal.abort()]
  ]){
    const response=JSON.parse(await dispatchMolecularMapAgent(text,pin,signal));
    assert.equal(response.ok,false);
    assert.equal(Object.hasOwn(response,'value'),false);
    assert.doesNotMatch(JSON.stringify(response),/private-|coordinates|mappingCandidates/);
  }
  for(const [mode,payload] of [['reopen',wire({selection,artifact})],['inspect',wire({selection})],
    ['prepare',Buffer.from([0xc0,0xaf])]]){
    const result=cli(mode,payload);
    assert.equal(result.status,1);
    assert.equal(result.stdout,'');
    assert.match(result.stderr,/^MOLECULAR_MAP_REJECTED VALIDATION_FAILED\s*$/);
  }
  selection.mappingCandidates.push([1,0]);
  const withheld=await prepareMolecularMapReview(selection);
  assert.equal(withheld.reason,'AMBIGUOUS_MAPPING');
  assert.equal(Object.hasOwn(withheld,'artifact'),false);
  assert.equal(Object.hasOwn(withheld,'reviewSHA256'),false);
});

async function seal(session){
  const pack=await createProjectResearchPackage(session.store,projectId,{
    packageId:'map-custody',createdAt:new Date().toISOString(),
    producer:{id:'owned-workbench',version:'1'},dependencyInventory:'unknown'
  },async text=>hash(text));
  return {text:pack.text,packageSHA256:pack.manifest.integrity.sha256};
}

test('project save, independent session and inert export reopen verify the append and caller-held digests',async()=>{
  const session=await sessionFor(), selection=fixture();
  const {artifact,reviewSHA256}=await prepareMolecularMapReview(selection);
  const base={projectId,revision:1,reviewSHA256};
  const saved=await saveMolecularMapReview(session,selection,artifact,base,()=>true);
  assert.equal(saved.accepted,'unsaved-memory');
  assert.equal(saved.revision,2);
  const reopened=await WorkbenchProjectSession.open(session.store,projectId,'Open',session.document);
  assert.equal(reopened.document.authoredRecords.length,1);
  assert.doesNotMatch(JSON.stringify(reopened.document.authoredRecords),/private-|coordinates|atomLabels/);
  await assert.rejects(saveMolecularMapReview(session,selection,artifact,base,()=>true),{code:'REVISION_CONFLICT'});
  await assert.rejects(saveMolecularMapReview(reopened,selection,artifact,{...base,revision:2},()=>true),{code:'DUPLICATE'});
  const pack=await seal(reopened);
  const pins={...base,revision:2,packageSHA256:pack.packageSHA256,recordSHA256:saved.recordSHA256};
  const verify=()=>inspectMolecularMapPackage(pack.text,selection,pins);
  const pending=verify();
  const current=structuredClone(selection);
  selection.candidate.coordinates.values[0][0]=70;
  const report=await pending;
  assert.equal(report.executed,false);
  assert.equal(report.imported,false);
  assert.equal(report.resumeAllowed,false);
  assert.deepEqual(report.artifact,artifact);
  await assert.rejects(verify(),{code:'STALE_ATOM_MAP_REVIEW'});
  for(const patch of [{recordSHA256:hash('other')},{packageSHA256:hash('alternate')},
    {reviewSHA256:hash('foreign')},{revision:3},{projectId:'project:foreign'}]){
    await assert.rejects(inspectMolecularMapPackage(pack.text,current,{...pins,...patch}));
  }
  await assert.rejects(inspectMolecularMapPackage(pack.text,current,pins,AbortSignal.abort()),{name:'AbortError'});
  const prior=reopened.document.authoredRecords[0];
  await reopened.appendAuthoredRecords(2,[prior],()=>true);
  const ambiguous=await seal(reopened);
  await assert.rejects(inspectMolecularMapPackage(ambiguous.text,current,
    {...pins,packageSHA256:ambiguous.packageSHA256,revision:3}),{code:'STALE_ATOM_MAP_REVIEW'});
});

test('stale selection and changed custody fail before the project write',async()=>{
  const session=await sessionFor(),selection=fixture();
  const {artifact,reviewSHA256}=await prepareMolecularMapReview(selection);
  const scope={projectId,revision:1,reviewSHA256};
  let selected=true;
  const pending=saveMolecularMapReview(session,selection,artifact,scope,()=>selected);
  selected=false;
  await assert.rejects(pending,{code:'REVISION_CONFLICT'});
  await assert.rejects(saveMolecularMapReview(session,selection,{...artifact,mapping:[0,1]},scope,()=>true),
    {code:'STALE_ATOM_MAP_REVIEW'});
  assert.equal(session.state.project.revision,1);
  assert.equal(session.document.authoredRecords.length,0);
});

test('whole-project export checks release permission after sealing and rejects a superseded view',async()=>{
  const session=await sessionFor(),selection=fixture();
  const {artifact,reviewSHA256}=await prepareMolecularMapReview(selection);
  const saved=await saveMolecularMapReview(session,selection,artifact,{projectId,revision:1,reviewSHA256},()=>true);
  const scope={projectId,revision:2,reviewSHA256,recordSHA256:saved.recordSHA256};
  const events=[];
  await assert.rejects(exportMolecularMapPackage(session,selection,scope,()=>true,event=>{
    events.push(event);
    return event.action==='prepare';
  }),{code:'PERMISSION_DENIED'});
  assert.deepEqual(events.map(event=>event.action),['prepare','release']);
  assert.equal(events[0].packageSHA256,null);
  assert.match(events[1].packageSHA256,/^[a-f0-9]{64}$/);
  assert.ok(events.every(event=>event.scope==='whole-project' && !Object.hasOwn(event,'text')));
  let visible=true;
  await assert.rejects(exportMolecularMapPackage(session,selection,scope,()=>visible,event=>{
    if(event.action==='release')visible=false;
    return true;
  }),{code:'STALE_PROJECT'});
  const controller=new AbortController();
  await assert.rejects(exportMolecularMapPackage(session,selection,scope,()=>true,event=>{
    if(event.action==='release')controller.abort();
    return true;
  },controller.signal),{name:'AbortError'});
  const controls=[];
  await assert.rejects(exportMolecularMapPackage(session,selection,{...scope,recordSHA256:hash('wrong')},()=>true,
    event=>{controls.push(event.action);return true;}));
  assert.deepEqual(controls,['prepare']);
  const copy=await exportMolecularMapPackage(session,selection,scope,()=>true,()=>true);
  assert.equal(copy.permissionStatus,'allowed-for-this-export');
  assert.equal(copy.report.permissionStatus,'not-assessed');
  const readback=await inspectMolecularMapPackage(copy.text,selection,copy.pins);
  assert.deepEqual(readback,copy.report);
  assert.equal(readback.authority,'none');
});

test('intervening unrelated changes preserve review while dropping and reinserting a receipt breaks continuity',async()=>{
  const session=await sessionFor(),selection=fixture();
  const {artifact,reviewSHA256}=await prepareMolecularMapReview(selection);
  const saved=await saveMolecularMapReview(session,selection,artifact,{projectId,revision:1,reviewSHA256},()=>true);
  const row=structuredClone(session.document.authoredRecords[0]);
  await session.appendAuthoredRecords(2,[{kind:'unrelated',value:5}],()=>true);
  const pack=await seal(session);
  const pins={projectId,revision:3,reviewSHA256,recordSHA256:saved.recordSHA256,packageSHA256:pack.packageSHA256};
  assert.equal((await inspectMolecularMapPackage(pack.text,selection,pins)).revision,3);
  await session.save({...session.document,authoredRecords:session.document.authoredRecords.slice(1)});
  await assert.rejects(saveMolecularMapReview(session,selection,artifact,{projectId,revision:4,reviewSHA256},
    ()=>true),{code:'DUPLICATE'});
  await session.appendAuthoredRecords(4,[row],()=>true);
  const restored=await seal(session);
  await assert.rejects(inspectMolecularMapPackage(restored.text,selection,
    {...pins,revision:5,packageSHA256:restored.packageSHA256}),{code:'STALE_ATOM_MAP_REVIEW'});
});

test('live readback agrees with reopened evidence and refuses a changed project or cancelled operation',async()=>{
  const session=await sessionFor(),selection=fixture();
  const {artifact,reviewSHA256}=await prepareMolecularMapReview(selection);
  const saved=await saveMolecularMapReview(session,selection,artifact,{projectId,revision:1,reviewSHA256},()=>true);
  const pins={projectId,revision:2,reviewSHA256,recordSHA256:saved.recordSHA256};
  const second=await WorkbenchProjectSession.open(session.store,projectId,'Reopen',session.document);
  const pending=readMolecularMapReview(second,selection,pins,()=>true);
  const original=structuredClone(selection);
  selection.reference.coordinates.values.reverse();
  const checked=await pending;
  assert.equal(checked.durability,'memory');
  assert.equal(checked.portableCopyRequired,true);
  assert.equal(checked.unsaved,true);
  assert.equal(checked.imported,false);
  assert.equal(checked.executed,false);
  assert.equal(checked.permissionStatus,'not-assessed');
  assert.deepEqual(checked.artifact,artifact);
  await assert.rejects(readMolecularMapReview(second,selection,pins,()=>true),{code:'STALE_ATOM_MAP_REVIEW'});
  await assert.rejects(readMolecularMapReview(second,original,pins,()=>true,AbortSignal.abort()),{name:'AbortError'});
  let selected=true;
  const stale=readMolecularMapReview(second,original,pins,()=>selected);
  selected=false;
  await assert.rejects(stale,{code:'STALE_PROJECT'});
  await session.appendAuthoredRecords(2,[{kind:'unrelated-edit'}],()=>true);
  await assert.rejects(readMolecularMapReview(second,original,pins,()=>true),{code:'STALE_PROJECT'});
  assert.equal(second.state.project.revision,2);
});

test('a separately started command verifies saved archive bytes and emits only a support summary',async()=>{
  const session=await sessionFor(),selection=fixture();
  const {artifact,reviewSHA256}=await prepareMolecularMapReview(selection);
  const saved=await saveMolecularMapReview(session,selection,artifact,{projectId,revision:1,reviewSHA256},()=>true);
  const pins={projectId,revision:2,reviewSHA256,recordSHA256:saved.recordSHA256};
  const copy=await exportMolecularMapPackage(session,selection,pins,()=>true,()=>true);
  const dir=mkdtempSync(join(tmpdir(),'crystal-review-'));
  const archive=join(dir,'fixture.json');
  try {
    writeFileSync(archive,copy.text,{encoding:'utf8',flag:'wx',mode:0o600});
    const readback=readFileSync(archive);
    assert.equal(hash(readback),hash(copy.text));
    const line=JSON.stringify(copy.pins);
    const ordered=JSON.stringify(selection);
    const inspect=(custody,current,bytes=readback)=>cli('inspect-package',Buffer.concat([
      Buffer.from(custody+'\r\n'+current+'\n'),bytes
    ]));
    const result=inspect(line,ordered);
    assert.equal(result.status,0,result.stderr);
    assert.equal(result.stderr,'');
    const output=JSON.parse(result.stdout);
    assert.deepEqual(output,{schema:'molecular-map-package-check@1',state:copy.report.state,atomCount:2,
      imported:false,executed:false,automaticSelection:false,scientificAdmission:false,authority:'none',
      resumeAllowed:false,permissionStatus:'not-assessed'});
    assert.doesNotMatch(result.stdout,/private-|mapping|coordinates|history|SHA256|project:|[a-f0-9]{64}/);
    const mismatch=structuredClone(selection);
    mismatch.candidate.recordId='foreign-sample';
    for(const rejection of [
      inspect(JSON.stringify({...copy.pins,recordSHA256:hash('stale')}),ordered),
      inspect(line,JSON.stringify(mismatch)),
      inspect(line.replace('{','{"revision":1,'),ordered),
      inspect(line,ordered,readback.subarray(0,readback.length-50)),
      inspect(line,ordered,Buffer.from([0xc0,0xaf])),
      inspect(line,ordered,Buffer.alloc(2097153))
    ]){
      assert.equal(rejection.status,1);
      assert.equal(rejection.stdout,'');
      assert.match(rejection.stderr,/^MOLECULAR_MAP_REJECTED (VALIDATION_FAILED|RESOURCE_LIMIT)\s*$/);
    }
  } finally {
    unlinkSync(archive);
    rmdirSync(dir);
  }
});

test('an unacknowledged write stays in the originating store and the portable package survives its loss',async()=>{
  const session=await sessionFor(),selection=fixture();
  const {artifact,reviewSHA256}=await prepareMolecularMapReview(selection);
  const backend=session.store.backend;
  const before=await backend.get(projectId);
  backend.compareAndSwap=async()=>{throw Error('fixture quota');};
  const saved=await saveMolecularMapReview(session,selection,artifact,{projectId,revision:1,reviewSHA256},()=>true);
  const pins={projectId,revision:2,reviewSHA256,recordSHA256:saved.recordSHA256};
  assert.equal(saved.accepted,'unsaved-memory');
  assert.equal(await backend.get(projectId),before);
  const current=await readMolecularMapReview(session,selection,pins,()=>true);
  assert.equal(current.unsaved,true);
  assert.equal(current.portableCopyRequired,true);
  const frozenCopy=await exportMolecularMapPackage(session,selection,pins,()=>true,()=>true);
  const coldStore=createOwnedProjectStore(backend,{hash:async text=>hash(text),timestamp:()=>new Date().toISOString()});
  const cold=await WorkbenchProjectSession.open(coldStore,projectId,'Cold reopen',session.document);
  assert.equal(cold.state.project.revision,1);
  assert.equal(cold.document.authoredRecords.length,0);
  await assert.rejects(readMolecularMapReview(cold,selection,pins,()=>true),{code:'STALE_PROJECT'});
  const portable=await inspectMolecularMapPackage(frozenCopy.text,selection,frozenCopy.pins);
  assert.deepEqual(portable.artifact,artifact);
  assert.equal(portable.imported,false);
  assert.equal(cold.state.project.revision,1);
  assert.equal(await backend.get(projectId),before);
});

test('a backend read error preserves the caller view and emits no new authority',async()=>{
  const session=await sessionFor(),selection=fixture();
  const {artifact,reviewSHA256}=await prepareMolecularMapReview(selection);
  const saved=await saveMolecularMapReview(session,selection,artifact,{projectId,revision:1,reviewSHA256},()=>true);
  const pins={projectId,revision:2,reviewSHA256,recordSHA256:saved.recordSHA256};
  const state=session.state, backend=session.store.backend;
  const get=backend.get.bind(backend);
  backend.get=async()=>{throw Error('unavailable');};
  await assert.rejects(readMolecularMapReview(session,selection,pins,()=>true),{code:'STORAGE_UNAVAILABLE'});
  assert.equal(session.state,state);
  backend.get=get;
  const check=await readMolecularMapReview(session,selection,pins,()=>true);
  assert.equal(check.authority,'none');
  assert.deepEqual(check.artifact,artifact);
});

test('abort detaches a pending storage review before a late backend answer can publish',async()=>{
  const session=await sessionFor(),selection=fixture();
  const {artifact,reviewSHA256}=await prepareMolecularMapReview(selection);
  const saved=await saveMolecularMapReview(session,selection,artifact,{projectId,revision:1,reviewSHA256},()=>true);
  const pins={projectId,revision:2,reviewSHA256,recordSHA256:saved.recordSHA256};
  const backend=session.store.backend, get=backend.get.bind(backend), state=session.state;
  const original=await get(projectId);
  const controller=new AbortController();
  const stalled=Promise.withResolvers();
  let reads=0;
  backend.get=()=>{reads++;return stalled.promise;};
  const pending=readMolecularMapReview(session,selection,pins,()=>true,controller.signal);
  assert.equal(reads,1);
  const rejected=assert.rejects(pending,{name:'AbortError'});
  controller.abort();
  await rejected;
  assert.equal(session.state,state);
  backend.get=get;
  assert.deepEqual((await readMolecularMapReview(session,selection,pins,()=>true)).artifact,artifact);
  stalled.reject(Error('late request error'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(session.state,state);
  assert.equal(await get(projectId),original);
});
