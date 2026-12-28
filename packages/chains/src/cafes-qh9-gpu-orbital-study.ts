import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import { executePlannedChain, freezeChain, orderTypedChain, type TypedChainDefinition } from './chain-executor.ts';
import { sha256Text } from './sha256.ts';
import { inspectBrowserCafesFieldGpu } from '../../../packages/data/src/cafes-browser-catalogue.mjs';

export const cafesQh9GpuOrbitalOperator = Object.freeze({
  'cafes-qh9-rhf-mo-gpujs@1': Object.freeze({ input:'cafes-qh9-rhf-mo-selection@1',
    output:'cafes-qh9-rhf-mo-field@1', kind:'operator', method:'cafes-qh9-rhf-mo-gpujs@1' })
});
const hash = (value: unknown) => sha256Text(canonical(value));
const fail = (code: string) => Object.assign(Error(code), { code });
const denseIndices = (value: unknown): value is number[] => Array.isArray(value) &&
  Reflect.ownKeys(value).length === value.length + 1 && Array.from({length:value.length},(_,index)=>Object.hasOwn(value,index)).every(Boolean);
const errorCodes = new Set(['CANCELLED','VALIDATION_FAILED','COVERAGE_UNAVAILABLE','DATA_CORRUPT',
  'GPUJS_INPUT','GPUJS_LIMIT','GPUJS_DEVICE_IDENTITY_UNAVAILABLE','GPUJS_DEVICE_LOST','GPUJS_RUNTIME',
  'GPUJS_RESULT','GPUJS_REFERENCE','GPUJS_COMPUTE','GPUJS_CLEANUP','RESOURCE_LIMIT']);

export function cafesQh9GpuOrbitalAvailability() {
  const api = typeof Worker === 'function' && typeof navigator !== 'undefined' &&
    globalThis.isSecureContext === true && 'gpu' in navigator;
  return { available:api, fallback:'cpu-retained-qh9-evaluator', scope:api?'api-present-adapter-not-yet-proven':'cpu-fallback-only' } as const;
}

export async function planCafesQh9GpuOrbital(raw: unknown) {
  inspectJson(raw, { maxBytes:4096, maxDepth:4, maxNodes:128, maxArrayLength:32, maxProperties:3 });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).sort().join(',') !== 'sampleId,sampleIndices,sourceIndex')
    throw fail('VALIDATION_FAILED');
  const value = raw as { sampleId?:unknown;sourceIndex?:unknown;sampleIndices?:unknown };
  if (typeof value.sampleId !== 'string' || !/^qm9_\d{6}:frame-\d{6}$/.test(value.sampleId) ||
      !Number.isSafeInteger(value.sourceIndex) || (value.sourceIndex as number)<1 || (value.sourceIndex as number)>256 ||
      !denseIndices(value.sampleIndices) || value.sampleIndices.length<1 || value.sampleIndices.length>32 ||
      value.sampleIndices.some(index=>!Number.isSafeInteger(index)||index<0||index>=35000) ||
      new Set(value.sampleIndices).size!==value.sampleIndices.length) throw fail('VALIDATION_FAILED');
  const selection = { sampleId:value.sampleId, sourceIndex:value.sourceIndex, sampleIndices:[...value.sampleIndices] };
  const definition: TypedChainDefinition = { schemaVersion:1, id:'cafesQh9GpuOrbital', nodes:[{
    id:'project',operator:'cafes-qh9-rhf-mo-gpujs@1',parameters:{},binding:{input:'selection'}
  }], outputs:['project'], limits:{maxNodes:1,concurrency:1,timeoutMs:120000,runTimeoutMs:120000} };
  const inputs = { selection };
  const order = orderTypedChain(definition.nodes,definition.outputs,cafesQh9GpuOrbitalOperator,(_node,input,port)=>{
    if(input!=='selection'||port!==cafesQh9GpuOrbitalOperator['cafes-qh9-rhf-mo-gpujs@1'].input)throw fail('VALIDATION_FAILED');
  });
  return freezeChain({definition,inputs,order,definitionSHA256:await hash(definition),inputsSHA256:await hash(inputs)});
}

/** Execute the existing source-pinned stored-QH9 orbital evaluator with a fixed optional WebGPU projection. */
export async function executeCafesQh9GpuOrbital(raw: unknown, signal?: AbortSignal) {
  const plan = await planCafesQh9GpuOrbital(raw);
  if (signal?.aborted) throw fail('CANCELLED');
  return executePlannedChain(plan,async(_node,_parent,active)=>{
    try {
      const selection=plan.inputs.selection;
      const value=await inspectBrowserCafesFieldGpu({sampleId:selection.sampleId,field:'rhf-mo',index:selection.sourceIndex,
        indices:selection.sampleIndices},active);
      if(active.aborted)throw fail('CANCELLED');
      if(!value.projection)throw fail('GPUJS_RESULT');
      return {value,receipt:{method:'cafes-qh9-rhf-mo-gpujs@1',sourceSampleId:value.sampleId,
        sourceOrbitalIndex:value.sourceOrbitalIndex,sourceShardSHA256:value.source.shardSHA256,
        geometryFrameSHA256:value.source.geometryFrameSHA256,backend:value.projection.backend,
        deviceIdentitySHA256:value.projection.deviceIdentitySHA256,inputSHA256:plan.inputsSHA256,
        scientificAccuracy:value.scientificAccuracy,solverRun:false}};
    } catch(error) {
      if(active.aborted)throw fail('CANCELLED');
      const code=error?.code;
      throw fail(errorCodes.has(code)?code:'OPERATOR_FAILED');
    }
  },signal);
}
