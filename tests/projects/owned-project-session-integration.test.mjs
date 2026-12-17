import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../../apps/headless/src/project-session.ts';
const hash=async text=>createHash('sha256').update(text,'utf8').digest('hex');
test('owned store factory supports native session capture and inert failed-run retention',async()=>{
  const sourceText='// Synthetic session metadata, no code executed.';
  const inputs={inspection:{physicalSpecimenId:null,measuredToComputedJoin:null}};
  const doc={source:{documentId:'doc:session',revision:1,source:sourceText,hash:await hash(sourceText)},
    input:{revision:1,schemaId:'urn:crystal:v1:JsonRecord',schemaVersion:'1',schemaHash:ownedProjectSchemaPins.JsonRecord,
      inputs,hash:await hash(JSON.stringify(inputs))},packs:[],priceOverrides:{},authoredRecords:[],preferences:{}};
  const services={hash,timestamp:()=> '2026-12-17T00:00:00.000Z'};
  const backend=new MemoryProjectBackend(),store=createOwnedProjectStore(backend,services);
  const session=await WorkbenchProjectSession.open(store,'project:session','Inert session',doc);
  await session.save({...doc,preferences:{view:'source'}});
  await assert.rejects(session.capture('bad/id',doc),{code:'VALIDATION_FAILED'});
  assert.equal(session.state.project.revision,2);
  await session.capture('run:synthetic',doc);
  await assert.rejects(session.capture('run:synthetic',doc),{code:'REVISION_CONFLICT'});
  const budget={sourceBytes:1,inputBytes:1,rpcBytes:1,guestHeapBytes:1048576,guestStackBytes:65536,
    pendingCalls:1,logEvents:1,logBytes:1,wallTimeMs:1,compileTimeMs:1,artifactBytes:1,nativeWorkers:1};
  const manifest={schema:1,runId:'run:synthetic',state:'failed',sourceHash:doc.source.hash,inputHash:doc.input.hash,
    emittedHash:null,releaseId:'inspection:synthetic',versions:{sdk:'inspection',compiler:null,runtime:null,algorithms:[]},
    seed:0,budget,packs:[],models:[],scenarios:[],coverage:{synthetic:true},diagnostics:[],artifacts:[]};
  const result={run:{runId:'run:synthetic',source:doc.source,input:doc.input},state:'failed',compilation:null,artifacts:[]};
  const finalized=await session.finalize(result,manifest);
  assert.equal(finalized.project.runs[0].emittedJavaScript,null);
  assert.equal(finalized.project.runs[0].projectRevision,2);
  const portable=await session.export();
  const target=createOwnedProjectStore(new MemoryProjectBackend(),services);
  await target.import(portable,'project:copy');
  const reopened=await WorkbenchProjectSession.open(target,'project:copy','Unused',doc);
  assert.deepEqual(reopened.state.project,{...finalized.project,id:'project:copy'});
  assert.equal(reopened.state.durability,'memory');
  assert.equal(reopened.state.unsaved,true);
  assert.deepEqual((await store.open('project:session')).project,finalized.project);
});

