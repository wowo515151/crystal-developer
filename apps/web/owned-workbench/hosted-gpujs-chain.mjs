import { runGpuJsMatmul, runGpuJsMatmulProduct, gpuJsMatmulLifecycleSnapshot } from '/dataviewer/solvers/adapters/gpujs-matmul-host.mjs';
// Hosted browser-only qualification of the shared fixed-operator chain.
import { executeGpuJsMatmulChain, planGpuJsMatmulChain, gpuJsMatmulAvailability } from '/packages/chains/src/gpujs-matmul-study.js';
import { executeGpuJsMatmulChain as sdkRun, gpuJsMatmulAvailability as sdkAvailability,
  exportGpuJsMatmulProject, inspectGpuJsMatmulProject, exportGpuJsMatmulResearchPackage,
  reopenGpuJsMatmulResearchPackage } from '/packages/sdk/src/gpujs-matmul-browser.mjs';
import { dispatchGpuJsMatmulAgent } from '/packages/sdk/src/gpujs-matmul-agent.mjs';
const check = (condition, code) => { if (!condition) throw Error(code); };
let code = 'OTHER', controller, received = 0;
let directResult;
const command = input => ({ protocolVersion:1, requestId:'gpu-fixture', method:'studies.runGpuJsMatmul', arguments:[input] });
const dispatch = async (value, signal) => JSON.parse(await dispatchGpuJsMatmulAgent(JSON.stringify(value), signal));
const identityOf = result => {
  const node = result.outputs[0];
  return JSON.stringify([result.definitionSHA256,result.inputsSHA256,node.status,node.artifact,node.receipt]);
};
const NativeWorker = globalThis.Worker;
// Delay delivery of a genuine worker acknowledgement, without replacing its result.
function holdFirstAcknowledgement() {
  const state = {};
  globalThis.Worker = class extends NativeWorker {
    constructor(...args) {
      super(...args);
      if (!state.worker) state.worker = this;
    }
    set onmessage(handler) {
      super.onmessage = event => {
        if (this === state.worker && !state.delivered) {
          state.delivered = () => handler(event);
          state.realCleanup = event.data?.cleanup === 'completed' && event.data?.ok === true;
        } else handler(event);
      };
    }
  };
  return state;
}
async function until(predicate, code) {
  const deadline = performance.now() + 25000;
  while (!predicate()) {
    if (performance.now() >= deadline) throw Error(code);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}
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
    if (value === input) directResult = result;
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
  check(sdkAvailability().available, 'SDK_AVAILABILITY');
  const sdk = await sdkRun(input), agent = await dispatch(command(input));
  check(agent.ok && agent.requestId === 'gpu-fixture' && agent.method === 'studies.runGpuJsMatmul' &&
    identityOf(directResult) === identityOf(sdk) && identityOf(sdk) === identityOf(agent.value), 'SDK_IDENTITY');
  for (const invalid of [{...command(input),method:'studies.runGpuJsMatmul;import'},
    {...command(input),url:'https://invalid.example/'}, command({...input,kernel:'return 1'}),
    command({a:[[1]],b:[[1]]})]) {
    const rejected = await dispatch(invalid);
    check(!rejected.ok && rejected.error.code === 'VALIDATION_FAILED', 'AGENT_INVALID');
  }
  const pre = new AbortController(); pre.abort();
  const preAgent = await dispatch(command(input),pre.signal), preSdk = await sdkRun(input,pre.signal);
  check(!preAgent.ok && preAgent.error.code === 'CANCELLED' &&
    preSdk.outputs[0].status === 'cancelled' && !preSdk.outputs[0].artifact, 'SDK_CANCEL');
  let importedWorkers = 0;
  globalThis.Worker = class extends NativeWorker { constructor(...args) { super(...args); importedWorkers++; } };
  const project = await exportGpuJsMatmulProject(directResult);
  const reopened = await inspectGpuJsMatmulProject(project);
  const bundle = await exportGpuJsMatmulResearchPackage(project);
  const restored = await reopenGpuJsMatmulResearchPackage(bundle.text);
  check(reopened.trust === 'integrity-checked-untrusted' && !reopened.executionAuthority &&
    restored.trust === 'integrity-checked-untrusted' && !restored.executionAuthority &&
    identityOf(reopened.result) === identityOf(directResult) && identityOf(restored.result) === identityOf(directResult) &&
    ['included','reference-only','unavailable'].every(s=>restored.dependencies.some(d=>d.availability===s)) &&
    restored.missingDependencies.length === 2 && importedWorkers === 0, 'PROJECT_REOPEN');
  const corrupt = JSON.parse(bundle.text);
  corrupt.entries.find(e=>e.id==='source').data.a[0][0] = 99;
  const badResult = JSON.parse(JSON.stringify(directResult)); badResult.outputs[0].artifact.value.cells[0][0] = 999;
  check(await reopenGpuJsMatmulResearchPackage(JSON.stringify(corrupt)).then(()=>false,()=>true) &&
    await exportGpuJsMatmulProject(badResult).then(()=>false,()=>true), 'PROJECT_INVALID');
  const cancelledProject = await exportGpuJsMatmulProject(preSdk);
  const cancelledOpen = await inspectGpuJsMatmulProject(cancelledProject);
  check(cancelledOpen.result.outputs[0].status === 'cancelled' && !cancelledOpen.result.outputs[0].artifact &&
    importedWorkers === 0, 'PROJECT_REOPEN');
  globalThis.Worker = NativeWorker;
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
  const cancelled = await sdkRun(input, controller.signal);
  check(received === 1 && cancelled.outputs[0].status === 'cancelled' &&
    !cancelled.outputs[0].artifact, 'CANCEL');
  controller = new AbortController(); received = 0;
  const agentCancelled = await dispatch(command(input), controller.signal);
  check(received === 1 && !agentCancelled.ok && agentCancelled.error.code === 'CANCELLED', 'SDK_CANCEL');
  globalThis.Worker = NativeWorker;
  check(JSON.stringify(await run(input)) === JSON.stringify([19,22,43,50]), 'REUSE');
  const held = holdFirstAcknowledgement(), cancel = new AbortController();
  const first = runGpuJsMatmulProduct(input, {signal:cancel.signal}).then(()=>false, e=>e.code === 'CANCELLED');
  await until(()=>!!held.worker, 'LEASE');
  cancel.abort();
  check(await first, 'LEASE');
  const survivor = runGpuJsMatmulProduct(input);
  await until(()=>gpuJsMatmulLifecycleSnapshot().queued === 1, 'LEASE');
  await until(()=>!!held.delivered, 'ACK');
  const pending = gpuJsMatmulLifecycleSnapshot();
  check(held.realCleanup && pending.running === 1 && pending.awaitingCleanup === 1 && pending.queued === 1, 'ACK');
  held.delivered();
  const survived = await survivor;
  check(JSON.stringify(survived.cells.flat()) === JSON.stringify([19,22,43,50]), 'SURVIVOR');
  globalThis.Worker = NativeWorker;
  check(JSON.stringify(await run(input)) === JSON.stringify([19,22,43,50]), 'REUSE');
  const lost = holdFirstAcknowledgement();
  const failed = runGpuJsMatmulProduct(input).then(()=>false, ()=>true);
  await until(()=>!!lost.delivered, 'Q_WAIT');
  check(lost.realCleanup, 'Q_ACK');
  lost.worker.dispatchEvent(new Event('messageerror'));
  check(gpuJsMatmulLifecycleSnapshot().quarantined === 1, 'Q_EVENT');
  check(await failed, 'Q_EVENT');
  const closed = gpuJsMatmulLifecycleSnapshot();
  check(closed.quarantined === 1 && closed.closed && closed.running === 1, 'Q_CLOSE');
  check(await runGpuJsMatmulProduct(input).then(()=>false, ()=>true), 'Q_REJECT');
  code = 'PASS';
} catch (error) {
  code = ['AVAILABILITY','PLAN','INVALID','RESULT','PRODUCT','LEGACY','REFERENCE','CANCEL','REUSE','LEASE','ACK','SURVIVOR','Q_WAIT','Q_ACK','Q_EVENT','Q_CLOSE','Q_REJECT','SDK_AVAILABILITY','SDK_IDENTITY','AGENT_INVALID','SDK_CANCEL','PROJECT_REOPEN','PROJECT_INVALID'].includes(error?.message) ? error.message : 'OTHER';
} finally { globalThis.Worker = NativeWorker; }
await fetch('/__gpujs_chain_result', {method:'POST',headers:{'content-type':'application/json',
  'x-probe-nonce':new URL(location.href).searchParams.get('nonce')},body:JSON.stringify({code})});
