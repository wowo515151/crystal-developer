import { runGpuJsMatmul } from '/dataviewer/solvers/adapters/gpujs-matmul-host.mjs';
// Hosted browser-only qualification of the shared fixed-operator chain.
import { executeGpuJsMatmulChain, planGpuJsMatmulChain, gpuJsMatmulAvailability } from '/packages/chains/src/gpujs-matmul-study.js';
const check = (condition, code) => { if (!condition) throw Error(code); };
let code = 'OTHER', controller, received = 0;
const NativeWorker = globalThis.Worker;
try {
  check(gpuJsMatmulAvailability().available, 'AVAILABILITY');
  const a = [[1,2],[3,4]], b = [[5,6],[7,8]], input = {a,b};
  const plan = await planGpuJsMatmulChain(input);
  check(plan.definition.nodes[0].operator === 'gpujs-webgpu-matmul@1' && plan.order.join() === 'product', 'PLAN');
  for (const invalid of [{a:[[1]],b:[[1]]},{a:[[1,2],[3,NaN]],b},{a:[[17,0],[0,1]],b},
    {a:Array.from({length:9},()=>Array(9).fill(0)),b}]) {
    check(await planGpuJsMatmulChain(invalid).then(()=>false,()=>true), 'INVALID');
  }
  const run = async value => {
    const result = await executeGpuJsMatmulChain(value);
    const node = result.outputs[0];
    check(node.status === 'succeeded' && node.receipt.inputSHA256 === result.inputsSHA256 &&
      node.artifact.value.provenance.backend === 'webgpu' && node.artifact.value.provenance.cleanup === 'completed' &&
      node.artifact.value.provenance.reference === 'f32-input-dot-product' &&
      ['dispatches','submissions','readbacks'].every(k => node.artifact.value.provenance[k] > 0), 'RESULT');
    const product = node.artifact.value;
    check(product.kind === 'bounded-matrix-product@1' && product.dimension === value.a.length &&
      JSON.stringify(product.shape) === JSON.stringify([value.a.length,value.a.length]) &&
      product.units === 'dimensionless' && product.cells.length === value.a.length &&
      product.cells.every(row => row.length === value.a.length && row.every(Number.isFinite)), 'PRODUCT');
    return product.cells.flat();
  };
  const identity = Array.from({length:8},(_,y)=>Array.from({length:8},(_,x)=>+(x===y)));
  const signed = Array.from({length:8},(_,y)=>Array.from({length:8},(_,x)=>(y-x)/2));
  const pair = await Promise.all([run(input),run({a:signed,b:identity})]);
  check(JSON.stringify(pair[0]) === JSON.stringify([19,22,43,50]) &&
    JSON.stringify(pair[1]) === JSON.stringify(signed.flat()), 'REFERENCE');
  const legacy = await runGpuJsMatmul(input);
  check(JSON.stringify(legacy.metrics.map(x => x.value)) === JSON.stringify(pair[0]) &&
    legacy.provenance.backend === 'webgpu' && legacy.provenance.reference === 'f32-input-dot-product', 'LEGACY');
  controller = new AbortController();
  globalThis.Worker = class extends NativeWorker {
    constructor(...args) {
      super(...args);
      this.addEventListener('message', ({data}) => {
        if (data?.ok && data.cleanup === 'completed') { received++; controller.abort(); }
      }, {once:true});
    }
  };
  const cancelled = await executeGpuJsMatmulChain(input, controller.signal);
  check(received === 1 && cancelled.outputs[0].status === 'cancelled' &&
    !cancelled.outputs[0].artifact, 'CANCEL');
  globalThis.Worker = NativeWorker;
  check(JSON.stringify(await run(input)) === JSON.stringify([19,22,43,50]), 'REUSE');
  code = 'PASS';
} catch (error) {
  code = ['AVAILABILITY','PLAN','INVALID','RESULT','PRODUCT','LEGACY','REFERENCE','CANCEL','REUSE'].includes(error?.message) ? error.message : 'OTHER';
} finally { globalThis.Worker = NativeWorker; }
await fetch('/__gpujs_chain_result', {method:'POST',headers:{'content-type':'application/json',
  'x-probe-nonce':new URL(location.href).searchParams.get('nonce')},body:JSON.stringify({code})});
