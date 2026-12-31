// First-party fixed entry. The linked upstream modules are provisioned only by the reviewed host build.
import { WebGPUContext } from './linked/src/compute/WebGPUContext.mjs';
import { NeighborList } from './linked/src/compute/NeighborList.mjs';
import { SimulationState } from './linked/src/core/SimulationState.mjs';
import { SimulationBox } from './linked/src/core/SimulationBox.mjs';
import { PairLJCut } from './linked/src/pair-styles/PairLJCut.mjs';
import { validateWebgpuMdLJ, webgpuMdInputIdentity } from './contract.mjs';

const commit='f18e180488b6b8512ae8f858100e9d57248fe944';
const safe = x => typeof x === 'string' ? x.replace(/[^A-Za-z0-9 ._+()/-]/g,'').slice(0,96) : '';
let occupied=0;
export async function evaluateShiftedLJ(request, inputSHA256, signal) {
  if(occupied>=1) throw new Error('GPU_BUSY');
  occupied++;
  try {return await evaluateBounded(request,inputSHA256,signal);}
  finally {occupied--;}
}
async function evaluateBounded(request, inputSHA256, signal) {
  request=validateWebgpuMdLJ(request);
  if (await webgpuMdInputIdentity(request)!==inputSHA256) throw new Error('INPUT_IDENTITY');
  if (!navigator.gpu) throw new Error('WEBGPU_UNAVAILABLE');
  let ctx, state, neighbors, pair, scope = false;
  const cancelled = () => { if (signal?.aborted) throw new DOMException('Cancelled','AbortError'); };
  try {
    cancelled();
    if (Object.hasOwn(navigator.gpu, 'requestAdapter')) throw Error('GPU_BUSY');
    const selectedAdapters = new WeakSet();
    const requestNativeAdapter = navigator.gpu.requestAdapter.bind(navigator.gpu);
    // Hardware trials use Intel. Hosted SwiftShader is a software control only.
    async function requestIntelAdapter(options = {}) {
      const adapter = await requestNativeAdapter({ ...options, powerPreference: 'low-power' });
      const info = adapter?.info ?? await adapter?.requestAdapterInfo?.();
      const identity = [info?.vendor, info?.architecture, info?.device, info?.description].join(' ');
      const fallback = info?.isFallbackAdapter ?? adapter?.isFallbackAdapter;
      if (/nvidia|geforce|\brtx\b|\bamd\b|advanced micro devices|apple|qualcomm|\barm\b/i.test(identity)) return null;
      // The pinned headless GitHub controls serve software-only fixtures on loopback.
      if (fallback === true && /swiftshader/i.test(identity) && self.location.hostname === '127.0.0.1') return adapter;
      if (fallback !== false || /swiftshader|software|llvmpipe|lavapipe|\bwarp\b/i.test(identity)) return null;
      return /\bintel\b|\b0x8086\b/i.test(identity) ? adapter : null;
    }
    Object.defineProperty(navigator.gpu, 'requestAdapter', {
      configurable: true,
      async value(options) {
        const adapter = await requestIntelAdapter(options);
        if (adapter) selectedAdapters.add(adapter);
        return adapter;
      }
    });
    try { ctx = await WebGPUContext.create(); }
    finally { delete navigator.gpu.requestAdapter; }
    if (!selectedAdapters.has(ctx.adapter)) throw Error('WEBGPU_UNAVAILABLE');
    cancelled();
    const n=request.particles.length;
    const limits=ctx.device.limits;
    // Fixed bounded allocations include a complete N-by-N neighbor list.
    const cells=request.box.map(x=>Math.floor(x/(request.cutoff+0.3))).reduce((a,b)=>a*b,1);
    const largest=Math.max(n*n*4,n*16,cells*64*4);
    if (largest > limits.maxStorageBufferBindingSize || largest > limits.maxBufferSize) throw new Error('DEVICE_LIMIT');
    ctx.device.pushErrorScope('validation'); scope=true;
    state=new SimulationState({device:ctx.device,numAtoms:n,maxNeighbors:n});
    state.setBox(SimulationBox.fromDimensions(...request.box));
    state.setPositions(new Float32Array(request.particles.flatMap(p=>p.position)));
    state.setTypes(new Uint32Array(n));
    neighbors=new NeighborList(ctx,n,request.cutoff,0.3,n);
    neighbors.updateBox(state.box);
    pair=new PairLJCut(ctx,n,{cutoff:request.cutoff,numTypes:1});
    pair.updateBox(state); pair.setCoeff(0,0,request.epsilon,request.sigma,request.cutoff);
    neighbors.build(state.positionsBuffer);
    const energy=await pair.computeWithEnergy(state,neighbors);
    const forceArray=await state.readForces();
    const error=await ctx.device.popErrorScope(); scope=false;
    if (error || !Number.isFinite(energy) || forceArray.length!==3*n || ![...forceArray].every(Number.isFinite)) throw new Error('GPU_VALIDATION');
    cancelled();
    const info=ctx.adapter.info;
    return {schema:1,state:'completed',sourceId:request.sourceId,inputSHA256,model:request.model,units:request.units,
      energyConvention:'full-neighbor-list; half pair sum; potential shifted to zero at cutoff',
      evaluatedPositions:request.particles.map(p=>({id:p.id,xyz:p.position.map(Math.fround)})),
      evaluatedParameters:{epsilon:Math.fround(request.epsilon),sigma:Math.fround(request.sigma),cutoff:Math.fround(request.cutoff),box:request.box.map(Math.fround)},
      energy,forces:Array.from({length:n},(_,i)=>({id:request.particles[i].id,xyz:Array.from(forceArray.slice(3*i,3*i+3))})),
      runtime:{engine:'webgpu-md',commit,three:'0.181.2',execution:'WebGPU compute and mapped readback',
        adapter:{vendor:safe(info?.vendor),architecture:safe(info?.architecture),description:safe(info?.description),
          fallback:typeof info?.isFallbackAdapter==='boolean'?info.isFallbackAdapter:typeof ctx.adapter.isFallbackAdapter==='boolean'?ctx.adapter.isFallbackAdapter:null}}};
  } finally {
    if (ctx) {
      try { await ctx.device.queue.onSubmittedWorkDone(); } catch {}
      if (scope) { try { await ctx.device.popErrorScope(); } catch {} }
      try { pair?.destroy(); } finally { try { neighbors?.destroy(); } finally { try { state?.destroy(); } finally { ctx.destroy(); } } }
    }
  }
}
