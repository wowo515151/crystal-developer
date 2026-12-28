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

test('authorization cannot outlive the node budget while the run is still active', async t=>{
  const plan=await graph(['Only'],'authority',1000);
  let now=0;
  t.mock.method(performance,'now',()=>now);
  const calls=[];
  const result=await runCheckpointedStudy(plan,owner('LateAuthority'),{...host,
    authorize(){now+=1001;return true;},
    invoke(node){calls.push(node.id);return host.invoke(node);},
    publish(){calls.push('write');return true;}
  });
  assert.deepEqual(calls,[]);
  assert.deepEqual(result.dispatched,[]);
  assert.equal(result.settlement.results[0].status,'timed-out');
  assert.deepEqual(result.settlement.outputs,[{id:'Only',status:'timed-out',code:'TIMED_OUT'}]);
  assert.equal(result.lastCheckpointSHA256,null);
});

test('an expired reuse grant cannot release an authenticated artifact', async t=>{
  const plan=await graph(['Only'],'saved',1000);
  let now=0, saved;
  t.mock.method(performance,'now',()=>now);
  await runCheckpointedStudy(plan,owner('Original'),{...host,
    publish(text,custody){saved={text,custody};return true;}
  });
  assert.ok(saved);
  const actions=[];
  const result=await runCheckpointedStudy(plan,owner('Review'),{...host,
    authorize({action}){actions.push(action);now=1000;return true;}
  },saved);
  assert.deepEqual(actions,['reuse']);
  assert.deepEqual(result.reused,[]);
  assert.deepEqual(result.dispatched,[]);
  assert.deepEqual(result.settlement.retained,[]);
  assert.equal(result.settlement.results[0].status,'timed-out');
  assert.equal(result.lastCheckpointSHA256,null,'this attempt never published a checkpoint');
});

test('a queued node loses authority before dispatch even when the scheduler timer is delayed', async t=>{
  const plan=await graph(['Only'],'queue',1000);
  let now=0;
  t.mock.method(performance,'now',()=>now);
  const scheduler=new NativeScheduler({concurrency:1,maxQueued:1});
  const gate=Promise.withResolvers();
  const held=scheduler.schedule(()=>gate.promise,{runId:'Occupied'});
  let requests=0;
  const pending=runCheckpointedStudy(plan,owner('LateQueue'),{...host,
    authorize(){requests++;return true;}
  },{},undefined,scheduler);
  try {
    for(let i=0;i<100&&scheduler.snapshot().queued===0;i++)await new Promise(resolve=>setImmediate(resolve));
    assert.equal(scheduler.snapshot().queued,1);
    now=1000;
  } finally {
    gate.resolve();
    await held;
  }
  const result=await pending;
  await scheduler.drained();
  assert.equal(requests,0);
  assert.deepEqual(result.dispatched,[]);
  assert.equal(result.settlement.results[0].status,'timed-out');
  assert.equal(scheduler.snapshot().running,0);
});

test('a late operator value cannot enter a checkpoint or feed its descendant', async t=>{
  const plan=await graph(['Source','Dependent'],'late',1000);
  let now=0;
  t.mock.method(performance,'now',()=>now);
  const writes=[];
  const result=await runCheckpointedStudy(plan,owner('LateResult'),{...host,
    invoke(node){now=1001;return host.invoke(node);},
    publish(text){writes.push(text);return true;}
  });
  assert.deepEqual(result.dispatched,['Source']);
  assert.deepEqual(result.settlement.results.map(row=>row.status),['timed-out','skipped']);
  assert.deepEqual(result.settlement.retained,[]);
  assert.deepEqual(writes,[]);
});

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
  const callbackSignal=await seen.promise;
  assert.notEqual(callbackSignal,controller.signal);
  controller.abort();
  assert.equal(callbackSignal.aborted,true,'caller cancellation propagates synchronously to the bounded callback signal');
  assert.equal(controller.signal.aborted,true);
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

