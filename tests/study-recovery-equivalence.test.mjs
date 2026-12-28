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
import { saveStudyAttempt, exportStudyAttemptPackage }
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
      expectedNodeIds:plan.order,record,recordedSHA256:settlementSHA256},projectId,session.state.project.revision,()=>true);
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
  assert.ok(Object.isFrozen(result.positions[0]));
  const run=cli(data);
  assert.equal(run.status,0,run.stderr);
  assert.deepEqual(JSON.parse(run.stdout),result);
  assert.doesNotMatch(run.stdout,/private|Sampling|Recovered|Fresh|Join|Interrupted|[0-9a-f]{64}/);
  assert.deepEqual(data.calls,data.callsBefore);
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

import { readFileSync } from 'node:fs';
import { runMolecularStudy, inspectMolecularRecovery } from '../apps/headless/src/molecular-study.mjs';
import { retainedMolecularSample } from '../packages/chains/src/molecular-compatibility.mjs';

const receiptText=readFileSync(new URL('../../'+retainedMolecularSample.path,import.meta.url),'utf8');
for(const direction of ['record-first','method-first']){
  test(direction+' preserves molecular request positions through custody and inert reopen',async()=>{
    const selectors=direction==='record-first'?['9250','9250','145068','missing']:
      ['pair-distance-histogram@1','openchemlib-mmff94','pair-distance-histogram@1'];
    const key=direction==='record-first'?'recordCid':'methodId';
    const requests=selectors.map((selector,i)=>({requestId:'private-slot-'+i,[key]:selector}));
    const input={direction,requests}, stop=new AbortController();
    let checkpoint;
    const host={authorize:()=>true,publish:()=>true};
    const run=(id,policy=host,resume={},signal)=>runMolecularStudy(receiptText,input,
      {...owner(id),sourceSHA256:hash(receiptText),methodSHA256:hash('molecular metadata')},policy,resume,signal);
    const interrupted=await run('Interrupted',{...host,publish(text,custody){
      checkpoint={text,custody};
      stop.abort();
      return true;
    }},{},stop.signal);
    assert.equal(interrupted.settlement.record.cancelled,true);
    assert.deepEqual(interrupted.settlement.outputs,[]);
    await assert.rejects(runMolecularStudy(receiptText,{direction,requests:[...requests].reverse()},
      {...owner('Reordered'),sourceSHA256:hash(receiptText),methodSHA256:hash('molecular metadata')},
      host,checkpoint),{code:'STALE_CHECKPOINT'});
    await assert.rejects(runMolecularStudy(receiptText+' ',input,owner('Changed'),host,checkpoint),
      {code:'STALE_RECEIPT'});
    const recovered=await run('Recovered',host,checkpoint);
    const clean=await run('Fresh');
    assert.deepEqual(recovered.reused,['Inventory']);
    assert.deepEqual(recovered.dispatched,['Coverage']);
    assert.deepEqual(clean.dispatched,['Inventory','Coverage']);
    assert.deepEqual(clean.settlement.outputs,recovered.settlement.outputs);
    const [inventory,coverage]=recovered.settlement.retained.map(row=>row.artifact.value);
    assert.deepEqual(inventory,interrupted.settlement.retained[0].artifact.value);
    assert.deepEqual(inventory.rows.map(row=>row.requestId),requests.map(row=>row.requestId));
    assert.deepEqual(inventory.rows.map(row=>row.selector),selectors);
    assert.equal(inventory.rows.at(direction==='record-first'?1:2).duplicateOf,requests[0].requestId);
    if(direction==='record-first')assert.equal(inventory.rows.at(-1).disposition,'unavailable');
    assert.deepEqual(coverage,inventory.accounting);
    assert.equal(coverage.completed,0);
    assert.equal(inventory.evidence.scientificAdmission,false);
    const denied=await run('Denied',{...host,authorize:event=>event.action!=='reuse'},checkpoint);
    assert.deepEqual(denied.reused,[]);
    assert.deepEqual(denied.dispatched,[]);
    const session=await openSession(), pins=[];
    for(const {settlement} of [interrupted,recovered,clean]){
      const {record,settlementSHA256}=settlement;
      const saved=await saveStudyAttempt(session,{expectedBinding:record.binding,
        expectedNodeIds:['Inventory','Coverage'],record,recordedSHA256:settlementSHA256},
        projectId,session.state.project.revision,()=>true);
      assert.equal(saved.publicationAllowed,true);
      pins.push(settlementSHA256);
    }
    const pack=await exportStudyAttemptPackage(session,projectId,4,()=>true,()=>true);
    assert.equal(pack.text.includes('private-slot-'),false);
    const report=await inspectStudyRecoveryParity(pack.text,{projectId,revision:4,packageSHA256:pack.packageSHA256,
      beforeSHA256:pins[0],afterSHA256:pins[1],cleanSHA256:pins[2]});
    assert.equal(report.allArtifactsMatch,true);
    assert.equal(report.positions[0].priorDigestMatches,true);
    assert.equal(report.requested,2);
    const custody={projectId,revision:4,packageSHA256:pack.packageSHA256,
      beforeSHA256:pins[0],afterSHA256:pins[1],cleanSHA256:pins[2]};
    const {binding,rows}=clean.settlement.record;
    const expected={definitionSHA256:binding.definitionSHA256,inputsSHA256:binding.inputsSHA256,
      artifacts:rows.map(row=>({id:row.id,sha256:row.artifactSHA256}))};
    const checked=await verifyStudyRecoveryArtifacts(pack.text,custody,expected);
    assert.equal(checked.allArtifactsMatch,true);
    for(const index of [0,1]){
      const stale=structuredClone(expected);
      stale.artifacts[index].sha256=hash('different content');
      await assert.rejects(verifyStudyRecoveryArtifacts(pack.text,custody,stale),{code:'STALE_SETTLEMENT'});
    }
    await assert.rejects(verifyStudyRecoveryArtifacts(pack.text,custody,
      {...expected,artifacts:expected.artifacts.slice(0,1)}),{code:'STALE_SETTLEMENT'});
    const roster=structuredClone(input);
    const pending=inspectMolecularRecovery(pack.text,custody,receiptText,roster);
    roster.requests.reverse();
    const reopened=await pending;
    assert.equal(reopened.requested,requests.length);
    assert.equal(reopened.uniqueSourceRecordCount,direction==='record-first'?2:8);
    assert.deepEqual(reopened.positions.map(row=>row.disposition),inventory.rows.map(row=>row.disposition));
    assert.equal(reopened.positions[direction==='record-first'?1:2].duplicateOfPosition,0);
    assert.equal(reopened.positions[0].pairs.length,direction==='record-first'?2:8);
    assert.equal(reopened.positions[0].firstFailure,'SOURCE_RIGHTS_UNASSESSED');
    assert.equal(reopened.completed,0);
    assert.equal(reopened.authority,'none');
    assert.equal(reopened.resumeAllowed,false);
    assert.equal(JSON.stringify(reopened).includes('private-slot-'),false);
    assert.ok(Object.isFrozen(reopened.positions[0].pairs));
    await assert.rejects(inspectMolecularRecovery(pack.text,custody,receiptText,roster),{code:'STALE_SETTLEMENT'});
    await assert.rejects(inspectMolecularRecovery(pack.text,{...custody,cleanSHA256:pins[1]},receiptText,input),
      {code:'VALIDATION_FAILED'});
    await assert.rejects(inspectMolecularRecovery(pack.text,custody,receiptText+' ',input));
    const aborted=AbortSignal.abort();
    await assert.rejects(inspectMolecularRecovery(pack.text,custody,receiptText,input,aborted),{name:'AbortError'});
    const review=(selection,requests,receipt,body=pack.text)=>cli({
      selection,payload:JSON.stringify(requests)+'\r\n'+JSON.stringify(receipt)+'\n'+body
    },['--check-molecular-recovery']);
    const result=review(custody,input,receiptText);
    assert.equal(result.status,0,result.stderr);
    assert.equal(result.stderr,'');
    assert.deepEqual(JSON.parse(result.stdout),reopened);
    assert.equal(reopened.requestCounts.returned,direction==='record-first'?2:0);
    assert.equal(reopened.requestCounts.identityMatched,direction==='record-first'?2:0);
    assert.equal(reopened.requestCounts.dispositions.duplicate,1);
    assert.equal(reopened.requestCounts.permitted,0);
    assert.equal(reopened.requestCounts.independentlyVerified,0);
    assert.equal(reopened.source.status,'retained-summary-only');
    assert.equal(reopened.source.sourceCommit,retainedMolecularSample.sourceCommit);
    assert.equal(reopened.source.receiptSHA256,retainedMolecularSample.sha256);
    assert.equal(reopened.positions[0].permitted,false);
    assert.equal(reopened.positions[0].parsed,false);
    assert.equal(result.stdout.includes(selectors[0]+'"'),false);
    for(const rejection of [
      review(custody,roster,receiptText),
      review(custody,input,receiptText+' '),
      review(custody,input,receiptText+'x'.repeat(65536)),
      review(custody,{...input,path:'private-slot-'},receiptText),
      review(custody,input,receiptText,pack.text+'!'),
      cli({payload:pack.text,selection:custody},['--check-molecular-recovery','--counts-only'])
    ]){
      assert.equal(rejection.status,1);
      assert.equal(rejection.stdout,'');
      assert.match(rejection.stderr,/^STUDY_HISTORY_REJECTED (VALIDATION_FAILED|STALE_SETTLEMENT|STALE_STUDY|RESOURCE_LIMIT)\s*$/);
    }
    assert.equal(report.resumeAllowed,false);
  });
}
