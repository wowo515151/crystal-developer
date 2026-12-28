import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { canonical } from '../packages/imports/src/json.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { saveStudyAttempt, exportStudyAttemptPackage } from '../apps/headless/src/study-attempt-project.mjs';
import { runCheckpointedStudy } from '../packages/chains/src/study-checkpoint.mjs';
import { runMolecularStudy, inspectMolecularRecovery } from '../apps/headless/src/molecular-study.mjs';
import { retainedMolecularSample } from '../packages/chains/src/molecular-compatibility.mjs';
import { verifyStudyRecoveryArtifacts } from '../apps/headless/src/compare-study-attempts.mjs';

const hash=text=>createHash('sha256').update(text).digest('hex');
const digest=value=>hash(canonical(value));
const projectId='project:inventory-history';
const owner=attemptId=>({studyId:'History',attemptId,sourceSHA256:hash('fixture inventory'),
  methodSHA256:hash('copy labels'),runtimeSHA256:hash(process.version),environmentSHA256:hash('fixture-only'),
  permissionsSHA256:hash('live test policy')});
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
function cli({payload,selection},flags=['--check-recovery']){
  const script=fileURLToPath(new URL('../apps/headless/commands/compare-study-attempts.mjs',import.meta.url));
  return spawnSync(process.execPath,[script,...flags],{input:JSON.stringify(selection)+'\n'+payload,
    timeout:9000,encoding:'utf8',windowsHide:true,env:{SystemRoot:process.env.SystemRoot,NODE_PATH:'',NODE_OPTIONS:''}});
}

// This exact private receipt remains in its recorded project-root location.
// If unavailable, this dedicated file fails instead of qualifying synthetic tests.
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
    const report=await inspectMolecularRecovery(pack.text,{projectId,revision:4,packageSHA256:pack.packageSHA256,
      beforeSHA256:pins[0],afterSHA256:pins[1],cleanSHA256:pins[2]},receiptText,input);
    assert.equal(report.requestCounts.requested,direction==='record-first'?4:3);
    const custody={projectId,revision:4,packageSHA256:pack.packageSHA256,
      beforeSHA256:pins[0],afterSHA256:pins[1],cleanSHA256:pins[2]};
    const {binding,rows}=clean.settlement.record;
    const expected={definitionSHA256:binding.definitionSHA256,inputsSHA256:binding.inputsSHA256,
      artifacts:rows.map(row=>({id:row.id,sha256:row.artifactSHA256}))};
    const checked=await verifyStudyRecoveryArtifacts(pack.text,custody,expected);
    assert.equal(checked.allArtifactsMatch,true);
    assert.equal(checked.positions[0].priorDigestMatches,true);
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
    assert.equal(reopened.requestCounts.requested,direction==='record-first'?4:3);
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
    await assert.rejects(inspectMolecularRecovery(pack.text,custody,receiptText,{...input,requests:[]}),{code:'VALIDATION_FAILED'});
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
