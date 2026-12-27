import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compareStudyHistory } from '../apps/headless/src/compare-study-attempts.mjs';
import { canonical } from '../packages/imports/src/json.ts';
import { runCheckpointedStudy } from '../packages/chains/src/study-checkpoint.mjs';
import { inspectBoundStudySettlement } from '../packages/sdk/src/chain-invalidation-native.mjs';
import { dispatchChainInvalidationAgent } from '../packages/sdk/src/chain-invalidation-agent.mjs';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { saveStudyAttempt, exportStudyAttemptPackage, inspectStudyAttemptPackage }
  from '../apps/headless/src/study-attempt-project.mjs';

const hash=text=>createHash('sha256').update(text).digest('hex');
const digest=value=>hash(canonical(value));
const projectId='project:inventory-history';
const owner=attemptId=>({studyId:'History',attemptId,sourceSHA256:hash('fixture inventory'),
  methodSHA256:hash('copy labels'),runtimeSHA256:hash(process.version),environmentSHA256:hash('fixture-only'),
  permissionsSHA256:hash('live test policy')});
const leaf=(id,input)=>({id,operator:'Inventory@1',parameters:{},bindings:[{port:'label',input}]});
const definition={id:'Inventory',schemaVersion:2,
  nodes:[leaf('Cell','structure'),leaf('Sampling','grid'),{
    id:'Join',operator:'Pair@1',parameters:{},
    bindings:['Cell','Sampling'].map(node=>({port:node,node,output:'result'}))
  }],outputs:['Join','Cell','Sampling'],
  limits:{maxNodes:3,concurrency:1,timeoutMs:3000,runTimeoutMs:12000,
    maxArtifactBytes:4096,maxTotalArtifactBytes:16384,maxArtifactDepth:12}};
const planFor=grid=>{
  const inputs={structure:'private-geometry-label',grid};
  return {definition,order:definition.nodes.map(n=>n.id),inputs,
    definitionSHA256:digest(definition),inputsSHA256:digest(inputs)};
};
async function openSession() {
  const source='',inputs={};
  const store=createOwnedProjectStore(new MemoryProjectBackend(),{hash:async text=>hash(text),
    timestamp:()=>new Date().toISOString()});
  return WorkbenchProjectSession.open(store,projectId,'Inert recovery review',{
    source:{documentId:'document:inventory',revision:1,source,hash:hash(source)},
    input:{revision:1,schemaId:'urn:crystal:v1:JsonRecord',schemaVersion:'1',
      schemaHash:ownedProjectSchemaPins.JsonRecord,inputs,hash:digest(inputs)},
    packs:[],priceOverrides:{},authoredRecords:[],preferences:{}
  });
}

