import { validateSolverResult } from '../adapter-contract.mjs';
import { loadOrbitalField, loadOrbitalLibrary } from '../../orbitals/library.mjs';
import { cafesQh9GpuJsProjector } from './gpujs-qh9-orbital-host.mjs';

function denseIndices(value) {
  return Array.isArray(value) && Reflect.ownKeys(value).length === value.length + 1 &&
    Array.from({ length:value.length },(_,index)=>Object.hasOwn(value,index));
}

export async function runCafesQh9OrbitalGpuJs(input,{signal}={}) {
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.getPrototypeOf(input)!==Object.prototype||
    Reflect.ownKeys(input).sort().join(',')!=='indices,sampleId,sourceIndex'||
    typeof input.sampleId!=='string'||!/^qm9_\d{6}:frame-\d{6}$/.test(input.sampleId)||
    !Number.isSafeInteger(input.sourceIndex)||input.sourceIndex<1||input.sourceIndex>256||
    !denseIndices(input.indices)||input.indices.length<1||input.indices.length>32||
    input.indices.some(index=>!Number.isSafeInteger(index)||index<0||index>=35000)||new Set(input.indices).size!==input.indices.length)
    throw Object.assign(Error('GPUJS_INPUT'),{code:'GPUJS_INPUT'});
  const library=await loadOrbitalLibrary({manifestUrl:'../orbitals/library.json',signal});
  const matches=library.datasets.flatMap(dataset=>dataset.fields.map(field=>({dataset,field}))).filter(({field})=>
    field.evaluator?.type==='stored-qh9-rhf-mo'&&field.evaluator.sourceSampleId===input.sampleId&&
    field.evaluator.sourceIndex===input.sourceIndex);
  if(matches.length!==1)throw Object.assign(Error('COVERAGE_UNAVAILABLE'),{code:'COVERAGE_UNAVAILABLE'});
  const {dataset,field}=matches[0];
  const loaded=await loadOrbitalField(dataset,field,{baseUrl:'../orbitals/',signal,projectStoredQh9Mo:cafesQh9GpuJsProjector});
  const projection=loaded.projection;
  if(!projection)throw Object.assign(Error('GPUJS_RESULT'),{code:'GPUJS_RESULT'});
  const values=loaded.grid.values;
  const minimum=values.reduce((value,next)=>Math.min(value,next),Infinity);
  const maximum=values.reduce((value,next)=>Math.max(value,next),-Infinity);
  const source=dataset.source??{};
  return validateSolverResult({summary:`Stored CAFES-QM9 source RHF spatial MO field; ${projection.backend}. Scientific accuracy is not qualified.`,
    metrics:[{label:'Field voxels',value:loaded.grid.voxelCount,units:'voxels'},
      {label:'Minimum amplitude',value:minimum,units:field.units},{label:'Maximum amplitude',value:maximum,units:field.units},
      {label:'Maximum CPU parity error',value:projection.maxReferenceError,units:field.units},
      {label:'Full grid elapsed',value:projection.gridElapsedMs,units:'ms'},
      {label:'Projection batch elapsed sum',value:projection.projectionBatchElapsedMs,units:'ms'}],
    provenance:{engine:'CAFES-QM9 retained stored-QH9 evaluator',sourceSampleId:field.evaluator.sourceSampleId,
      sourceOrbitalIndex:field.evaluator.sourceIndex,sourceShardSHA256:field.evaluator.sourceShardSHA256,
      geometryFrameSHA256:field.evaluator.geometryFrameSHA256,sourcePayloadSHA256:field.sha256,
      decodedPayloadSHA256:field.textSHA256,sourceLicense:source.license,doi:source.doi,fieldUnits:field.units,
      scientificAccuracy:'not-qualified',
      backend:projection.backend,fallbackReason:projection.fallbackReason??null,deviceIdentitySHA256:projection.deviceIdentitySHA256,
      adapterClass:projection.adapterClass,hardwareGainEligible:false,limits:projection.limits??null,
      dispatches:projection.dispatches,submissions:projection.submissions,readbacks:projection.readbacks,
      maxReferenceError:projection.maxReferenceError,projectionBatchElapsedMs:projection.projectionBatchElapsedMs,
      gridElapsedMs:projection.gridElapsedMs,cleanup:projection.cleanup??'not-applicable-cpu-fallback',solverRun:false}});
}

export function cafesQh9OrbitalGpuJsAvailability() {
  return {available:typeof Worker==='function'&&typeof navigator!=='undefined'&&globalThis.isSecureContext===true&&'gpu' in navigator,
    fallback:'cpu-retained-qh9-evaluator',scope:'availability-only; no adapter or execution proof'};
}
