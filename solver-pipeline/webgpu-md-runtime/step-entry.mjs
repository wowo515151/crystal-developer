// First-party bounded candidate: one velocity-Verlet step, unit masses, reduced LJ units.
import { WebGPUContext } from './linked/src/compute/WebGPUContext.mjs';
import { NeighborList } from './linked/src/compute/NeighborList.mjs';
import { SimulationState } from './linked/src/core/SimulationState.mjs';
import { SimulationBox } from './linked/src/core/SimulationBox.mjs';
import { PairLJCut } from './linked/src/pair-styles/PairLJCut.mjs';
import { VelocityVerlet } from './linked/src/integrators/VelocityVerlet.mjs';
import { validateWebgpuMdLJ, webgpuMdInputIdentity } from './contract.mjs';

let occupied=false;
export async function stepShiftedLJ(input, velocities, dt, signal) {
  const request=validateWebgpuMdLJ(input), n=request.particles.length;
  if(!Array.isArray(velocities)||velocities.length!==n||
    velocities.some(v=>!Array.isArray(v)||v.length!==3||v.some(x=>typeof x!=='number'||!Number.isFinite(x)||Math.abs(x)>1))||
    typeof dt!=='number'||!Number.isFinite(dt)||dt<=0||dt>0.01) throw Error('STEP_INPUT');
  const velocity=velocities.flatMap(v=>v.map(Math.fround));
  if(signal?.aborted) throw new DOMException('Cancelled','AbortError');
  if(occupied) throw Error('GPU_BUSY');
  occupied=true;
  let ctx,state,neighbors,pair,integrator,scope=false;
  const cancelled=()=>{if(signal?.aborted) throw new DOMException('Cancelled','AbortError');};
  try {
    const inputSHA256=await webgpuMdInputIdentity(request);
    cancelled(); ctx=await WebGPUContext.create(); cancelled();
    const cells=request.box.map(x=>Math.floor(x/(request.cutoff+0.3))).reduce((a,b)=>a*b,1);
    const largest=Math.max(n*n*4,n*16,cells*64*4), limits=ctx.device.limits;
    if(largest>limits.maxStorageBufferBindingSize||largest>limits.maxBufferSize) throw Error('DEVICE_LIMIT');
    ctx.device.pushErrorScope('validation'); scope=true;
    state=new SimulationState({device:ctx.device,numAtoms:n,maxNeighbors:n});
    state.setBox(SimulationBox.fromDimensions(...request.box));
    state.setPositions(new Float32Array(request.particles.flatMap(p=>p.position)));
    state.setVelocities(new Float32Array(velocity)); state.setMasses(new Float32Array(n).fill(1)); state.setTypes(new Uint32Array(n));
    neighbors=new NeighborList(ctx,n,request.cutoff,0.3,n); neighbors.updateBox(state.box);
    pair=new PairLJCut(ctx,n,{cutoff:request.cutoff,numTypes:1}); pair.updateBox(state);
    pair.setCoeff(0,0,request.epsilon,request.sigma,request.cutoff);
    integrator=new VelocityVerlet(ctx,n,{dt:Math.fround(dt)});
    state.zeroForces(); neighbors.build(state.positionsBuffer); await pair.computeWithEnergy(state,neighbors);
    cancelled(); integrator.integrateInitial(state);
    state.zeroForces(); neighbors.build(state.positionsBuffer); const energy=await pair.computeWithEnergy(state,neighbors);
    integrator.integrateFinal(state);
    const [positions,finalVelocity,forces]=await Promise.all([state.readPositions(),state.readVelocities(),state.readForces()]);
    const error=await ctx.device.popErrorScope(); scope=false; cancelled();
    if(error||!Number.isFinite(energy)||[positions,finalVelocity,forces].some(a=>a.length!==3*n||![...a].every(Number.isFinite))) throw Error('GPU_VALIDATION');
    return {inputSHA256,sourceId:request.sourceId,dt:Math.fround(dt),initialVelocities:velocity,
      positions:[...positions],velocities:[...finalVelocity],forces:[...forces],energy,
      runtime:{engine:'webgpu-md',commit:'f18e180488b6b8512ae8f858100e9d57248fe944',three:'0.181.2',
        fallback:ctx.adapter.info?.isFallbackAdapter??ctx.adapter.isFallbackAdapter??null,
        description:[ctx.adapter.info?.vendor,ctx.adapter.info?.architecture,ctx.adapter.info?.description].filter(x=>typeof x==='string').join(' ').slice(0,192)}};
  } finally {
    try { if(ctx){
      try{await ctx.device.queue.onSubmittedWorkDone();}catch{}
      if(scope){try{await ctx.device.popErrorScope();}catch{}}
      try{integrator?.destroy?.();}finally{try{pair?.destroy();}finally{try{neighbors?.destroy();}finally{try{state?.destroy();}finally{ctx.destroy();}}}}
    }} finally { occupied=false; }
  }
}
