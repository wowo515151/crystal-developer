import { validateWebgpuMdLJ, webgpuMdInputIdentity } from '../../dataviewer/solvers/adapters/webgpu-md-lj-contract.mjs';
import { getSolver, publicSolverList } from '../../dataviewer/solvers/registry.mjs';
import { validateSolverResult } from '../../dataviewer/solvers/adapter-contract.mjs';
import { input, evaluatedInput, reference } from './fixture-coverage.mjs';

const check=(v,c)=>{if(!v) throw Error(c);};
const clean=x=>typeof x==='string'?x.replace(/[^A-Za-z0-9 ._+()/-]/g,'').slice(0,96):'';
const report={schema:1,stage:'validation',secure:globalThis.isSecureContext,api:!!navigator.gpu,adapter:null,
  registry:null,negatives:[],inert:null,leases:null,consumer:null,inputSHA256:null,result:null,reference:null,errors:null,passed:false};
try {
  const solver=getSolver('webgpu-md-lj-shifted',{enableWebgpuMdLJ:true});
  check(!getSolver('webgpu-md-lj-shifted') && solver && typeof solver.run==='function' &&
    !publicSolverList().some(x=>x.id===solver.id) &&
    publicSolverList({enableWebgpuMdLJ:true}).some(x=>x.id===solver.id),'REGISTRY');
  const availability=await solver.availability();
  check(availability.available===true,'AVAILABILITY');
  report.registry={defaultExcluded:true,optInListed:true,provisioned:true,id:solver.id};
  const runWebgpuMdLJ=solver.run;
  const variants=[
    ['units',{...input,units:'angstrom'}],
    ['overlap',{...input,particles:[input.particles[0],{...input.particles[1],position:[0.35,5,5]}]}],
    ['duplicate',{...input,particles:[input.particles[0],{...input.particles[1],id:'a'}]}],
    ['cell',{...input,box:[1,12,12]}],
    ['count',{...input,particles:Array.from({length:33},(_,i)=>({id:'p'+i,type:0,position:[4,5,5]}))}],
  ];
  for(const [name,v] of variants) {
    let rejected=false; try {validateWebgpuMdLJ(v);} catch {rejected=true;}
    check(rejected,'NEGATIVE'); report.negatives.push(name);
  }
  let hooks=0;
  const top=structuredClone(input), deep=structuredClone(input), jsonTop=structuredClone(input),
    jsonDeep=structuredClone(input), instance=Object.assign(new (class Request {})(),input),
    symbol=structuredClone(input), sparse=structuredClone(input), arrayClass=structuredClone(input);
  Object.defineProperty(top,'schema',{enumerable:true,get(){hooks++;return 1;}});
  Object.defineProperty(deep.particles[0].position,'0',{enumerable:true,get(){hooks++;return 0.25;}});
  jsonTop.toJSON=()=>{hooks++;return input;};
  jsonDeep.particles[0].toJSON=()=>{hooks++;return input.particles[0];};
  symbol[Symbol('extra')]=true;
  delete sparse.particles[0].position[0];
  arrayClass.box=new (class Cell extends Array {})(...input.box);
  const inertCases=[['top-getter',top],['deep-getter',deep],['top-toJSON',jsonTop],['deep-toJSON',jsonDeep],
    ['class',instance],['symbol',symbol],['sparse',sparse],['array-class',arrayClass]];
  for(const [name,v] of inertCases) {
    let rejected=false; try {await runWebgpuMdLJ(v);} catch {rejected=true;}
    check(rejected && hooks===0,'INERT_INPUT');
  }
  report.inert={rejected:inertCases.map(([name])=>name),hookCalls:hooks};
  const abort=new AbortController(); abort.abort();
  let aborted=false; try {await runWebgpuMdLJ(input,{signal:abort.signal});} catch(e) {aborted=e.name==='AbortError';}
  check(aborted,'PREABORT'); report.negatives.push('preabort');
  report.inputSHA256=await webgpuMdInputIdentity(input);
  report.stage='adapter';
  if(!navigator.gpu) report.stage='no-api';
  else {
    const adapter=await navigator.gpu.requestAdapter({powerPreference:'high-performance'});
    if(!adapter) report.stage='no-adapter';
    else {
      const info=adapter.info;
      report.adapter={vendor:clean(info?.vendor),architecture:clean(info?.architecture),description:clean(info?.description),
        fallback:typeof info?.isFallbackAdapter==='boolean'?info.isFallbackAdapter:
          typeof adapter.isFallbackAdapter==='boolean'?adapter.isFallbackAdapter:null};
      if (report.adapter.fallback!==true || !/swiftshader/i.test(Object.values(report.adapter).join(' '))) {
        report.stage='non-swiftshader';
      } else {
      report.stage='compute';
      const active=runWebgpuMdLJ(input);
      let busy=false; try {await runWebgpuMdLJ(input);} catch(e) {busy=e.message==='GPU_BUSY';}
      check(busy,'LEASE_BUSY');
      const common=validateSolverResult(await active);
      const exported=validateSolverResult(JSON.parse(JSON.stringify(common)));
      const result=exported.shiftedLJ;
      check(result && JSON.stringify(result)===JSON.stringify(common.shiftedLJ) &&
        exported.metrics[0].value===result.energy && exported.provenance.inputSHA256===result.inputSHA256 &&
        exported.forceVectors===undefined && exported.structure===null,'CONSUMER');
      const badMetric=structuredClone(common), badBinding=structuredClone(common);
      badMetric.metrics[0].value+=1; badBinding.shiftedLJ.sourceId='wrong-source';
      let metricRejected=false,bindingRejected=false;
      try {validateSolverResult(badMetric);} catch {metricRejected=true;}
      try {validateSolverResult(badBinding);} catch {bindingRejected=true;}
      check(metricRejected && bindingRejected,'CONSUMER');
      report.consumer={validated:true,jsonRoundtrip:true,metricCount:exported.metrics.length,
        sourceId:exported.provenance.sourceId,inputSHA256:exported.provenance.inputSHA256,
        energy:exported.metrics[0].value,metricRejected,bindingRejected,physicalForceVectors:false};
      const cancel=new AbortController(), pending=runWebgpuMdLJ(input,{signal:cancel.signal});
      cancel.abort();
      let cancelled=false; try {await pending;} catch(e) {cancelled=e.name==='AbortError';}
      check(cancelled,'LEASE_CANCEL');
      report.leases={busyRejected:busy,cancelledBeforeCompletion:cancelled,release:'after settlement',cap:1};
      report.stage='compare';
      check(result.inputSHA256===report.inputSHA256 && result.sourceId===input.sourceId &&
        result.model===input.model && result.units===input.units && result.runtime.commit==='f18e180488b6b8512ae8f858100e9d57248fe944' &&
        result.runtime.three==='0.181.2' && result.state==='completed','BINDING');
      const evaluated=evaluatedInput(), oracle=reference();
      check(JSON.stringify(result.evaluatedPositions)===JSON.stringify(evaluated.positions) &&
        JSON.stringify(result.evaluatedParameters)===JSON.stringify(evaluated.parameters),'GEOMETRY');
      check(oracle.includedPairs===2 && oracle.excludedPairs===4 && oracle.periodicPairs===1,'REFERENCE');
      const {energy,forces}=oracle, eError=Math.abs(result.energy-energy);
      check(result.forces.length===4 && result.forces.every((f,i)=>f.id===forces[i].id && f.xyz.length===3 &&
        f.xyz.every(Number.isFinite)),'FORCE_SHAPE');
      const fError=Math.max(...result.forces.flatMap((f,i)=>f.xyz.map((v,j)=>Math.abs(v-forces[i].xyz[j]))));
      report.result=result; report.reference=oracle; report.errors={energy:eError,force:fError,energyTolerance:0.00002,forceTolerance:0.00005};
      check(Number.isFinite(eError) && Number.isFinite(fError) && eError<=0.00002 && fError<=0.00005,'TOLERANCE');
      report.stage='completed'; report.passed=true;
      }
    }
  }
} catch(e) {
  const codes=['REGISTRY','AVAILABILITY','NEGATIVE','INERT_INPUT','PREABORT','BINDING','GEOMETRY','REFERENCE','FORCE_SHAPE','TOLERANCE','WEBGPU_UNAVAILABLE','DEVICE_LIMIT','GPU_VALIDATION','INPUT_IDENTITY','LEASE_BUSY','LEASE_CANCEL','GPU_BUSY','CONSUMER'];
  report.error=codes.includes(e?.message)?e.message:['Error','TypeError','OperationError','GPUValidationError','AbortError','NotSupportedError'].includes(e?.name)?e.name:'UNCLASSIFIED';
}
await fetch('/result',{method:'POST',headers:{'content-type':'application/json','x-probe-nonce':new URL(location.href).searchParams.get('nonce')},
  body:JSON.stringify(report)});