test('a live caller signal cannot hide the scheduler timeout during pre-dispatch rebind', {timeout:5000}, async()=>{
  let resume;
  await runCheckpointedStudy(await graph(['Only'],'original',120),owner('PreviousReceipt'),{...host,
    publish(text,custody){resume={text,custody};return true;}
  });
  const scheduler=new NativeScheduler({concurrency:1,maxQueued:1}), caller=new AbortController();
  const gate=Promise.withResolvers(), observed=Promise.withResolvers();let calls=0;
  const changed=await graph(['Only'],'changed',120);
  const pending=runCheckpointedStudy(changed,owner('BoundedLookup'),{
    authenticateInputRebind(_info,signal){observed.resolve(signal);return gate.promise;},
    authorize(){calls++;return true;},invoke(){calls++;},publish(){calls++;}
  },resume,caller.signal,undefined,scheduler);
  const callbackSignal=await observed.promise;
  assert.notEqual(callbackSignal,caller.signal,'the host receives the scheduler-derived deadline signal');
  await assert.rejects(pending,{code:'TIMED_OUT'});
  assert.equal(callbackSignal.aborted,true);
  assert.equal(caller.signal.aborted,false,'an internal deadline does not mutate the caller controller');
  assert.equal(scheduler.snapshot().running,1,'the timed-out lookup retains its handoff slot until settlement');
  assert.equal(calls,0);
  gate.resolve(null);
  await scheduler.drained();
  assert.equal(scheduler.snapshot().running,0);
  assert.equal(calls,0);
});

