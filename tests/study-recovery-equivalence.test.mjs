import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inspectStudyRecoveryParity, verifyStudyRecoveryArtifacts } from '../apps/headless/src/compare-study-attempts.mjs';
import { canonical } from '../packages/imports/src/json.ts';
import { runCheckpointedStudy } from '../packages/chains/src/study-checkpoint.mjs';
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

// Use the same metadata-only inventory controls as the two-attempt recovery study.
// All three receipts are retained by the caller before sealing the archive.
async function archive({changeClean,denyRecovered=false,changePermissions=false,oldGrid=false}={}) {
  const session=await openSession(), original=planFor([2,2,2]), edited=planFor([4,4,4]);
  let prior;
  const stop=new AbortController(), calls=[];
  const host={
    authorize:()=>true,
    invoke(node,parents,signal,ports){
      calls.push(node.id);
      const value=node.id==='Join' ? [parents.Cell.artifact.value,parents.Sampling.artifact.value] : ports.label;
      return {value,receipt:{origin:'private fixture'}};
    },
    publish:()=>true
  };
  const interrupted=await runCheckpointedStudy(original,owner('Interrupted'),{
    ...host,publish(text,custody){
      prior={text,custody};
      stop.abort();
      return true;
    }
  },{},stop.signal);
  assert.equal(interrupted.settlement.record.cancelled,true);
  const recovered=await runCheckpointedStudy(edited,owner('Recovered'),{
    ...host,authorize:request=>!(denyRecovered && request.node.id==='Sampling'),
    authenticateInputRebind:()=>({owner:owner('Interrupted'),preflight:original})
  },prior);
  assert.deepEqual(recovered.reused,['Cell']);
  const cleanOwner=owner('Fresh');
  if(changePermissions)cleanOwner.permissionsSHA256=hash('revoked');
  const cleanPlan=oldGrid?original:edited;
  const clean=await runCheckpointedStudy(cleanPlan,cleanOwner,{
    ...host,
    invoke(node,...args){
      const outcome=host.invoke(node,...args);
      if(changeClean && node.id==='Sampling') outcome.value=[9,9,9];
      return outcome;
    }
  });
  assert.deepEqual(clean.reused,[]);
  assert.deepEqual(clean.dispatched,edited.order);
  if(!denyRecovered&&!changeClean&&!oldGrid)
    assert.deepEqual(clean.settlement.outputs,recovered.settlement.outputs);
  const callsBefore=[...calls];
  const pins=[];
  for(const [attempt,plan] of [[interrupted,original],[recovered,edited],[clean,cleanPlan]]){
    const {record,settlementSHA256}=attempt.settlement;
    const saved=await saveStudyAttempt(session,{expectedBinding:record.binding,
      expectedNodeIds:plan.order,record,recordedSHA256:settlementSHA256},projectId,session.state.project.revision,()=>true,attempt);
    assert.equal(saved.publicationAllowed,true);
    pins.push(settlementSHA256);
  }
  // Live authority can expire after the rows were recorded. Reopening the archive
  // never consults the release function, even when all three artifacts agree.
  const released=[];
  await assert.rejects(exportStudyAttemptPackage(session,projectId,4,()=>true,event=>{
    released.push(event.action);
    return event.action==='prepare';
  }),{code:'PERMISSION_DENIED'});
  assert.deepEqual(released,['prepare','release']);
  const pack=await exportStudyAttemptPackage(session,projectId,4,()=>true,()=>true);
  const reopened=await inspectStudyAttemptPackage(pack.text);
  assert.deepEqual(reopened.evidence.entries.map(entry=>entry.reuseObservation.status),['observed','observed','observed']);
  assert.deepEqual(reopened.evidence.entries[1].reuseObservation.reused,['Cell']);
  assert.deepEqual(reopened.evidence.entries[1].reuseObservation.dispatched,
    denyRecovered?[]:['Sampling','Join']);
  assert.ok(reopened.evidence.entries[1].reuseObservation.inputRevision);
  assert.equal(pack.text.includes(prior.custody.checkpointSHA256),false);
  assert.equal(pack.text.includes('private fixture'),false);
  const selection={projectId,revision:4,packageSHA256:pack.packageSHA256,
    beforeSHA256:pins[0],afterSHA256:pins[1],cleanSHA256:pins[2]};
  return {payload:pack.text,selection,calls,callsBefore};
}