test('one cancelled study and its edited recovery survive project revision, export and inert reopen',async()=>{
  const session=await openSession();
  const initial=planFor([2,2,2]), edited=planFor([4,4,4]);
  let resume={};
  const abort=new AbortController(), calls=[];
  const host={
    authorize:()=>true,
    invoke(node,parents,signal,ports) {
      calls.push(node.id);
      return {value:node.id==='Join' ? [parents.Cell.artifact.value,parents.Sampling.artifact.value] : ports.label,
        receipt:{privateLabel:'native-private-lineage'}};
    },
    publish(text,custody) {
      resume={text,custody};
      return true;
    }
  };
  const interrupted=await runCheckpointedStudy(initial,owner('Interrupted'),{
    ...host,
    publish(...args) {
      host.publish(...args);
      abort.abort();
      return true;
    }
  },{},abort.signal);
  assert.ok(interrupted.settlement.record.cancelled);
  assert.deepEqual(interrupted.settlement.outputs,[]);
  assert.deepEqual(JSON.parse(resume.text).completed.map(row=>row.id),['Cell','Sampling']);
  const prior=structuredClone(resume);
  const restarted=await runCheckpointedStudy(edited,owner('Edited'),{
    ...host,authenticateInputRebind:()=>({owner:owner('Interrupted'),preflight:initial})
  },prior);
  assert.deepEqual(restarted.reused,['Cell']);
  assert.deepEqual(restarted.dispatched,['Sampling','Join']);
  const fresh=await runCheckpointedStudy(edited,owner('Clean'),{...host,publish:()=>true});
  assert.deepEqual(restarted.settlement.outputs,fresh.settlement.outputs);
  assert.deepEqual(restarted.settlement.results,fresh.settlement.results);
  const before=[...calls];
  const ledger=[];
  for(const [attempt,run,plan] of [['Interrupted',interrupted,initial],['Edited',restarted,edited]]) {
    const request={expectedBinding:{...owner(attempt),definitionSHA256:plan.definitionSHA256,inputsSHA256:plan.inputsSHA256},
      expectedNodeIds:plan.order,record:run.settlement.record,recordedSHA256:run.settlement.settlementSHA256};
    const native=await inspectBoundStudySettlement(request);
    const agent=JSON.parse(await dispatchChainInvalidationAgent(JSON.stringify({protocolVersion:1,
      requestId:'compare',method:'studies.inspectBoundStudySettlement',arguments:[request]})));
    assert.deepEqual(agent.value,native);
    const saved=await saveStudyAttempt(session,request,projectId,session.state.project.revision,()=>true);
    assert.equal(saved.publicationAllowed,true);
    ledger.push({native,saved});
  }
  const selected=()=>session.state.project.id===projectId;
  const packaged=await exportStudyAttemptPackage(session,projectId,session.state.project.revision,selected,()=>true);
  assert.equal(packaged.text.includes('private-geometry-label'),false);
  assert.equal(packaged.text.includes('native-private-lineage'),false);
  assert.equal(packaged.text.includes(prior.custody.checkpointSHA256),false);
  const reopened=await inspectStudyAttemptPackage(packaged.text);
  assert.deepEqual(reopened.evidence,packaged.evidence);
  assert.deepEqual(reopened.evidence.entries.map(entry=>entry.record.rows),ledger.map(row=>row.native.rows));
  assert.deepEqual(reopened.evidence.entries.map(entry=>entry.record.cancelled),[true,false]);
  assert.deepEqual(reopened.evidence.entries.map(entry=>entry.record.sha256),ledger.map(row=>row.saved.recordSHA256));
  assert.equal(reopened.authority,'none');
  assert.equal(reopened.executed,false);
  assert.equal(reopened.evidence.resumeAllowed,false);
  const selection={projectId,revision:packaged.revision,packageSHA256:packaged.packageSHA256,
    beforeSHA256:ledger[0].native.settlementSHA256,afterSHA256:ledger[1].native.settlementSHA256};
  const compared=await compareStudyHistory(packaged.text,selection);
  assert.deepEqual(compared.bindingChanges,['inputsSHA256']);
  assert.deepEqual(compared.rows.map(row=>row.sameArtifactDigest),[true,false,null]);
  assert.equal(compared.paired,2);
  assert.equal(compared.before.cancelled,true);
  assert.equal(compared.after.cancelled,false);
  assert.equal(compared.resumeAllowed,false);
  const command=fileURLToPath(new URL('../apps/headless/commands/compare-study-attempts.mjs',import.meta.url));
  const offline=pin=>spawnSync(process.execPath,[command],{input:JSON.stringify(pin)+'\n'+packaged.text,
    encoding:'utf8',timeout:10000,windowsHide:true,env:{...process.env,NODE_OPTIONS:'',NODE_PATH:''}});
  const success=offline(selection);
  assert.equal(success.status,0,success.stderr);
  assert.deepEqual(JSON.parse(success.stdout),compared);
  for (const changed of [{revision:1},{projectId:'unrelated'},{packageSHA256:hash('other')},
    {beforeSHA256:hash('wrong')},{beforeSHA256:selection.afterSHA256,afterSHA256:selection.beforeSHA256}]) {
    const wrong={...selection,...changed};
    await assert.rejects(compareStudyHistory(packaged.text,wrong));
    const rejected=offline(wrong);
    assert.equal(rejected.status,1);
    assert.equal(rejected.stdout,'');
    assert.match(rejected.stderr,/STUDY_HISTORY_REJECTED/);
    assert.ok(!rejected.stderr.includes('private-geometry-label'));
  }
  await assert.rejects(compareStudyHistory(packaged.text,selection,AbortSignal.abort()),{name:'AbortError'});
  assert.deepEqual(calls,before);
});
