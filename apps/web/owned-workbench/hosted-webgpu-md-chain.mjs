import { executeWebgpuMdLJChain, planWebgpuMdLJChain, webgpuMdLJAvailability } from '/packages/chains/src/webgpu-md-lj-study.js';
import { webgpuMdInputIdentity } from '/dataviewer/solvers/adapters/webgpu-md-lj-contract.mjs';
import { input, reference, evaluatedInput } from '/solver-pipeline/webgpu-md-runtime/fixture-coverage.mjs';

const check = (ok, code) => { if (!ok) throw Error(code); };
let code = 'OTHER';
try {
  code = 'AVAILABILITY';
  check((await webgpuMdLJAvailability()).available, code);
  code = 'PLAN';
  const plan = await planWebgpuMdLJChain(input);
  check(plan.definition.nodes[0].operator === 'webgpu-md-shifted-lj@1', code);
  code = 'INVALID';
  let invalid = false;
  try { await planWebgpuMdLJChain({...input, units:'angstrom'}); } catch { invalid = true; }
  check(invalid, code);
  code = 'RESULT';
  const result = await executeWebgpuMdLJChain(input), node = result.outputs[0], value = node.artifact?.value;
  check(node.status === 'succeeded' && value?.kind === 'shifted-lj-energy-forces@1' &&
    value.inputSHA256 === await webgpuMdInputIdentity(input) && value.sourceId === input.sourceId &&
    value.units === 'reduced-lj' && value.model === 'lj-cut-shifted' &&
    value.runtime.engine === 'webgpu-md' && value.runtime.commit === 'f18e180488b6b8512ae8f858100e9d57248fe944' &&
    value.runtime.three === '0.181.2' && value.runtime.adapter.fallback === true &&
    /swiftshader/i.test(Object.values(value.runtime.adapter).join(' ')), code);
  code = 'REFERENCE';
  const ref = reference(), evaluated = evaluatedInput();
  check(JSON.stringify(value.evaluatedPositions) === JSON.stringify(evaluated.positions) &&
    JSON.stringify(value.evaluatedParameters) === JSON.stringify(evaluated.parameters) &&
    Math.abs(value.energy - ref.energy) <= 0.00002 && value.forces.length === ref.forces.length &&
    value.forces.every((f,i) => f.id === ref.forces[i].id && f.xyz.every((x,j) => Math.abs(x-ref.forces[i].xyz[j]) <= 0.00005)), code);
  code = 'CANCEL';
  const controller = new AbortController(); controller.abort();
  const cancelled = await executeWebgpuMdLJChain(input, controller.signal);
  check(cancelled.outputs[0].status === 'cancelled' && !cancelled.outputs[0].artifact, code);
  code = 'PASS';
} catch { /* Only a bounded phase label crosses the host boundary. */ }
await fetch('/__webgpu_md_chain_result',{method:'POST',headers:{'content-type':'application/json',
  'x-probe-nonce':new URL(location.href).searchParams.get('nonce')},body:JSON.stringify({code})});
