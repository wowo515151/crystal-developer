import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { runGuest } from '../packages/runner/src/runtime-core.ts';
import { BridgeSession, RunHandleRegistry, capabilityToken } from '../packages/runner/src/bridge.ts';
import { bridgeCases, syntheticContracts, fixtureBroker } from '../tests/runtime/bridge-cases.ts';
const sha=value=>createHash('sha256').update(value).digest('hex');
const report={schema:1,task:'CD-015',sourceRepository:process.env.GITHUB_REPOSITORY,sourceRef:process.env.GITHUB_REF,sourceCommit:process.env.GITHUB_SHA,
 workflowRunId:process.env.GITHUB_RUN_ID,workflowRunAttempt:process.env.GITHUB_RUN_ATTEMPT,state:'running',typeChecks:[],observations:[],
 limitations:['Synthetic handlers only; production registry availability is unchanged.','Passing RPC fixtures is not scientific/artifact-store acceptance.','UNAWAITED_OPERATION detects outstanding work at main settlement, not every ignored Promise.']};
const save=()=>{mkdirSync('bridge-evidence',{recursive:true});writeFileSync('bridge-evidence/core.json',JSON.stringify(report,null,2)+'\n');};
try{
 assertHostedEnvironment();assertNoRootExtensions(process.cwd());save();
 const {default:ts}=await import('typescript');
 const common={target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,moduleResolution:ts.ModuleResolutionKind.Bundler,strict:true,
  noEmit:true,skipLibCheck:false,allowImportingTsExtensions:true,resolveJsonModule:true,allowSyntheticDefaultImports:true,types:[]};
 for(const check of [
  {name:'bridge-core-client',files:['packages/runner/src/bridge.ts','packages/runner/src/runtime-core.ts','packages/runner/src/runtime-client.ts','tests/runtime/bridge-cases.ts'],lib:['lib.es2022.d.ts','lib.esnext.disposable.d.ts','lib.dom.d.ts']},
  {name:'bridge-worker',files:['packages/runner/src/runtime.worker.ts','tests/runtime/build-assets.d.ts'],lib:['lib.es2022.d.ts','lib.esnext.disposable.d.ts','lib.webworker.d.ts']}
 ]){
  const program=ts.createProgram(check.files.map(file=>path.resolve(file)),{...common,lib:check.lib});
  const errors=ts.getPreEmitDiagnostics(program).map(d=>({file:d.file?.fileName,code:d.code,message:ts.flattenDiagnosticMessageText(d.messageText,'\n')}));
  if(errors.length)report.typeErrors=errors.slice(0,30);save();assert.deepEqual(errors,[],check.name);
  report.typeChecks.push({name:check.name,state:'passed'});save();
 }
 const registry=JSON.parse(readFileSync('packages/contracts/registry.json','utf8'));
 const validators=await import(pathToFileURL(path.resolve('packages/contracts/generated/validators.mjs')).href);
 const contracts=syntheticContracts({registry,validators});
 const {newQuickJSWASMModuleFromVariant}=await import('quickjs-emscripten-core');
 const {default:variant}=await import('@jitl/quickjs-wasmfile-release-sync');
 for(const fixture of bridgeCases){
  const token=capabilityToken();assert.match(token,/^[0-9a-f]{64}$/);
  const runId='bridge:'+fixture.name;
  const {broker,state}=fixtureBroker(contracts,{runId,capabilityToken:token},fixture);
  let session,turns=0,postDisposeVMCalls=0,disposed=false,droppedAfterClose=0;
  const module=await newQuickJSWASMModuleFromVariant(variant);
  const oldRuntime=module.newRuntime.bind(module);
  module.newRuntime=(...args)=>{
   const runtime=oldRuntime(...args),oldContext=runtime.newContext.bind(runtime);
   runtime.newContext=(...args)=>{
    const context=oldContext(...args);
    for(const name of ['newString','getProp','callFunction','getPromiseState']){
     const original=context[name].bind(context);context[name]=(...args)=>{if(disposed)postDisposeVMCalls++;return original(...args);};
    }
    const original=context.dispose.bind(context);context.dispose=()=>{original();disposed=true;};return context;
   };
   return runtime;
  };
  const bridge={contracts,capabilityToken:token,onSession:value=>{session=value;},onDrop:()=>{if(disposed)droppedAfterClose++;},
   send:(request,complete,signal)=>{
    signal.addEventListener('abort',()=>broker.cancel(request.requestId),{once:true});
    void broker.dispatch(request).then(response=>{
     if(fixture.transportFault==='malformed')complete({protocolVersion:1,runId,requestId:response.requestId,ok:true});
     else if(fixture.transportFault==='oversized')complete({protocolVersion:1,runId,requestId:response.requestId,ok:true,value:{big:'x'.repeat(1048576)}});
     else if(fixture.transportFault==='wrong-run-duplicate'){complete({...response,runId:'run:wrong'});complete(response);complete(response);}
     else complete(response);
    });
   }};
  const request={protocolVersion:1,runId,javascript:fixture.javascript,source:{hash:sha(fixture.javascript),revision:1},inputs:{fixture:true},seed:1,budget:{timeoutMs:5000,...fixture.budget}};
  const result=await runGuest(module,request,{now:()=>performance.now(),yieldControl:()=>new Promise(resolve=>setTimeout(resolve,0)),
   isCancelled:()=>fixture.cancelAfterTurns!==undefined&&turns>=fixture.cancelAfterTurns,onTurn:()=>{turns++;},bridge});
  broker.close();
  if(fixture.ignoreAbort)await new Promise(resolve=>setTimeout(resolve,(fixture.logDelayMs??0)+40));
  const snapshot=session.safeSnapshot();
  const observation={name:fixture.name,expectedState:fixture.expectedState,result,native:{...state,broker:broker.safeSnapshot()},late:{postDisposeVMCalls,droppedAfterClose,session:snapshot}};
  report.observations.push(observation);save();
  assert.equal(result.state,fixture.expectedState,fixture.name);
  if(fixture.errorCode)assert.equal(result.error?.code,fixture.errorCode,fixture.name);
  if(fixture.outcomeCode)assert.ok(result.bridge.outcomes.some(item=>item.error?.code===fixture.outcomeCode),fixture.name+' missing diagnostic');
  if(fixture.minIgnored)assert.ok(result.bridge.ignoredResponses>=fixture.minIgnored,fixture.name);
  if(fixture.name==='unawaited-operation')assert.equal(result.partialOutputs,true);
  if(fixture.name==='json-id-runId-is-data')assert.equal(state.ordinaryJsonPayloadPreserved,true,'Native output handler did not receive the ordinary JSON value intact');
  if(fixture.name==='cancel-late-native'){assert.ok(droppedAfterClose>0);assert.equal(postDisposeVMCalls,0);}
  assert.equal(result.stats.disposed,true,fixture.name);assert.equal(result.stats.cleanupError,undefined,fixture.name);
  assert.ok(!JSON.stringify(observation).includes(token),'run token leaked into evidence');
  const recovery=await runGuest(await newQuickJSWASMModuleFromVariant(variant),{...request,runId:'recovery:'+fixture.name,javascript:'export default async function main(){}'},
   {now:()=>performance.now(),yieldControl:()=>new Promise(resolve=>setTimeout(resolve,0))});
  assert.equal(recovery.state,'succeeded','fresh run failed after '+fixture.name);
 }
 const token=capabilityToken(),runId='bridge:native-policy';
 const omittedCatalog=[{id:'structure:fixture'}];
 assert.equal(validators.validateMaterialsGetArguments(omittedCatalog),true,'schema permits a default pinned catalogue');
 const ownership=new RunHandleRegistry(runId);
 assert.doesNotThrow(()=>ownership.validateArguments('urn:crystal:v1:MaterialsGetArguments',omittedCatalog,contracts));
 const {broker,state}=fixtureBroker(contracts,{runId,capabilityToken:token});
 const base={protocolVersion:1,runId,requestId:'request:policy',method:'log',arguments:[{level:'info',message:'policy'}],capabilityToken:token};
 const unauthorized=await broker.dispatch({...base,capabilityToken:'0'.repeat(64)});
 assert.equal(unauthorized.ok,false);assert.equal(unauthorized.error.code,'INVALID_REQUEST');assert.equal(state.calls,0);
 const unknown=await broker.dispatch({...base,method:'getCapabilities'});
 assert.equal(unknown.ok,false);assert.equal(state.calls,0);
 const first=await broker.dispatch(base);assert.equal(first.ok,true);
 const duplicate=await broker.dispatch(base);assert.equal(duplicate.ok,false);assert.equal(duplicate.error.code,'IDEMPOTENCY_CONFLICT');
 broker.close();
 const empty=new BridgeSession('bridge:closed',{contracts,capabilityToken:capabilityToken(),send(){throw new Error('must not send');}});
 empty.close();assert.equal(empty.complete({protocolVersion:1,runId:'bridge:closed',requestId:'x',ok:true,value:null}),false);
 report.nativePolicy={wrongTokenRejected:true,hostMethodRejected:true,duplicateRejected:true,postCloseCompletionDropped:true,omittedCatalogOwnershipPrepared:true};
 report.state='succeeded';save();
}catch(error){report.state='failed';report.failure={message:error.message,stack:error.stack};console.error(error);process.exitCode=1;save();}
