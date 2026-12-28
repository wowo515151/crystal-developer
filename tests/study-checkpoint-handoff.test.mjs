import test from 'node:test';
import assert from 'node:assert/strict';
import { runCheckpointedStudy } from '../packages/chains/src/study-checkpoint.mjs';
import { NativeScheduler } from '../packages/runner/src/scheduler.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';
import { canonical } from '../packages/imports/src/json.ts';

const hash=value=>sha256Text(canonical(value));
const owner=attemptId=>({studyId:'Bounded',attemptId,methodSHA256:'a'.repeat(64),
  environmentSHA256:'b'.repeat(64),runtimeSHA256:'c'.repeat(64),
  permissionsSHA256:'d'.repeat(64),sourceSHA256:'e'.repeat(64)});
async function graph(names=['Only'],input='source',timeoutMs=2500){
  const nodes=names.map((id,index)=>({id,operator:'Label@1',parameters:{},
    bindings:[index===0 ? {port:'source',input:'input'} : {port:'prior',node:names[index-1],output:'result'}]}));
  const definition={id:'Handoff',schemaVersion:2,nodes,outputs:[names.at(-1)],
    limits:{maxNodes:8,concurrency:1,timeoutMs,runTimeoutMs:14000,
      maxArtifactBytes:4096,maxTotalArtifactBytes:8192,maxArtifactDepth:12}};
  const inputs={input};
  return {definition,order:names,inputs,definitionSHA256:await hash(definition),inputsSHA256:await hash(inputs)};
}
const host={authorize:()=>true,invoke:node=>({value:{name:node.id},receipt:{local:true}}),publish:()=>true};

test('abort during an unacknowledged terminal save withholds output and leaves the last accepted predecessor intact',
  {timeout:5000},async()=>{
  const plan=await graph(['Root','Output']);
  const gate=Promise.withResolvers(),began=Promise.withResolvers(),abort=new AbortController();
  const writes=[];
  const pending=runCheckpointedStudy(plan,owner('Delayed'),{...host,
    publish(text,custody,previous,task){
      writes.push({text,custody,previous});
      if(writes.length===1)return true;
      began.resolve(task);
      return gate.promise;
    }
  },{},abort.signal);
  const task=await began.promise;
  abort.abort();
  assert.equal(task.aborted,true);
  const result=await pending;
  assert.equal(writes.length,2);
  assert.equal(writes[1].previous,writes[0].custody.checkpointSHA256);
  assert.equal(result.publicationUnconfirmed,true);
  assert.equal(result.terminalRetention,'unconfirmed');
  assert.equal(result.lastCheckpointSHA256,writes[0].custody.checkpointSHA256);
  assert.equal(result.settlement.record.cancelled,true);
  assert.deepEqual(result.settlement.outputs,[]);
  assert.deepEqual(result.settlement.retained.map(row=>row.id),plan.order);
  assert.equal(result.settlement.settlementSHA256,await hash(result.settlement.record));
  gate.resolve(true);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(result.lastCheckpointSHA256,writes[0].custody.checkpointSHA256);
  assert.equal(result.publicationUnconfirmed,true);
  assert.equal(writes.length,2);
});

