import { input, reference, evaluatedInput } from '../../../solver-pipeline/webgpu-md-runtime/fixture-coverage.mjs';
import { lennardJonesPairEnergy } from '../../../dataviewer/solvers/adapters/lammps-lj-contract.mjs';
import { runWebgpuMdLJ } from '../../../dataviewer/solvers/adapters/webgpu-md-lj-adapter.mjs';
import { validateSolverResult } from '../../../dataviewer/solvers/adapter-contract.mjs';
const check=(v,c)=>{if(!v)throw Error(c);};
let code='BASELINE';
try {
  const base=validateSolverResult(await runWebgpuMdLJ(input)), ref=reference();
  check(Math.abs(base.shiftedLJ.energy-ref.energy)<=2e-5,'BASELINE');
  code='STEP';
  const {stepShiftedLJ}=await import('/assets/solvers/webgpu-md-f18e180488b6/runtime-step.mjs');
  const velocities=[[0.1,0.02,0],[-0.1,0,0],[0,0.04,-0.02],[0,0,0]], dt=0.01;
  const got=await stepShiftedLJ(input,velocities,dt);
  code='IDENTITY';
  check(got.sourceId===input.sourceId && got.inputSHA256===base.shiftedLJ.inputSHA256 &&
    got.runtime.commit==='f18e180488b6b8512ae8f858100e9d57248fe944' && got.runtime.fallback===true &&
    /swiftshader/i.test(got.runtime.description),'IDENTITY');
  code='REFERENCE';
  const {positions,parameters:{box,epsilon,sigma,cutoff}}=evaluatedInput();
  const v0=velocities.flat().map(Math.fround), h=Math.fround(dt), f0=ref.forces.flatMap(f=>f.xyz);
  const half=v0.map((v,k)=>v+0.5*h*f0[k]);
  const next=positions.flatMap(p=>p.xyz).map((x,k)=>{
    const y=x+h*half[k], length=box[k%3]; return ((y%length)+length)%length;
  });
  const force=new Array(next.length).fill(0);let energy=0;
  const shift=lennardJonesPairEnergy(cutoff,epsilon,sigma);
  for(let i=0;i<positions.length;i++) for(let j=0;j<i;j++) {
    const d=[0,1,2].map(k=>{const x=next[3*i+k]-next[3*j+k];return x-box[k]*Math.round(x/box[k]);});
    const r=Math.hypot(...d);if(r>=cutoff)continue;
    energy+=lennardJonesPairEnergy(r,epsilon,sigma)-shift;
    const q=(sigma/r)**6, factor=24*epsilon*(2*q*q-q)/(r*r);
    for(let k=0;k<3;k++){const f=factor*d[k];force[3*i+k]+=f;force[3*j+k]-=f;}
  }
  const expectedVelocity=half.map((v,k)=>v+0.5*h*force[k]);
  const close=(a,b,t)=>a.length===b.length&&a.every((v,k)=>Math.abs(v-b[k])<=t);
  check(close(got.positions,next,3e-6)&&close(got.velocities,expectedVelocity,3e-5)&&
    close(got.forces,force,5e-5)&&Math.abs(got.energy-energy)<=2e-5,'REFERENCE');
  code='INVALID';
  let invalid=false;try{await stepShiftedLJ(input,velocities,0);}catch{invalid=true;}check(invalid,'INVALID');
  const abort=new AbortController();abort.abort();let cancelled=false;
  try{await stepShiftedLJ(input,velocities,dt,abort.signal);}catch(e){cancelled=e.name==='AbortError';}
  check(cancelled,'INVALID');code='PASS';
} catch {}
await fetch('/__webgpu_md_result',{method:'POST',headers:{'content-type':'application/json',
  'x-probe-nonce':new URL(location.href).searchParams.get('nonce')},body:JSON.stringify({code})});
