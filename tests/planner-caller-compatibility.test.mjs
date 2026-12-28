import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { NativeScheduler } from '../packages/runner/src/scheduler.ts';
import { inspectJson } from '../packages/contracts/src/json.ts';
import { canonical } from '../packages/imports/src/json.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';
import { orderTypedChain, executePlannedChain, planMultiChainInvalidation,
  checkMultiChainNodeRetention } from '../packages/chains/src/chain-executor.ts';

const limits={maxNodes:4,concurrency:1,timeoutMs:2000,runTimeoutMs:4000};
const operator={echo:{input:'token',output:'token',kind:'inert',method:'pass-through'}};
const slot=(id,binding)=>({id,operator:'echo',parameters:{},binding});
const start=slot('first',{input:'source'}),end=slot('last',{node:'first',port:'result'});
const validate=(_node,input,port)=>{assert.equal(input,'source');assert.equal(port,'token');};
test('a binding cannot simultaneously be a source and an edge',()=>{
  const order=(nodes,outputs=['last'])=>orderTypedChain(nodes,outputs,operator,validate);
  assert.deepEqual(order([end,start]),['first','last']);
  for(const binding of [{},{input:''},{input:'other'},{input:'source',port:'result'},
    {node:'first'},{node:'missing',port:'result'},{node:'last',port:'result'},
    {node:'first',port:'result',input:'source'},{node:'first',port:'unexpected'}])
    assert.throws(()=>order([start,slot('last',binding)]));
  for(const outputs of [[],['ghost'],['last','last']])assert.throws(()=>order([start,end],outputs));
  assert.throws(()=>order([slot('first',{node:'last',port:'result'}),end]));
});

const named=(id,binding)=>({id,operator:'echo',parameters:{},bindings:[{port:'value',...binding}]});
const graph={schemaVersion:2,id:'demo',nodes:[named('first',{input:'source'}),
  named('last',{node:'first',output:'result'}),named('aside',{input:'separate'})],outputs:['last','aside'],limits};
const change={input:'source',scope:'descendants',reason:'changed bytes'};
test('dependency retention is conditional on definition and a separate artifact check',async()=>{
  const plan=await planMultiChainInvalidation(graph,[change]);
  const pin=await sha256Text(canonical(graph));
  assert.equal(plan.definitionSHA256,pin);
  for(const id of ['first','last'])
    assert.throws(()=>checkMultiChainNodeRetention(plan,id,pin),{code:'STALE_DEPENDENCY'});
  const independent=checkMultiChainNodeRetention(plan,'aside',pin);
  assert.equal(independent.integrityRecheckRequired,true);
  const fresh=await planMultiChainInvalidation({...graph,id:'different'},[change]);
  assert.throws(()=>checkMultiChainNodeRetention(fresh,'aside',pin),{code:'STALE_DEFINITION'});
  assert.throws(()=>checkMultiChainNodeRetention(plan,'ghost',pin));
  const all=await planMultiChainInvalidation(graph,[{...change,scope:'all'}]);
  assert.throws(()=>checkMultiChainNodeRetention(all,'aside',pin),{code:'STALE_DEPENDENCY'});
  for(const mutation of [x=>x.nodes[0].bindings[0].extra=true,x=>delete x.nodes[0].bindings[0].input,
    x=>x.nodes[0].bindings[0].port='',x=>x.nodes[1].bindings[0].node='missing',
    x=>x.nodes[1].bindings[0].output='bad',x=>x.outputs.push('missing'),
    x=>x.nodes[0].bindings=[{port:'value',node:'last',output:'result'}]]){
    const copy=structuredClone(graph);
    mutation(copy);
    await assert.rejects(planMultiChainInvalidation(copy,[change]));
  }
  for(const controls of [[change,change],[{...change,input:'ghost'}],[{...change,reason:''}],[{...change,extra:true}]])
    await assert.rejects(planMultiChainInvalidation(graph,controls));
});

function plan(nodes=[start]) {
  const outputs=nodes.map(n=>n.id);
  return {definition:{schemaVersion:1,id:'inert',nodes,outputs,limits},inputs:{source:'token'},
    order:orderTypedChain(nodes,outputs,operator,validate),definitionSHA256:'a'.repeat(64),inputsSHA256:'b'.repeat(64)};
}
test('the artifact envelope includes the receipt in byte, depth and cumulative bounds',async()=>{
  const item={value:{part:'μ'},receipt:{id:'control'}};
  const bytes=inspectJson(item).bytes;
  const run=(n,total,depth)=>executePlannedChain(plan([start,slot('other',{input:'source'})]),async()=>structuredClone(item),
    undefined,undefined,{maxArtifactBytes:n,maxTotalArtifactBytes:total,maxArtifactDepth:depth});
  const exact=await run(bytes,2*bytes,2);
  assert.deepEqual(exact.results.map(r=>r.status),['succeeded','succeeded']);
  const aggregate=await run(bytes,2*bytes-1,2);
  assert.deepEqual(aggregate.results.map(r=>r.status),['succeeded','failed']);
  for(const result of [aggregate.results[1],(await run(bytes-1,2*bytes,2)).results[0],(await run(bytes,2*bytes,1)).results[0]]){
    assert.equal(result.code,'RESOURCE_LIMIT');
    assert(!Object.hasOwn(result,'artifact'));
  }
});

