import { validateWebgpuMdLJ, webgpuMdInputIdentity } from '../../dataviewer/solvers/adapters/webgpu-md-lj-contract.mjs';
import { getSolver, publicSolverList } from '../../dataviewer/solvers/registry.mjs';
import { lennardJonesPairEnergy } from '../../dataviewer/solvers/adapters/lammps-lj-contract.mjs';

// One authored reduced-unit pair; this analytic expression is only the independent fixture oracle.
const input={schema:1,sourceId:'authored-pair-1',units:'reduced-lj',model:'lj-cut-shifted',box:[12,12,12],
  particles:[{id:'left',type:0,position:[4,5,5]},{id:'right',type:0,position:[5.5,5,5]}],epsilon:1,sigma:1,cutoff:3};
const check=(v,c)=>{if(!v) throw Error(c);};
const clean=x=>typeof x==='string'?x.replace(/[^A-Za-z0-9 ._+()/-]/g,'').slice(0,96):'';
const report={schema:1,stage:'validation',secure:globalThis.isSecureContext,api:!!navigator.gpu,adapter:null,
  registry:null,negatives:[],leases:null,inputSHA256:null,result:null,reference:null,errors:null,passed:false};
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
    ['overlap',{...input,particles:[input.particles[0],{...input.particles[1],position:[4.1,5,5]}]}],
    ['duplicate',{...input,particles:[input.particles[0],{...input.particles[1],id:'left'}]}],
    ['cell',{...input,box:[1,12,12]}],
    ['count',{...input,particles:Array.from({length:33},(_,i)=>({id:'p'+i,type:0,position:[4,5,5]}))}],
  ];
  for(const [name,v] of variants) {
    let rejected=false; try {validateWebgpuMdLJ(v);} catch {rejected=true;}
    check(rejected,'NEGATIVE'); report.negatives.push(name);
  }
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
      const result=await active;
      const cancel=new AbortController(), pending=runWebgpuMdLJ(input,{signal:cancel.signal});
      cancel.abort();
      let cancelled=false; try {await pending;} catch(e) {cancelled=e.name==='AbortError';}
      check(cancelled,'LEASE_CANCEL');
      report.leases={busyRejected:busy,cancelledBeforeCompletion:cancelled,release:'after settlement',cap:1};
      report.stage='compare';
      check(result.inputSHA256===report.inputSHA256 && result.sourceId===input.sourceId &&
        result.model===input.model && result.units===input.units && result.runtime.commit==='f18e180488b6b8512ae8f858100e9d57248fe944' &&
        result.runtime.three==='0.181.2' && result.state==='completed','BINDING');
      check(JSON.stringify(result.evaluatedPositions)===JSON.stringify(input.particles.map(p=>({id:p.id,xyz:p.position}))) &&
        JSON.stringify(result.evaluatedParameters)===JSON.stringify({epsilon:1,sigma:1,cutoff:3,box:[12,12,12]}),'GEOMETRY');
      const r=1.5, ratio6=(input.sigma/r)**6;
      const energy=lennardJonesPairEnergy(r,1,1)-lennardJonesPairEnergy(3,1,1);
      const fx=24*(2*ratio6**2-ratio6)/(r*r)*(-r);
      const forces=[{id:'left',xyz:[fx,0,0]},{id:'right',xyz:[-fx,0,0]}];
      const eError=Math.abs(result.energy-energy);
      check(result.forces.length===2 && result.forces.every((f,i)=>f.id===forces[i].id && f.xyz.length===3 &&
        f.xyz.every(Number.isFinite)),'FORCE_SHAPE');
      const fError=Math.max(...result.forces.flatMap((f,i)=>f.xyz.map((v,j)=>Math.abs(v-forces[i].xyz[j]))));
      report.result=result; report.reference={energy,forces}; report.errors={energy:eError,force:fError,energyTolerance:0.00002,forceTolerance:0.00005};
      check(Number.isFinite(eError) && Number.isFinite(fError) && eError<=0.00002 && fError<=0.00005,'TOLERANCE');
      report.stage='completed'; report.passed=true;
      }
    }
  }
} catch(e) {
  const codes=['REGISTRY','AVAILABILITY','NEGATIVE','PREABORT','BINDING','GEOMETRY','FORCE_SHAPE','TOLERANCE','WEBGPU_UNAVAILABLE','DEVICE_LIMIT','GPU_VALIDATION','INPUT_IDENTITY','LEASE_BUSY','LEASE_CANCEL','GPU_BUSY'];
  report.error=codes.includes(e?.message)?e.message:['Error','TypeError','OperationError','GPUValidationError','AbortError','NotSupportedError'].includes(e?.name)?e.name:'UNCLASSIFIED';
}
await fetch('/result',{method:'POST',headers:{'content-type':'application/json','x-probe-nonce':new URL(location.href).searchParams.get('nonce')},
  body:JSON.stringify(report)});