function cli({payload,selection},flags=['--check-recovery']){
  const script=fileURLToPath(new URL('../apps/headless/commands/compare-study-attempts.mjs',import.meta.url));
  return spawnSync(process.execPath,[script,...flags],{input:JSON.stringify(selection)+'\n'+payload,
    timeout:9000,encoding:'utf8',windowsHide:true,env:{SystemRoot:process.env.SystemRoot,NODE_PATH:'',NODE_OPTIONS:''}});
}

test('interrupt, edit, recover, clean run and sealed reopen preserve all three positions',async()=>{
  const data=await archive();
  const result=await inspectStudyRecoveryParity(data.payload,data.selection);
  assert.deepEqual(result.positions.map(row=>row.position),[0,1,2]);
  assert.deepEqual(result.positions.map(row=>row.priorDigestMatches),[true,false,null]);
  assert.equal(result.inputChanged,true);
  assert.equal(result.matching,3);
  assert.equal(result.requested,3);
  assert.equal(result.allArtifactsMatch,true);
  assert.equal(result.independentRunVerified,false);
  assert.equal(result.executed,false);
  assert.equal(result.authority,'none');
  assert.equal(result.resumeAllowed,false);
  assert.equal(result.physicalValidation,false);
  assert.deepEqual(result.reuseObservation,{interrupted:{status:'observed',reusedCount:0,dispatchedCount:2,inputRevised:false},
    recovered:{status:'observed',reusedCount:1,dispatchedCount:2,inputRevised:true},
    clean:{status:'observed',reusedCount:0,dispatchedCount:3,inputRevised:false}});
  assert.ok(Object.isFrozen(result.positions[0]));
  const run=cli(data);
  assert.equal(run.status,0,run.stderr);
  assert.deepEqual(JSON.parse(run.stdout),result);
  assert.doesNotMatch(run.stdout,/private|Sampling|Recovered|Fresh|Join|Interrupted|[0-9a-f]{64}/);
  assert.deepEqual(data.calls,data.callsBefore);
  const pair={projectId:data.selection.projectId,revision:data.selection.revision,packageSHA256:data.selection.packageSHA256,
    beforeSHA256:data.selection.beforeSHA256,afterSHA256:data.selection.afterSHA256};
  const chronological=cli({payload:data.payload,selection:pair},[]);
  assert.equal(chronological.status,0,chronological.stderr);
  assert.deepEqual(JSON.parse(chronological.stdout).reuseObservation,{before:{status:'observed',reusedCount:0,
    dispatchedCount:2,inputRevised:false},after:{status:'observed',reusedCount:1,
    dispatchedCount:2,inputRevised:true}});
});

test('a changed branch and its join disagree without losing the unchanged sibling',async()=>{
  const {payload,selection}=await archive({changeClean:true});
  const report=await inspectStudyRecoveryParity(payload,selection);
  assert.equal(report.allArtifactsMatch,false);
  assert.deepEqual(report.positions.map(row=>row.outcome),['matching','different','different']);
  assert.deepEqual([report.matching,report.different,report.incomplete],[1,2,0]);
});

test('a denied operation and its skipped join never count as parity',async()=>{
  const {payload,selection}=await archive({denyRecovered:true});
  const report=await inspectStudyRecoveryParity(payload,selection);
  assert.equal(report.allArtifactsMatch,false);
  assert.deepEqual(report.positions.map(row=>row.recoveredStatus),['succeeded','failed','skipped']);
  assert.deepEqual([report.matching,report.different,report.incomplete],[1,0,2]);
});

test('independent custody, chronological order and a fixed live comparison scope are mandatory',async()=>{
  const data=await archive(),{selection:s,payload}=data;
  for(const edits of [{cleanSHA256:s.afterSHA256},{cleanSHA256:hash('unknown')},{packageSHA256:hash('wrong')},
    {afterSHA256:s.cleanSHA256,cleanSHA256:s.afterSHA256},{revision:3},{projectId:'project:elsewhere'},
    {rights:true},{beforeSHA256:s.afterSHA256,afterSHA256:s.beforeSHA256}]){
    await assert.rejects(inspectStudyRecoveryParity(payload,{...s,...edits}));
  }
  for(const config of [{oldGrid:true},{changePermissions:true}]){
    const modified=await archive(config);
    await assert.rejects(inspectStudyRecoveryParity(modified.payload,modified.selection),{code:'STALE_STUDY'});
  }
  const {cleanSHA256,...pair}=s;
  const wrong=cli({...data,selection:pair});
  assert.equal(wrong.status,1);assert.equal(wrong.stdout,'');
  assert.match(wrong.stderr,/^STUDY_HISTORY_REJECTED VALIDATION_FAILED\s*$/);
  assert.equal(cli(data,['--counts-only','--check-recovery']).status,1);
  const controller=new AbortController();
  const pending=inspectStudyRecoveryParity(payload,s,controller.signal);
  controller.abort();
  await assert.rejects(pending,{name:'AbortError'});
});