test('abort returns no late value and leaves the sole slot occupied until actual settlement',{timeout:4500},async()=>{
  const scheduler=new NativeScheduler({concurrency:1,maxQueued:4});
  const ctrl=new AbortController(),started=Promise.withResolvers(),finish=Promise.withResolvers();
  let invoked=0;
  try{
    const pending=executePlannedChain(plan(),async()=>{started.resolve();await finish.promise;return {value:'late',receipt:{}}},ctrl.signal,scheduler);
    await started.promise;
    ctrl.abort();
    const cancelled=await pending;
    assert.equal(cancelled.results[0].status,'cancelled');
    assert(!Object.hasOwn(cancelled.results[0],'artifact'));
    const another=executePlannedChain(plan(),async()=>{invoked++;return {value:'fresh',receipt:{}}},undefined,scheduler);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(invoked,0);
    finish.resolve();
    const done=await another;
    assert.equal(invoked,1);
    assert.equal(done.results[0].artifact.value,'fresh');
  } finally {finish.resolve(); scheduler.close()}
});

test('a requested cancellation before start cannot dispatch or mint a retained output',async()=>{
  let calls=0;
  const result=await executePlannedChain(plan(),async()=>{calls++;return {value:0,receipt:{}}},AbortSignal.abort());
  assert.equal(calls,0);
  assert.equal(result.outputs[0].status,'cancelled');
  assert.equal(Object.hasOwn(result.outputs[0],'artifact'),false);
});

test('a freshly recomputed value digest is necessary even for an independent node',async()=>{
  const review=await planMultiChainInvalidation(graph,[change]);
  const state=checkMultiChainNodeRetention(review,'aside',review.definitionSHA256);
  const value={observation:'before'},sha256=await sha256Text(canonical(value));
  const unchanged=async input=>state.integrityRecheckRequired===true &&
    sha256===await sha256Text(canonical(input));
  assert(await unchanged(structuredClone(value)));
  assert(!await unchanged({...value,observation:'after'}));
});

test('static only: context reader requires local issuance and keeps candidate and template admission false',()=>{
  const source=readFileSync(new URL('../packages/chains/src/candidate-proposal-service.ts',import.meta.url),'utf8').replaceAll('\r\n','\n');
  assert.equal(createHash('sha256').update(source).digest('hex'),'b339d767333fec1953cbc6f8f9300bdf7933231c6ea705a1f8f4ab5601c597e9');
  assert(source.includes('const issuedProposals = new WeakMap<object,'));
  const registration=source.indexOf('issuedProposals.set(result, issuance.value)');
  const publication=source.slice(source.lastIndexOf('}, signal);',registration),registration);
  for(const marker of ['active(signal);',"output.status !== 'succeeded' || !output.artifact",
    'issuance.value.owner.bindCapturedBatch(issuance.value.batch, batch)','const result = freezeChain('])assert(publication.includes(marker),marker);
  const context=source.slice(source.indexOf('export function describeIssuedKclCrystallizationAnalog('));
  let position=-1;
  for(const marker of ['issuedProposals.get(handle)','issued.batch.candidates.find(item => item.id === candidateId)',
    'check(candidate);',"parent.prototypeSHA256 === 'd63649967b2012e9da9b683ddbb6e5b0444ca960ca01587eebc0fe9b5cb8385a'",
    "parent.policySHA256 === '4100ac294f51dbb6f30f8fff7092a3a6f364b1a1bcb7934333c58f0cfbae7305'",
    "transforms.length === 1 && transforms[0].targetElement === 'K'",
    "transforms[0].sites.every(site => site.fromElement === 'Na')",
    "composition.length === 2 && composition.some(e => e.element === 'K' && e.amount === '1')",
    "composition.some(e => e.element === 'Cl' && e.amount === '1')",
    "candidate.geometryStatus === 'hypothetical_unrelaxed'",
    'candidateAdmission: false, terminalTemplateAdmission: false','active(signal);']){
    position=context.indexOf(marker,position+1);assert(position>=0,marker);
  }
  assert(!context.includes('issuedProposals.set('));
});
