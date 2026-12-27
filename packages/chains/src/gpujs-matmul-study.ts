import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import { executePlannedChain, freezeChain, orderTypedChain, type TypedChainDefinition } from './chain-executor.ts';
import { sha256Text } from './sha256.ts';
import { gpuJsMatmulLifecycleSnapshot, runGpuJsMatmulProduct, validateGpuJsMatmulInput } from '../../../dataviewer/solvers/adapters/gpujs-matmul-host.mjs';

// Browser-hosted, dimensionless matrix products only. The host provisions the pinned
// GPU.js runtime beside the fixed worker. No executable source is accepted as input.
export const gpuJsMatmulOperator = Object.freeze({
  'gpujs-webgpu-matmul@1': Object.freeze({ input: 'bounded-square-matrices@1',
    output: 'bounded-matrix-product@1', kind: 'operator', method: 'gpujs-webgpu-matmul@1' })
});
const hash = (v: unknown) => sha256Text(canonical(v));
const fault = (code: string) => Object.assign(Error(code), { code });

/** API availability is a prerequisite; the fixed worker checks the actual adapter. */
export function gpuJsMatmulAvailability() {
  return typeof Worker === 'function' && typeof navigator !== 'undefined' &&
    globalThis.isSecureContext === true && 'gpu' in navigator
    ? { available: true as const, scope: 'browser-api-only' as const }
    : { available: false as const, code: 'GPUJS_UNAVAILABLE' as const };
}

/** Read-only execution capacity for the workbench's fixed GPU adapter. */
export function gpuJsMatmulCapacitySnapshot() { return gpuJsMatmulLifecycleSnapshot(); }

/** Plan a fixed operator without issuing a worker or accepting executable locations. */
export async function planGpuJsMatmulChain(raw: unknown) {
  inspectJson(raw, { maxBytes: 16384, maxDepth: 5, maxNodes: 256, maxArrayLength: 8, maxProperties: 2 });
  const matrices = validateGpuJsMatmulInput(raw);
  const definition: TypedChainDefinition = {
    schemaVersion: 1, id: 'gpuJsMatmul', nodes: [{ id: 'product', operator: 'gpujs-webgpu-matmul@1',
      parameters: {}, binding: { input: 'matrices' } }], outputs: ['product'],
    limits: { maxNodes: 1, concurrency: 1, timeoutMs: 30000, runTimeoutMs: 30000 }
  };
  const inputs = { matrices };
  const order = orderTypedChain(definition.nodes, definition.outputs, gpuJsMatmulOperator, (_node, input, port) => {
    if (input !== 'matrices' || port !== gpuJsMatmulOperator['gpujs-webgpu-matmul@1'].input) throw fault('VALIDATION_FAILED');
  });
  return freezeChain({ definition, inputs, order, definitionSHA256: await hash(definition), inputsSHA256: await hash(inputs) });
}

/** Execute through the shared chain scheduler and the existing fixed browser adapter. */
export async function executeGpuJsMatmulChain(raw: unknown, signal?: AbortSignal) {
  const plan = await planGpuJsMatmulChain(raw);
  return executePlannedChain(plan, async (_node, _parent, active) => {
    if (!gpuJsMatmulAvailability().available) throw fault('GPUJS_UNAVAILABLE');
    try {
      const value = await runGpuJsMatmulProduct(plan.inputs.matrices, { signal: active });
      return { value, receipt: { method: 'gpujs-webgpu-matmul@1', inputSHA256: plan.inputsSHA256,
        backend: 'webgpu', reference: 'f32-input-dot-product', scope: 'bounded-dimensionless-matrix-product' } };
    } catch (error) {
      if (active.aborted || (error as { code?: string })?.code === 'CANCELLED') throw fault('CANCELLED');
      const message = (error as Error)?.message;
      const codes = ['GPUJS_UNAVAILABLE','GPUJS_INPUT','GPUJS_RUNTIME','GPUJS_FALLBACK','GPUJS_RESULT',
        'GPUJS_REFERENCE','GPUJS_COMPUTE','GPUJS_CLEANUP'];
      throw fault(codes.includes(message) ? message : 'OPERATOR_FAILED');
    }
  }, signal);
}
