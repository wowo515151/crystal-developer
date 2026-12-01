import registry from '../packages/contracts/registry.json';
import * as validators from '../packages/contracts/generated/validators.mjs';
import {RuntimeClient} from '../packages/runner/src/runtime-client.ts';
import {bridgeCases,fixtureBroker,syntheticContracts,type BridgeCase,type FixtureState} from '../tests/runtime/bridge-cases.ts';
import type {CapabilityBroker} from '../packages/runner/src/bridge.ts';
import type {RuntimeRequest,RuntimeWorkerRequest} from '../packages/runner/src/types.ts';
const contracts=syntheticContracts({registry,validators});
let selected:Partial<BridgeCase>={};
let responseCount=0,injectedWrongRuns=0,injectedDuplicates=0;
const records:{name:string;broker:CapabilityBroker;state:FixtureState}[]=[];
const client=new RuntimeClient({
 createWorker(){
  const fixture={...selected},worker=new Worker(new URL('./fixture.worker.ts',import.meta.url),{type:'module'});
  const original=worker.postMessage.bind(worker);
  worker.postMessage=((value:unknown)=>{
   const message=value as RuntimeWorkerRequest;
   if(message?.type!=='bridge-response'){original(value);return;}
   responseCount++;
   const response=message.response as Record<string,unknown>;
   if(fixture.transportFault==='malformed'){original({...message,response:{protocolVersion:1,runId:response.runId,requestId:response.requestId,ok:true}});return;}
   if(fixture.transportFault==='oversized'){original({...message,response:{protocolVersion:1,runId:response.runId,requestId:response.requestId,ok:true,value:{big:'x'.repeat(1048576)}}});return;}
   if(fixture.transportFault==='wrong-run-duplicate'){
    injectedWrongRuns++;original({...message,response:{...response,runId:'run:wrong'}});
    original(value);injectedDuplicates++;original(value);return;
   }
   original(value);
  }) as Worker['postMessage'];
  return worker;
 },
 brokerFactory(run){
  const fixture=fixtureBroker(contracts,run,selected);
  if(records.length>=128)throw new Error('Fixture record budget exceeded.');
  records.push({name:selected.name??'default',...fixture});return fixture.broker;
 }
});
const probe={
 ready:true,error:undefined as string|undefined,
 selectCase(name:string){
  const fixture=bridgeCases.find(item=>item.name===name);
  if(!fixture)throw new Error('Unknown synthetic bridge case.');
  selected=fixture;return true;
 },
 execute:(request:RuntimeRequest)=>client.execute(request),
 cancel:(runId?:string)=>client.cancel(runId),
 snapshot:()=>({responseCount,injectedWrongRuns,injectedDuplicates,records:records.map(item=>({name:item.name,...item.state,broker:item.broker.safeSnapshot()}))})
};
(globalThis as any).bridgeProbe=probe;
document.querySelector('#status')!.textContent='Ready: actual Worker RPC with synthetic fixed handlers.';
window.addEventListener('pagehide',()=>client.cancel(),{once:true});
