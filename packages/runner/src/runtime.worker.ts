/// <reference lib="webworker" />
import { newQuickJSWASMModuleFromVariant, newVariant } from 'quickjs-emscripten-core';
import releaseSync from '@jitl/quickjs-wasmfile-release-sync';
import wasmURL from '@jitl/quickjs-wasmfile-release-sync/wasm?url';
import registry from '../../contracts/registry.json';
import * as validators from '../../contracts/generated/validators.mjs';
import { defaultRuntimeBudget, runGuest } from './runtime-core.ts';
import type { BridgeContracts } from './bridge.ts';
import type { BridgeRequest } from '../../contracts/generated/dtos.js';
import type { RuntimeRequest, RuntimeResult, RuntimeWorkerRequest, RuntimeWorkerResponse } from './types.ts';

declare const self: DedicatedWorkerGlobalScope;
/** Fixture entrypoints may install a synthetic registry before the first message. */
export function startRuntimeWorker(contracts:BridgeContracts={registry,validators}):void {
  let activeRunId:string|undefined;
  let cancelled=false;
  let ignoredResponses=0;
  const pending=new Map<string,(response:unknown)=>void>();
  const sdkMethods=contracts.registry.methods.filter(method=>method.surface==='sdk').map(method=>method.name);
  const post=(response:RuntimeWorkerResponse)=>self.postMessage(response);
  self.onmessage=event=>{
    const message=event.data as RuntimeWorkerRequest;
    if(message?.protocolVersion!==1)return;
    if(message.type==='cancel'){if(message.runId===activeRunId)cancelled=true;return;}
    if(message.type==='bridge-response'){
      if(message.runId!==activeRunId||!message.response||typeof message.response!=='object'){ignoredResponses++;return;}
      const response=message.response as {runId?:string;requestId?:string};
      if(response.runId!==activeRunId||typeof response.requestId!=='string'){ignoredResponses++;return;}
      const complete=pending.get(response.requestId);if(!complete){ignoredResponses++;return;}
      pending.delete(response.requestId);complete(message.response);return;
    }
    if(message.type!=='execute'||activeRunId!==undefined)return;
    activeRunId=message.request?.runId;cancelled=false;void execute(message.request,message.nativeBridgeToken);
  };
  async function execute(request:RuntimeRequest,token?:string):Promise<void>{
    const started=performance.now();
    try{
      post({protocolVersion:1,type:'phase',runId:request.runId,source:request.source,phase:'initializing'});
      const variant=newVariant(releaseSync,{wasmLocation:new URL(wasmURL,self.location.href).href});
      const module=await newQuickJSWASMModuleFromVariant(variant);
      const result=await runGuest(module,request,{
        now:()=>performance.now(),yieldControl:()=>new Promise<void>(resolve=>setTimeout(resolve,0)),isCancelled:()=>cancelled,sdkMethods,
        onPhase:phase=>post({protocolVersion:1,type:'phase',runId:request.runId,source:request.source,phase}),
        ...(token?{bridge:{contracts,capabilityToken:token,limits:request.bridgeLimits,
          send:(envelope:BridgeRequest,complete:(response:unknown)=>void,signal:AbortSignal)=>{
            pending.set(envelope.requestId,complete);
            signal.addEventListener('abort',()=>{pending.delete(envelope.requestId);post({protocolVersion:1,type:'bridge-cancel',runId:request.runId,requestId:envelope.requestId});},{once:true});
            post({protocolVersion:1,type:'bridge-request',runId:request.runId,request:envelope});
          }}}:{})
      });
      if(result.bridge)result.bridge.ignoredResponses+=ignoredResponses;
      post({protocolVersion:1,type:'result',runId:result.runId,result});
    }catch(error){
      post({protocolVersion:1,type:'result',runId:request?.runId??'invalid',result:{protocolVersion:1,runId:request?.runId??'invalid',state:cancelled?'cancelled':'failed',
        error:{code:cancelled?'CANCELLED':'DEPENDENCY_UNAVAILABLE',category:'runtime',phase:'initializing',message:error instanceof Error?error.message.slice(0,4096):'QuickJS initialization failed.'},
        stats:{elapsedMs:performance.now()-started,jobsExecuted:0,turns:0,vmCreated:false,disposed:false,limits:{...defaultRuntimeBudget,...request?.budget},seed:request?.seed??0,randomAlgorithm:'mulberry32-v1',sourceHash:request?.source?.hash??'',sourceRevision:request?.source?.revision??0}}});
    }
    pending.clear();self.close();
  }
}
startRuntimeWorker();