test('an unresponsive terminal writer hits the declared handoff budget and late rejection is consumed',
  {timeout:5000},async()=>{
  const plan=await graph(['Only'],'bounded',120);
  const gate=Promise.withResolvers();
  let writes=0,task;
  const report=await runCheckpointedStudy(plan,owner('Unresponsive'),{...host,
    publish(_text,_receipt,_prior,signal){writes++;task=signal;return gate.promise;}
  });
  assert.equal(writes,1);
  assert.equal(task.aborted,true);
  assert.equal(report.publicationUnconfirmed,true);
  assert.equal(report.terminalRetention,'unconfirmed');
  assert.equal(report.lastCheckpointSHA256,null);
  assert.equal(report.settlement.record.cancelled,false);
  assert.deepEqual(report.settlement.retained.map(row=>row.id),['Only']);
  assert.equal(report.settlement.outputs[0].status,'succeeded');
  gate.reject(Error('late host failure'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(writes,1);
});

test('a parent write timed out by the executor cannot stall terminal accounting or relinquish the native slot early',
  {timeout:5000},async()=>{
  const plan=await graph(['Parent','Child'],'cohort',130);
  const scheduler=new NativeScheduler({concurrency:1});
  const gate=Promise.withResolvers(), started=[];
  let writes=0;
  const result=await runCheckpointedStudy(plan,owner('Timeout'),{...host,
    authorize({node}){started.push(node.id);return true;},
    publish(){writes++;return gate.promise;}
  },{},undefined,scheduler);
  assert.deepEqual(started,['Parent']);
  assert.equal(result.settlement.results[1].status,'timed-out');
  assert.equal(result.publicationUnconfirmed,true);
  assert.equal(result.lastCheckpointSHA256,null);
  assert.equal(result.terminalRetention,'unconfirmed');
  assert.equal(scheduler.snapshot().running,1);
  assert.equal(scheduler.snapshot().available,0);
  assert.equal(writes,1);
  gate.resolve(true);
  await scheduler.drained();
  assert.equal(scheduler.snapshot().running,0);
  assert.equal(result.lastCheckpointSHA256,null);
  assert.equal(writes,1);
});

test('cancel while waiting for retained preflight evidence never starts execution', {timeout:5000}, async()=>{
  let resume;
  await runCheckpointedStudy(await graph(),owner('Previous'),{...host,
    publish(text,custody){resume={text,custody};return true;}
  });
  const controller=new AbortController(), gate=Promise.withResolvers(), seen=Promise.withResolvers();
  let calls=0;
  const next=await graph(['Only'],'changed');
  const pending=runCheckpointedStudy(next,owner('Rebind'),{
    authenticateInputRebind(_info,signal){seen.resolve(signal);return gate.promise;},
    authorize(){calls++;return true;},invoke(){calls++;},publish(){calls++;}
  },resume,controller.signal);
  assert.equal(await seen.promise,controller.signal);
  controller.abort();
  await assert.rejects(pending,{code:'CANCELLED'});
  gate.reject(Error('late custody loss'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls,0);
});

test('a denied late edit lookup has a deadline even with no caller cancellation', {timeout:5000},async()=>{
  let resume;
  await runCheckpointedStudy(await graph(['Only'],'one',160),owner('FirstLookup'),{...host,
    publish(text,custody){resume={text,custody};return true;}
  });
  const gate=Promise.withResolvers();
  let callbackSignal,count=0;
  await assert.rejects(runCheckpointedStudy(await graph(['Only'],'two',160),owner('ChangedLookup'),{
    authenticateInputRebind(_info,signal){callbackSignal=signal;return gate.promise;},
    authorize(){count++;return true;},invoke(){count++;},publish(){count++;}
  },resume),{code:'TIMED_OUT'});
  assert.equal(callbackSignal.aborted,true);
  gate.resolve(null);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(count,0);
});

test('an immediate positive write still binds if the view closes before its acknowledgement returns',async()=>{
  const abort=new AbortController();
  let observed;
  const result=await runCheckpointedStudy(await graph(),owner('Stored'),{...host,
    publish(_text,custody){observed=custody;abort.abort();return true;}
  },{},abort.signal);
  assert.equal(result.lastCheckpointSHA256,observed.checkpointSHA256);
  assert.equal(result.publicationUnconfirmed,false);
  assert.equal(result.terminalRetention,'stored');
  assert.deepEqual(result.settlement.outputs,[]);
  assert.equal(result.settlement.record.cancelled,true);
});

test('synchronous loss of authority during publication produces no unhandled stopper rejection',async()=>{
  const abort=new AbortController();
  const result=await runCheckpointedStudy(await graph(),owner('Abandon'),{...host,
    publish(){abort.abort();throw Error('transport stopped');}
  },{},abort.signal);
  assert.equal(result.terminalRetention,'unconfirmed');
  assert.equal(result.publicationUnconfirmed,true);
  assert.equal(result.lastCheckpointSHA256,null);
  assert.deepEqual(result.settlement.outputs,[]);
  await new Promise(resolve=>setImmediate(resolve));
});
