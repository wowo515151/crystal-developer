import { validateWebgpuMdLJ, webgpuMdInputIdentity } from './webgpu-md-lj-contract.mjs';
const runtime = new URL('../../../assets/solvers/webgpu-md-f18e180488b6/runtime.mjs', import.meta.url);
let occupied=0;
export async function runWebgpuMdLJ(input, {signal} = {}) {
  const request = validateWebgpuMdLJ(input);
  if (signal?.aborted) throw new DOMException('Cancelled','AbortError');
  if (occupied>=1) throw new Error('GPU_BUSY');
  occupied++;
  try {
    const inputSHA256 = await webgpuMdInputIdentity(request);
    if (signal?.aborted) throw new DOMException('Cancelled','AbortError');
    const engine = await import(runtime.href);
    if (signal?.aborted) throw new DOMException('Cancelled','AbortError');
    const result=await engine.evaluateShiftedLJ(request, inputSHA256, signal);
    if (signal?.aborted) throw new DOMException('Cancelled','AbortError');
    return {schema:1,summary:'Shifted single-species Lennard-Jones energy and forces in reduced LJ units.',
      metrics:[{label:'Shifted LJ energy',value:result.energy,units:'reduced LJ energy'},
        {label:'Particle count',value:result.forces.length,units:'particles'}],
      provenance:{engine:result.runtime.engine,commit:result.runtime.commit,three:result.runtime.three,
        sourceId:result.sourceId,inputSHA256:result.inputSHA256,model:result.model,units:result.units,
        energyConvention:result.energyConvention,execution:result.runtime.execution},shiftedLJ:result};
  } finally { occupied--; } // Release after actual engine settlement, including queue cleanup.
}

// Explicit opt-in only. The fixed runtime must be provisioned before use.
export const webgpuMdLJAdapter=Object.freeze({
  id:'webgpu-md-lj-shifted',
  run:runWebgpuMdLJ,
  evidence:Object.freeze([
    'https://github.com/andeplane/webgpu-md/tree/f18e180488b6b8512ae8f858100e9d57248fe944',
    'https://www.npmjs.com/package/three/v/0.181.2',
  ]),
});

export async function checkWebgpuMdLJAvailability() {
  if (!globalThis.navigator?.gpu) return {available:false,reason:'WebGPU API unavailable'};
  try {
    const response=await fetch(runtime.href,{method:'HEAD',cache:'no-store'});
    if (!response.ok || !/javascript/i.test(response.headers.get('content-type')??''))
      return {available:false,reason:'Fixed WebGPU-MD runtime not provisioned'};
    return {available:true,reason:'Runtime present; a compatible adapter is required at execution'};
  } catch {
    return {available:false,reason:'Fixed WebGPU-MD runtime unavailable'};
  }
}