test('a second study waits behind a timed-out terminal writer until that writer truly settles', {timeout:5000}, async()=>{
  const scheduler=new NativeScheduler({concurrency:1,maxQueued:1});
  const firstGate=Promise.withResolvers(), firstPlan=await graph(['Only'],'first',120);
  const first=await runCheckpointedStudy(firstPlan,owner('FirstWriter'),{...host,
    publish(){return firstGate.promise;}
  },{},undefined,undefined,scheduler);
  assert.equal(first.terminalRetention,'unconfirmed');
  assert.equal(scheduler.snapshot().running,1);
  const caller=new AbortController(),secondPlan=await graph(['Only'],'second',1000);
  let secondWrites=0;
  const secondPromise=runCheckpointedStudy(secondPlan,owner('SecondWriter'),{...host,
    publish(){secondWrites++;return true;}
  },{},caller.signal,undefined,scheduler);
  for(let i=0;i<100&&scheduler.snapshot().queued===0;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(scheduler.snapshot().running,1);
  assert.equal(scheduler.snapshot().queued,1);
  assert.equal(secondWrites,0,'the second publisher cannot run while the first write is unresolved');
  caller.abort();
  const cancelled=await secondPromise;
  assert.equal(cancelled.terminalRetention,'cancelled');
  assert.equal(secondWrites,0);
  assert.equal(scheduler.snapshot().running,1);
  firstGate.resolve(true);
  await scheduler.drained();
  const third=await runCheckpointedStudy(await graph(['Only'],'third',1000),owner('ThirdWriter'),{...host,
    publish(){return true;}
  },{},undefined,undefined,scheduler);
  assert.equal(third.terminalRetention,'stored');
  assert.equal(scheduler.snapshot().running,0);
});

test('a full host-only handoff queue withholds a new terminal write without mislabeling artifact size', {timeout:5000}, async()=>{
  const scheduler=new NativeScheduler({concurrency:1,maxQueued:0}),gate=Promise.withResolvers();
  const first=await runCheckpointedStudy(await graph(['Only'],'first',120),owner('CapacityHolder'),{...host,
    publish(){return gate.promise;}
  },{},undefined,undefined,scheduler);
  assert.equal(first.terminalRetention,'unconfirmed');
  let writes=0;
  const blocked=await runCheckpointedStudy(await graph(['Only'],'blocked',1000),owner('CapacityBlocked'),{...host,
    publish(){writes++;return true;}
  },{},undefined,undefined,scheduler);
  assert.equal(blocked.terminalRetention,'capacity-held');
  assert.equal(blocked.publicationUnconfirmed,false);
  assert.equal(writes,0);
  assert.equal(scheduler.snapshot().running,1);
  gate.resolve(true);
  await scheduler.drained();
});

test('handoff timeout includes queue residence and does not late-adopt a queued publisher', {timeout:5000}, async()=>{
  const scheduler=new NativeScheduler({concurrency:1,maxQueued:1}),gate=Promise.withResolvers();
  const first=await runCheckpointedStudy(await graph(['Only'],'first',120),owner('HeldWriter'),{...host,
    publish(){return gate.promise;}
  },{},undefined,undefined,scheduler);
  assert.equal(first.terminalRetention,'unconfirmed');
  let writes=0;
  const queued=runCheckpointedStudy(await graph(['Only'],'queued',160),owner('QueuedDeadline'),{...host,
    publish(){writes++;return true;}
  },{},undefined,undefined,scheduler);
  for(let i=0;i<100&&scheduler.snapshot().queued===0;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(scheduler.snapshot().queued,1);
  const timeoutResult=await queued;
  assert.equal(timeoutResult.terminalRetention,'timed-out');
  assert.equal(writes,0);
  assert.equal(scheduler.snapshot().running,1);
  assert.equal(scheduler.snapshot().queued,0);
  gate.resolve(true);
  await scheduler.drained();
  assert.equal(writes,0);
});

test('elapsed deadline is checked when a delayed scheduler timer would otherwise start queued host work', {timeout:5000}, async()=>{
  const timers=[];
  const clock={after(milliseconds,callback){const entry={milliseconds,callback,cancelled:false};timers.push(entry);return()=>{entry.cancelled=true;}}};
  const scheduler=new NativeScheduler({concurrency:1,maxQueued:1,clock}),firstGate=Promise.withResolvers(),firstWrite=Promise.withResolvers();
  const firstPromise=runCheckpointedStudy(await graph(['Only'],'first',500),owner('DelayedClockFirst'),{...host,
    publish(){firstWrite.resolve();return firstGate.promise;}
  },{},undefined,undefined,scheduler);
  for(let i=0;i<100&&scheduler.snapshot().running===0;i++)await new Promise(resolve=>setImmediate(resolve));
  await firstWrite.promise;
  assert.equal(timers.length,1);
  timers[0].callback();
  const first=await firstPromise;
  assert.equal(first.terminalRetention,'unconfirmed');
  let writes=0;
  const queued=runCheckpointedStudy(await graph(['Only'],'queued',20),owner('DelayedClockQueued'),{...host,
    publish(){writes++;return true;}
  },{},undefined,undefined,scheduler);
  for(let i=0;i<100&&scheduler.snapshot().queued===0;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(scheduler.snapshot().queued,1);
  await new Promise(resolve=>setTimeout(resolve,35));
  assert.equal(scheduler.snapshot().queued,1,'the fake clock has not delivered its timer');
  firstGate.resolve(true);
  const delayed=await queued;
  assert.equal(delayed.terminalRetention,'timed-out');
  assert.equal(writes,0,'elapsed-time preflight rejects before the delayed queued callback starts');
  await scheduler.drained();
});

test('elapsed deadline is checked before adopting an already-resolved asynchronous lookup', {timeout:5000}, async()=>{
  let resume;
  await runCheckpointedStudy(await graph(['Only'],'original',100),owner('DelayedResponsePrior'),{...host,
    publish(text,custody){resume={text,custody};return true;}
  });
  const caller=new AbortController(),scheduler=new NativeScheduler({concurrency:1}),seen=Promise.withResolvers();
  const pending=runCheckpointedStudy(await graph(['Only'],'changed',100),owner('DelayedResponseCurrent'),{
    authenticateInputRebind(_info,signal){seen.resolve(signal);const until=performance.now()+140;while(performance.now()<until){}return Promise.resolve(null);},
    authorize(){throw Error('not dispatched');},invoke(){throw Error('not dispatched');},publish(){throw Error('not dispatched');}
  },resume,caller.signal,undefined,scheduler);
  const derived=await seen.promise;
  await assert.rejects(pending,{code:'TIMED_OUT'});
  assert.equal(derived.aborted,false,'the lookup settled synchronously before the delayed timer could fire');
  assert.equal(caller.signal.aborted,false);
  assert.equal(scheduler.snapshot().running,0);
});

test('a delayed timer cannot late-adopt an already-resolved asynchronous terminal write', {timeout:5000}, async()=>{
  const scheduler=new NativeScheduler({concurrency:1,clock:{after(){return()=>{};}}});
  const report=await runCheckpointedStudy(await graph(['Only'],'late-write',100),owner('LateAsyncPublisher'),{...host,
    publish(){const until=performance.now()+140;while(performance.now()<until){}return Promise.resolve(true);}
  },{},undefined,undefined,scheduler);
  assert.equal(report.publicationUnconfirmed,true);
  assert.equal(report.lastCheckpointSHA256,null);
  assert.equal(report.terminalRetention,'unconfirmed');
  await scheduler.drained();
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
