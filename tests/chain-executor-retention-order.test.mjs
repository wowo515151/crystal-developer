import assert from 'node:assert/strict';
import { test } from 'node:test';
import { executePlannedChain, executePlannedMultiChain } from '../packages/chains/src/chain-executor.ts';
import { inspectJson } from '../packages/contracts/src/json.ts';
import { NativeScheduler } from '../packages/runner/src/scheduler.ts';
import { runCheckpointedStudy } from '../packages/chains/src/study-checkpoint.mjs';
import { canonical } from '../packages/imports/src/json.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';

const outcome = id => ({ value:{ id }, receipt:{ kind:'fixture' } });
const bytes = inspectJson(outcome('A')).bytes;
const limits = { maxNodes:8, concurrency:2, timeoutMs:2000, runTimeoutMs:4000,
  maxArtifactBytes:bytes, maxTotalArtifactBytes:bytes, maxArtifactDepth:10 };

function graph(version,ids,overrides={}) {
  const nodes=ids.map(id=>({ id, operator:'Fixture@1', parameters:{},
    ...(version===1 ? {binding:{input:'source'}} : {bindings:[{port:'value',input:'source'}]}) }));
  return { definition:{ id:'Ordered',schemaVersion:version,nodes,outputs:ids,limits:{...limits,...overrides} },
    inputs:{source:1},order:ids,definitionSHA256:'a'.repeat(64),inputsSHA256:'b'.repeat(64) };
}

for (const version of [1,2]) {
  test('v'+version+' retains the first planned output under reversed native completion', {timeout:5000},async()=>{
    const {maxArtifactBytes,maxTotalArtifactBytes,maxArtifactDepth}=limits;
    const execute=version===1 ? executePlannedChain : executePlannedMultiChain;
    const run=async slow=>{
      const gate=Promise.withResolvers(), released=Promise.withResolvers(), order=[];
      const scheduler=new class extends NativeScheduler {
        scheduleTracked(work,options) {
          const tracked=super.scheduleTracked(work,options);
          tracked.settled.then(released.resolve);
          return tracked;
        }
      }({concurrency:2});
      const result=execute(graph(version,['A','B']),async node=>{
        if(node.id===slow) await gate.promise;
        order.push(node.id);
        return outcome(node.id);
      },undefined,scheduler,{maxArtifactBytes,maxTotalArtifactBytes,maxArtifactDepth});
      try {
        await released.promise;
        assert.equal(scheduler.snapshot().available,1);
      } finally { gate.resolve(); }
      const report=await result;
      scheduler.close();
      assert.equal(order[1],slow);
      assert.equal(report.results[0].artifact.value.id,'A');
      assert.equal(report.results[1].code,'RESOURCE_LIMIT');
      assert.ok(!report.results[1].artifact && !report.results[1].receipt);
      return report;
    };
    assert.deepEqual(await run('A'),await run('B'));
  });
}

test('a fast sibling cannot consume the budget before a delayed dependency unlocks an earlier child',async()=>{
  const plan=graph(2,['A','B','C','D'],{maxTotalArtifactBytes:bytes*2});
  plan.definition.nodes[1].bindings=[{node:'A',port:'value',output:'result'}];
  plan.definition.nodes[3].bindings=[{node:'C',port:'value',output:'result'}];
  const starts=[];
  const result=await executePlannedMultiChain(plan,async node=>{
    starts.push(node.id);
    return outcome(node.id);
  });
  assert.deepEqual(result.results.map(row=>row.status),['succeeded','succeeded','failed','skipped']);
  assert.equal(result.results[2].code,'RESOURCE_LIMIT');
  assert.ok(!starts.includes('D'));
});

test('a failed operator leaves its bytes available for a later independent result',async()=>{
  const plan=graph(2,['A','B','C','D'],{concurrency:3,maxTotalArtifactBytes:bytes*2});
  const result=await executePlannedMultiChain(plan,async node=>{
    if(node.id==='B') throw new Error('synthetic failure');
    return outcome(node.id);
  });
  assert.deepEqual(result.results.map(row=>row.status),['succeeded','failed','succeeded','failed']);
  assert.equal(result.results[1].code,'OPERATOR_FAILED');
  assert.equal(result.results[3].code,'RESOURCE_LIMIT');
});

test('cancelling with a later candidate buffered discards it and holds the outstanding native slot',
  {timeout:5000},async()=>{
    const gate=Promise.withResolvers(), released=Promise.withResolvers(), controller=new AbortController();
    const scheduler=new class extends NativeScheduler {
      scheduleTracked(work,options) {
        const tracked=super.scheduleTracked(work,options);
        tracked.settled.then(released.resolve);
        return tracked;
      }
    }({concurrency:2});
    const started=[];
    const pending=executePlannedMultiChain(graph(2,['A','B','C']),async node=>{
      started.push(node.id);
      if(node.id==='A') await gate.promise;
      return outcome(node.id);
    },controller.signal,scheduler);
    try {
      await released.promise;
      controller.abort();
      const report=await pending;
      assert.deepEqual(started,['A','B']);
      assert.ok(report.results.every(row=>row.status==='cancelled' && !row.artifact && !row.receipt));
      assert.equal(scheduler.snapshot().held,1);
      gate.resolve();
      await scheduler.drained();
      assert.equal(scheduler.snapshot().available,2);
      assert.ok(report.outputs.every(row=>row.status==='cancelled' && !row.artifact));
    } finally { controller.abort(); gate.resolve(); scheduler.close(); }
  });

test('checkpoint and replay retain the same winner when two results compete for one slot',async()=>{
  const plan=graph(2,['A','B']);
  plan.definitionSHA256=await sha256Text(canonical(plan.definition));
  plan.inputsSHA256=await sha256Text(canonical(plan.inputs));
  const owner=attemptId=>({studyId:'Order',attemptId,methodSHA256:'a'.repeat(64),
    environmentSHA256:'b'.repeat(64),runtimeSHA256:'c'.repeat(64),
    permissionsSHA256:'d'.repeat(64),sourceSHA256:'e'.repeat(64)});
  const records=[];
  const host={ authorize:()=>true,invoke:node=>outcome(node.id),
    publish(text,custody) { records.push({text,custody}); return true; } };
  const first=await runCheckpointedStudy(plan,owner('Initial'),host);
  assert.equal(first.settlement.results[1].code,'RESOURCE_LIMIT');
  const saved=records.at(-1);
  assert.deepEqual(JSON.parse(saved.text).completed.map(row=>row.id),['A']);
  const replay=await runCheckpointedStudy(plan,owner('Replay'),host,saved);
  assert.deepEqual(replay.reused,['A']);
  assert.deepEqual(replay.dispatched,['B']);
  assert.deepEqual(replay.settlement.outputs,first.settlement.outputs);
  const altered=JSON.parse(saved.text);
  altered.completed[0].receipt.kind='different';
  let authorized=0;
  await assert.rejects(runCheckpointedStudy(plan,owner('Corrupt'),{...host,authorize(){authorized++;return true;}},
    {...saved,text:canonical(altered)}),{code:'STALE_CHECKPOINT'});
  assert.equal(authorized,0);
});