test('a cold stable sibling may dispatch when a partial checkpoint retained only its parent',async()=>{
  const session=await openSession(),stop=new AbortController();
  const graph={id:'PartialStableBranch',schemaVersion:2,nodes:[
    leaf('StableRoot','source'),
    {id:'StableColdChild',operator:'Map@1',parameters:{},bindings:[{port:'parent',node:'StableRoot',output:'result'}]},
    leaf('ChangedSampling','grid'),
    {id:'Join',operator:'Pair@1',parameters:{},bindings:[
      {port:'stable',node:'StableColdChild',output:'result'},
      {port:'changed',node:'ChangedSampling',output:'result'}
    ]}
  ],outputs:['Join','StableRoot','StableColdChild','ChangedSampling'],limits:{maxNodes:4,concurrency:1,
    timeoutMs:3000,runTimeoutMs:12000,maxArtifactBytes:4096,maxTotalArtifactBytes:16384,maxArtifactDepth:12}};
  const makePlan=grid=>{
    const inputs={source:{value:'stable'},grid};
    return {definition:graph,order:graph.nodes.map(row=>row.id),inputs,
      definitionSHA256:digest(graph),inputsSHA256:digest(inputs)};
  };
  const oldPlan=makePlan([1,1]),currentPlan=makePlan([2,2]);
  const host={authorize:()=>true,invoke(node,parents,signal,ports){
    return {value:node.id==='Join'?[parents.stable.artifact.value,parents.changed.artifact.value]
      :node.id==='StableColdChild'?parents.parent.artifact.value:ports.label,
      receipt:{fixture:'partial-checkpoint'}};
  },publish:()=>true};
  let prior;
  const interrupted=await runCheckpointedStudy(oldPlan,owner('PartialInterrupted'),{...host,publish(text,custody){
    prior={text,custody};stop.abort();return true;
  }},{},stop.signal);
  assert.equal(interrupted.settlement.record.cancelled,true);
  const recovered=await runCheckpointedStudy(currentPlan,owner('PartialRecovered'),{...host,
    authenticateInputRebind:()=>({owner:owner('PartialInterrupted'),preflight:oldPlan})},prior);
  assert.deepEqual(recovered.reused,['StableRoot']);
  assert.deepEqual(recovered.dispatched,['StableColdChild','ChangedSampling','Join'],
    JSON.stringify(recovered.settlement));
  assert.deepEqual(recovered.inputRevision.invalidated.map(row=>row.nodeId),['ChangedSampling','Join']);
  assert.deepEqual(recovered.inputRevision.eligible,['StableRoot']);
  const priorReceipt={expectedBinding:interrupted.settlement.record.binding,
    expectedNodeIds:oldPlan.order,record:interrupted.settlement.record,
    recordedSHA256:interrupted.settlement.settlementSHA256};
  const currentReceipt={expectedBinding:recovered.settlement.record.binding,
    expectedNodeIds:currentPlan.order,record:recovered.settlement.record,
    recordedSHA256:recovered.settlement.settlementSHA256};
  await saveStudyAttempt(session,priorReceipt,projectId,1,()=>true,interrupted);
  await saveStudyAttempt(session,currentReceipt,projectId,session.state.project.revision,()=>true,recovered);
  const pack=await exportStudyAttemptPackage(session,projectId,session.state.project.revision,()=>true,()=>true);
  const reopened=await inspectStudyAttemptPackage(pack.text);
  const saved=reopened.evidence.entries.find(row=>row.record?.binding.attemptId==='PartialRecovered');
  assert.equal(saved.status,'integrity-checked-untrusted');
  assert.deepEqual(saved.reuseObservation.reused,['StableRoot']);
  assert.deepEqual(saved.reuseObservation.dispatched,['StableColdChild','ChangedSampling','Join']);
  assert.deepEqual(saved.reuseObservation.inputRevision.eligible,['StableRoot']);
  assert.deepEqual(saved.reuseObservation.inputRevision.invalidated.map(row=>row.nodeId),['ChangedSampling','Join']);
  assert.equal(reopened.authority,'none');
  assert.equal(reopened.executed,false);
  assert.equal(reopened.evidence.resumeAllowed,false);
});
