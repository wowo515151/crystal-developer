import { CapabilityBroker, BridgeFault, type BridgeContracts, type CapabilityHandler } from '../../packages/runner/src/bridge.ts';
import type { JsonValue } from '../../packages/contracts/generated/dtos.js';
import type { RuntimeBudget, RuntimeResult } from '../../packages/runner/src/types.ts';
export interface BridgeCase {
  name:string;javascript:string;expectedState:RuntimeResult['state'];errorCode?:string;
  outcomeCode?:string;minIgnored?:number;cancelAfterTurns?:number;cancelAfterMs?:number;
  transportFault?:'malformed'|'oversized'|'wrong-run-duplicate';logDelayMs?:number;ignoreAbort?:boolean;
  budget?:Partial<RuntimeBudget>;
}
const main=(body:string)=>'export default async function main(ctx){'+body+'}';
export const bridgeCases:readonly BridgeCase[]=[
  {name:'resolved-delay',javascript:main('const event=await ctx.log({level:"info",message:"resolve"});if(event.type!=="log")throw new Error("bad response");'),expectedState:'succeeded'},
  {name:'concurrent-all',javascript:main('const results=await Promise.all([1,2,3].map(i=>ctx.log({level:"info",message:"parallel"+i})));if(results.length!==3)throw new Error("bad all");'),expectedState:'succeeded'},
  {name:'caught-rejection',javascript:main('let caught=false;try{await ctx.log({level:"info",message:"reject"});}catch(e){caught=e.code==="VALIDATION_FAILED";}if(!caught)throw new Error("no typed rejection");await ctx.log({level:"info",message:"recovered"});'),expectedState:'succeeded',outcomeCode:'VALIDATION_FAILED'},
  {name:'uncaught-rejection',javascript:main('await ctx.log({level:"info",message:"reject"});'),expectedState:'failed',errorCode:'RUNTIME_ERROR',outcomeCode:'VALIDATION_FAILED'},
  {name:'unawaited-operation',javascript:main('ctx.log({level:"info",message:"unawaited"});'),expectedState:'failed',errorCode:'UNAWAITED_OPERATION',logDelayMs:100,ignoreAbort:true},
  {name:'malformed-arguments',javascript:main('let caught=false;try{await ctx.log({level:"invalid",message:"bad"});}catch(e){caught=e.code==="VALIDATION_FAILED";}if(!caught)throw new Error("schema accepted bad level");'),expectedState:'succeeded',outcomeCode:'VALIDATION_FAILED'},
  {name:'json-invalid-values',javascript:main('let getterCalls=0;const cycle={};cycle.self=cycle;const accessor=Object.defineProperty({},"x",{enumerable:true,get(){getterCalls++;return 1;}});class Item{constructor(){this.x=1;}}const values=[undefined,NaN,Infinity,1n,new Map(),new Item(),cycle,accessor,new Array(2),{constructor:1}];for(const data of values){let caught=false;try{await ctx.log({level:"info",message:"invalid",data});}catch(e){caught=e.code==="SERIALIZATION_INVALID";}if(!caught)throw new Error("invalid JSON accepted");}if(getterCalls!==0)throw new Error("accessor executed");'),expectedState:'succeeded',outcomeCode:'SERIALIZATION_INVALID'},
  {name:'oversized-arguments',javascript:main('let caught=false;try{await ctx.log({level:"info",message:"big",data:"x".repeat(1048576)});}catch(e){caught=e.code==="RESOURCE_LIMIT";}if(!caught)throw new Error("oversized request accepted");'),expectedState:'succeeded',outcomeCode:'RESOURCE_LIMIT'},
  {name:'owned-handle',javascript:main('const ref=await ctx.catalog.open("fixture");const description=await ctx.catalog.describe(ref);if(description.fixture!==true)throw new Error("owned handle failed");'),expectedState:'succeeded'},
  {name:'reordered-owned-handle',javascript:main('const ref=await ctx.catalog.open("fixture");const reordered={hash:ref.hash,version:ref.version,runId:ref.runId,id:ref.id};const description=await ctx.catalog.describe(reordered);if(description.fixture!==true)throw new Error("reordered owned handle failed");'),expectedState:'succeeded'},
  {name:'json-id-runId-is-data',javascript:main('const value={id:"document:own",runId:"arbitrary-data",nested:{id:"nested:own",runId:"also-data"}};const event=await ctx.log({level:"info",message:"json-id-run",data:value});if(event.payload.data.id!==value.id||event.payload.data.runId!==value.runId||event.payload.data.nested.runId!=="also-data")throw new Error("log JSON changed");await ctx.output.json({name:"metadata-id-run",value});const ref=await ctx.catalog.open("fixture");const description=await ctx.catalog.describe(ref);if(description.id!=="document:own"||description.runId!=="arbitrary-data")throw new Error("JsonRecord result treated as authority");'),expectedState:'succeeded'},
  {name:'changed-handle-metadata',javascript:main('const ref=await ctx.catalog.open("fixture");let caught=false;try{await ctx.catalog.describe({...ref,hash:"0".repeat(64)});}catch(e){caught=e.code==="HANDLE_INVALID";}if(!caught)throw new Error("changed handle metadata accepted");'),expectedState:'succeeded',outcomeCode:'HANDLE_INVALID'},
  {name:'stale-handle',javascript:main('const ref=await ctx.catalog.open("fixture");let caught=false;try{await ctx.catalog.describe({...ref,runId:"run:other"});}catch(e){caught=e.code==="HANDLE_INVALID";}if(!caught)throw new Error("foreign handle accepted");'),expectedState:'succeeded',outcomeCode:'HANDLE_INVALID'},
  {name:'guessed-handle',javascript:main('const ref=await ctx.catalog.open("fixture");let caught=false;try{await ctx.catalog.describe({...ref,id:"catalog:guessed"});}catch(e){caught=e.code==="HANDLE_INVALID";}if(!caught)throw new Error("guessed handle accepted");'),expectedState:'succeeded',outcomeCode:'HANDLE_INVALID'},
  {name:'malformed-native-result',javascript:main('let caught=false;try{await ctx.log({level:"info",message:"malformed"});}catch(e){caught=e.code==="VALIDATION_FAILED";}if(!caught)throw new Error("invalid native result accepted");'),expectedState:'succeeded',outcomeCode:'VALIDATION_FAILED'},
  {name:'malformed-transport-response',javascript:main('let caught=false;try{await ctx.log({level:"info",message:"transport"});}catch(e){caught=e.code==="VALIDATION_FAILED";}if(!caught)throw new Error("invalid response envelope accepted");'),expectedState:'succeeded',outcomeCode:'VALIDATION_FAILED',transportFault:'malformed'},
  {name:'oversized-response',javascript:main('let caught=false;try{await ctx.log({level:"info",message:"oversized"});}catch(e){caught=e.code==="RESOURCE_LIMIT";}if(!caught)throw new Error("oversized response accepted");'),expectedState:'succeeded',outcomeCode:'RESOURCE_LIMIT',transportFault:'oversized'},
  {name:'wrong-run-and-duplicate',javascript:main('await ctx.log({level:"info",message:"identity"});'),expectedState:'succeeded',minIgnored:2,transportFault:'wrong-run-duplicate'},
  {name:'pending-call-quota',javascript:main('const results=await Promise.allSettled(Array.from({length:33},(_,i)=>ctx.log({level:"info",message:"quota"+i})));const rejected=results.filter(r=>r.status==="rejected");if(rejected.length!==1||rejected[0].reason.code!=="RESOURCE_LIMIT")throw new Error("pending quota failed");'),expectedState:'succeeded',outcomeCode:'RESOURCE_LIMIT',logDelayMs:40},
  {name:'unavailable-stays-unavailable',javascript:main('let caught=false;try{await ctx.materials.get(null);}catch(e){caught=e.code==="UNAVAILABLE";}if(!caught)throw new Error("unimplemented scientific method ran");'),expectedState:'succeeded',outcomeCode:'UNAVAILABLE'},
  {name:'token-not-in-guest',javascript:main('if(ctx.capabilityToken!==undefined||ctx.nativeBridgeToken!==undefined||typeof globalThis.nativeBridgeToken!=="undefined")throw new Error("token exposed");await ctx.log({level:"info",message:"no-token"});'),expectedState:'succeeded'},
  {name:'synthetic-json-output',javascript:main('const item=await ctx.output.json({name:"synthetic",value:{answer:42}});if(item.kind!=="json"||item.provenance.origin!=="synthetic_fixture")throw new Error("bad synthetic output");'),expectedState:'succeeded'},
  {name:'cancel-late-native',javascript:main('await ctx.log({level:"info",message:"late"});'),expectedState:'cancelled',errorCode:'CANCELLED',cancelAfterTurns:3,cancelAfterMs:40,logDelayMs:150,ignoreAbort:true}
];
export function syntheticContracts(baseline:BridgeContracts):BridgeContracts{
  const implemented=new Set(['log','output.json','catalog.open','catalog.describe']);
  return{validators:baseline.validators,registry:{protocolVersion:baseline.registry.protocolVersion,methods:baseline.registry.methods.map(method=>({...method,availability:implemented.has(method.name)?'implemented':method.availability}))}};
}
export interface FixtureState {calls:number;aborts:number;messages:string[];ordinaryJsonPayloadPreserved:boolean}
const object=(value:JsonValue):Record<string,JsonValue>=>value as Record<string,JsonValue>;
export function fixtureBroker(contracts:BridgeContracts,run:{runId:string;capabilityToken:string},options:Partial<BridgeCase>={}):{broker:CapabilityBroker;state:FixtureState}{
  const state:FixtureState={calls:0,aborts:0,messages:[],ordinaryJsonPayloadPreserved:false};let sequence=0;
  const handlers=new Map<string,CapabilityHandler>();
  handlers.set('log',async(args,context):Promise<JsonValue>=>{
    state.calls++;const input=object(args[0]),message=input.message as string;state.messages.push(message.slice(0,128));
    await new Promise<void>((resolve,reject)=>{
      const timer=setTimeout(resolve,options.logDelayMs??15);
      context.signal.addEventListener('abort',()=>{state.aborts++;if(!options.ignoreAbort){clearTimeout(timer);reject(new BridgeFault('CANCELLED','Synthetic task aborted.'));}},{once:true});
    });
    if(message==='reject')throw new BridgeFault('VALIDATION_FAILED','Synthetic expected rejection.');
    if(message==='malformed')return {notAValidEvent:true};
    const payload:Record<string,JsonValue>={fixture:true,message};
    if(Object.hasOwn(input,'data'))payload.data=input.data;
    return{runId:context.runId,sequence:++sequence,type:'log',timestamp:new Date().toISOString(),payload};
  });
  handlers.set('catalog.open',(args,context)=>{
    state.calls++;const ref={id:'catalog:'+args[0],runId:context.runId,version:'synthetic-v1',hash:'a'.repeat(64)};
    context.handles.register(ref);return ref;
  });
  handlers.set('catalog.describe',()=>{state.calls++;return{fixture:true,id:'document:own',runId:'arbitrary-data',description:'Synthetic JsonRecord result, not a native handle.'};});
  handlers.set('output.json',(args,context)=>{
    state.calls++;const input=object(args[0]);
    if(input.name==='metadata-id-run'){
      const value=object(input.value),nested=object(value.nested);
      if(value.id!=='document:own'||value.runId!=='arbitrary-data'||nested.id!=='nested:own'||nested.runId!=='also-data')throw new BridgeFault('VALIDATION_FAILED','Ordinary output JSON metadata changed.');
      state.ordinaryJsonPayloadPreserved=true;
    }
    const ref={id:'artifact:'+context.requestId,runId:context.runId,kind:'json',name:input.name,status:'complete',hash:'b'.repeat(64),bytes:42,mediaType:'application/json',
      provenance:{origin:'synthetic_fixture',extraction:'derived',review:'validated_schema',phaseMatch:'unresolved',sources:[],methodId:'fixture:output',methodVersion:'1',inputIds:[],limitations:['Synthetic RPC fixture; no production artifact was committed.']}};
    context.handles.register(ref);return ref;
  });
  return{broker:new CapabilityBroker({...run,contracts,handlers}),state};
}
