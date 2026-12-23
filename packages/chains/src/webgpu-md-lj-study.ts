import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import { executePlannedChain, freezeChain, orderTypedChain, type TypedChainDefinition } from './chain-executor.ts';
import { sha256Text } from './sha256.ts';
import { runWebgpuMdLJ, checkWebgpuMdLJAvailability } from '../../../dataviewer/solvers/adapters/webgpu-md-lj-adapter.mjs';
import { validateWebgpuMdLJ, webgpuMdInputIdentity } from '../../../dataviewer/solvers/adapters/webgpu-md-lj-contract.mjs';

export const webgpuMdLJOperator = Object.freeze({
  'webgpu-md-shifted-lj@1': Object.freeze({ input: 'shifted-lj-request@1',
    output: 'shifted-lj-energy-forces@1', kind: 'operator', method: 'webgpu-md-shifted-lj@1' })
});
const hash = (value: unknown) => sha256Text(canonical(value));
const fault = (code: string) => Object.assign(Error(code), { code });

/** Availability checks the fixed same-origin runtime, not the hardware adapter. */
export async function webgpuMdLJAvailability() {
  if (typeof navigator === 'undefined' || !globalThis.isSecureContext || !('gpu' in navigator) || !(navigator as { gpu?: unknown }).gpu)
    return { available: false as const, code: 'WEBGPU_UNAVAILABLE' as const };
  const status = await checkWebgpuMdLJAvailability();
  return status.available ? { available: true as const, scope: 'browser-runtime-only' as const } :
    { available: false as const, code: 'DEPENDENCY_UNAVAILABLE' as const };
}

/** Plan the existing supplied-coordinate single point without executing it. */
export async function planWebgpuMdLJChain(raw: unknown) {
  inspectJson(raw, { maxBytes: 16384, maxDepth: 6, maxNodes: 512, maxArrayLength: 32, maxProperties: 9 });
  const request = validateWebgpuMdLJ(raw);
  const definition: TypedChainDefinition = {
    schemaVersion: 1, id: 'webgpuMdShiftedLJ', nodes: [{ id: 'singlePoint', operator: 'webgpu-md-shifted-lj@1',
      parameters: {}, binding: { input: 'request' } }], outputs: ['singlePoint'],
    limits: { maxNodes: 1, concurrency: 1, timeoutMs: 30000, runTimeoutMs: 30000 }
  };
  const inputs = { request };
  const order = orderTypedChain(definition.nodes, definition.outputs, webgpuMdLJOperator, (_node, input, port) => {
    if (input !== 'request' || port !== webgpuMdLJOperator['webgpu-md-shifted-lj@1'].input) throw fault('VALIDATION_FAILED');
  });
  return freezeChain({ definition, inputs, order, definitionSHA256: await hash(definition), inputsSHA256: await hash(inputs) });
}

/** Retain the adapter's scientific payload directly, with its fixed runtime and request identity. */
export async function executeWebgpuMdLJChain(raw: unknown, signal?: AbortSignal) {
  const plan = await planWebgpuMdLJChain(raw);
  return executePlannedChain(plan, async (_node, _parent, active) => {
    const availability = await webgpuMdLJAvailability();
    if (!availability.available) throw fault(availability.code);
    if (active.aborted) throw fault('CANCELLED');
    try {
      const result = await runWebgpuMdLJ(plan.inputs.request, { signal: active });
      const value = result.shiftedLJ;
      const inputSHA256 = await webgpuMdInputIdentity(plan.inputs.request);
      const runtime = value.runtime;
      if (value.schema !== 1 || value.state !== 'completed' || value.inputSHA256 !== inputSHA256 ||
          value.sourceId !== plan.inputs.request.sourceId || value.model !== 'lj-cut-shifted' || value.units !== 'reduced-lj' ||
          runtime.engine !== 'webgpu-md' || runtime.commit !== 'f18e180488b6b8512ae8f858100e9d57248fe944' ||
          runtime.three !== '0.181.2' || !Number.isFinite(value.energy) ||
          value.forces.length !== plan.inputs.request.particles.length ||
          value.forces.some((f: { id: string; xyz: number[] }, i: number) => f.id !== plan.inputs.request.particles[i].id ||
            f.xyz.length !== 3 || !f.xyz.every(Number.isFinite))) throw fault('GPU_VALIDATION');
      return { value: { kind: 'shifted-lj-energy-forces@1', ...value },
        receipt: { method: 'webgpu-md-shifted-lj@1', inputSHA256, backend: 'webgpu',
          reference: 'shifted-lj-single-point', scope: 'bounded-supplied-coordinate-single-species' } };
    } catch (error) {
      if (active.aborted || (error as Error)?.name === 'AbortError') throw fault('CANCELLED');
      const code = (error as Error)?.message;
      const allowed = ['GPU_BUSY','WEBGPU_UNAVAILABLE','DEVICE_LIMIT','GPU_VALIDATION','CANCELLED'];
      throw fault(allowed.includes(code) ? code : 'OPERATOR_FAILED');
    }
  }, signal);
}
