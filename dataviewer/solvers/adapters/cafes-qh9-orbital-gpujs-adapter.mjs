import { validateSolverResult } from '../adapter-contract.mjs';
import { loadOrbitalField, loadOrbitalLibrary } from '../../orbitals/library.mjs';
import { cafesQh9GpuJsProjector } from './gpujs-qh9-orbital-host.mjs';
import { compareCafesQh9BenchmarkFields, loadCafesQh9DeploymentEvidence,
  normalizeCafesQh9BenchmarkSelection, summarizeCafesGpuAdapterMetadata } from './cafes-qh9-benchmark-evidence.mjs';

function sameGrid(left,right) {
  if(!left||!right||left.inputUnits!==right.inputUnits||left.units!==right.units||left.voxelCount!==right.voxelCount||
    !Array.isArray(left.dimensions)||!Array.isArray(right.dimensions)||left.dimensions.length!==3||right.dimensions.length!==3||
    !Array.isArray(left.origin)||!Array.isArray(right.origin)||left.origin.length!==3||right.origin.length!==3||
    !Array.isArray(left.axes)||!Array.isArray(right.axes)||left.axes.length!==3||right.axes.length!==3) return false;
  return JSON.stringify(left.dimensions)===JSON.stringify(right.dimensions)&&JSON.stringify(left.origin)===JSON.stringify(right.origin)&&
    JSON.stringify(left.axes)===JSON.stringify(right.axes);
}

export async function runCafesQh9OrbitalGpuJs(input,{signal}={}) {
  const controller=new AbortController();
  const abort=()=>controller.abort();
  if(signal?.aborted)controller.abort();
  else signal?.addEventListener('abort',abort,{once:true});
  const timer=setTimeout(abort,120000);
  try { return await runCafesQh9OrbitalGpuJsBounded(input,controller.signal); }
  finally { clearTimeout(timer); signal?.removeEventListener('abort',abort); }
}

async function runCafesQh9OrbitalGpuJsBounded(input,signal) {
  const selections=normalizeCafesQh9BenchmarkSelection(input);
  const deployment=await loadCafesQh9DeploymentEvidence({baseUrl:'../../',signal,moduleUrl:import.meta.url,
    workerUrl:new URL('./gpujs-qh9-orbital-worker.js',import.meta.url)});
  const library=await loadOrbitalLibrary({manifestUrl:'../orbitals/library.json',signal});
  const measurements=[];
  let reportedAdapterMetadataSHA256=null;
  for(const selection of selections) {
    if(signal?.aborted)throw Object.assign(Error('CANCELLED'),{code:'CANCELLED'});
    const matches=library.datasets.flatMap(dataset=>dataset.fields.map(field=>({dataset,field}))).filter(({field})=>
      field.evaluator?.type==='stored-qh9-rhf-mo'&&field.evaluator.sourceSampleId===selection.sampleId&&
      field.evaluator.sourceIndex===selection.sourceIndex);
    if(matches.length!==1)throw Object.assign(Error('COVERAGE_UNAVAILABLE'),{code:'COVERAGE_UNAVAILABLE'});
    const {dataset,field}=matches[0];
    const startedCpu=performance.now();
    const cpu=await loadOrbitalField(dataset,field,{baseUrl:'../orbitals/',signal,freshStoredPayload:true});
    const cpuElapsedMs=performance.now()-startedCpu;
    if(signal?.aborted)throw Object.assign(Error('CANCELLED'),{code:'CANCELLED'});
    const startedGpu=performance.now();
    const gpu=await loadOrbitalField(dataset,field,{baseUrl:'../orbitals/',signal,projectStoredQh9Mo:cafesQh9GpuJsProjector,freshStoredPayload:true});
    const gpuElapsedMs=performance.now()-startedGpu;
    const projection=gpu.projection;
    if(!projection||!sameGrid(cpu.grid,gpu.grid)||selection.indices.some(index=>index>=cpu.grid.voxelCount))
      throw Object.assign(Error('GPUJS_GRID_IDENTITY'),{code:'GPUJS_GRID_IDENTITY'});
    const comparison=compareCafesQh9BenchmarkFields(cpu.grid.values,gpu.grid.values);
    if(projection.backend==='webgpu') {
      if(reportedAdapterMetadataSHA256&&reportedAdapterMetadataSHA256!==projection.deviceIdentitySHA256)
        throw Object.assign(Error('GPUJS_ADAPTER_METADATA_CHANGED'),{code:'GPUJS_ADAPTER_METADATA_CHANGED'});
      reportedAdapterMetadataSHA256=projection.deviceIdentitySHA256;
    }
    const selectedValues=selection.indices.map(index=>Object.freeze({index,cpuValue:cpu.grid.values[index],gpuValue:gpu.grid.values[index]}));
    measurements.push(Object.freeze({sampleId:field.evaluator.sourceSampleId,sourceIndex:field.evaluator.sourceIndex,fieldUnits:field.units,
      sourceShardSHA256:field.evaluator.sourceShardSHA256,geometryFrameSHA256:field.evaluator.geometryFrameSHA256,
      payloadSHA256:field.sha256,decodedPayloadSHA256:field.textSHA256,voxelCount:cpu.grid.voxelCount,
      grid:{dimensions:cpu.grid.dimensions,originAngstrom:cpu.grid.origin,axesAngstrom:cpu.grid.axes,
        inputUnits:cpu.grid.inputUnits,units:cpu.grid.units},maximumSelectedIndex:Math.max(...selection.indices),
      gpuProjectionBatchCount:projection.batches??null,maxGpuRowsPerBatch:2048,
      gridSlabsAtWorkerBatchCap:Math.ceil(cpu.grid.voxelCount/2048),
      selectedValues,comparisonBackends:projection.backend==='webgpu'?'cpu-retained-qh9 versus webgpu':'cpu-retained-qh9 versus cpu-fallback',
      cpu:{backend:'cpu-retained-qh9',elapsedMs:cpuElapsedMs,cleanup:'not-applicable'},
      gpu:{backend:projection.backend,elapsedMs:gpuElapsedMs,reportedAdapterMetadataSHA256:projection.deviceIdentitySHA256,
        adapterClass:projection.adapterClass??'not-used',limits:projection.limits??null,
        fallbackAdapterStatus:projection.fallbackAdapterStatus??'not-exposed',
        fallbackReason:projection.fallbackReason??null,dispatches:projection.dispatches,submissions:projection.submissions,
        readbacks:projection.readbacks,projectionBatchElapsedMs:projection.projectionBatchElapsedMs,
        projectionGridElapsedMs:projection.gridElapsedMs??null,
        cleanup:projection.cleanup??'not-applicable-cpu-fallback',
        measurementGroup:projection.backend==='webgpu'?'webgpu-device-unqualified':'cpu-fallback-no-gpu-measurement'},comparison}));
  }
  const webgpuRows=measurements.filter(row=>row.gpu.backend==='webgpu');
  const adapterEvidence=webgpuRows.length? summarizeCafesGpuAdapterMetadata(webgpuRows.map(row=>row.gpu)):null;
  const source=library.datasets.find(dataset=>dataset.fields.some(field=>field.evaluator?.type==='stored-qh9-rhf-mo'))?.source??{};
  return validateSolverResult({summary:`CPU and requested GPU-route field measurements for ${measurements.length} retained CAFES-QM9 sample(s). Scientific accuracy and hardware gain are not qualified.`,
    metrics:measurements.flatMap((row,index)=>[
      {label:`${index+1} CPU field elapsed`,value:row.cpu.elapsedMs,units:'ms'},
      {label:`${index+1} ${row.gpu.backend==='webgpu'?'WebGPU field elapsed':'GPU route CPU fallback elapsed'}`,value:row.gpu.elapsedMs,units:'ms'},
      {label:`${index+1} maximum ${row.gpu.backend==='webgpu'?'CPU/WebGPU':'CPU/fallback'} absolute error`,value:row.comparison.maxAbsoluteError,units:row.fieldUnits}]),
    provenance:{cafesGpuPairedQualification:1,engine:'CAFES-QM9 retained stored-QH9 field comparison',deploymentEvidence:deployment,
      sampleCount:measurements.length,samples:measurements,sourceLicense:source.license,doi:source.doi,
      selectionScope:'Only the two source-profile-pinned sample/MO pairs are accepted; each sample is separately required to exist in the deployed orbital library. The deployment inventory and source-profile pin are distinct evidence.',
      comparisonPolicy:'Per-voxel numerical screen only; not a scientific accuracy threshold.',
      runTimeoutMs:120000,maxSamplesPerRun:2,maxVoxelsPerSample:35000,maxBasisFunctions:256,
      sameReportedAdapterMetadataAcrossSamples:adapterEvidence?.sameReportedAdapterMetadata??false,
      reportedAdapterMetadataSHA256:adapterEvidence?.reportedAdapterMetadataSHA256??null,
      adapterClassification:adapterEvidence?.adapterClassification??'no-webgpu-backend',
      reportedFallbackAdapter:adapterEvidence?.reportedFallbackAdapter??false,
      physicalDeviceIdentityConfirmed:false,
      deviceIdentityLimit:adapterEvidence?.identityLimit??'No WebGPU adapter metadata was returned; no physical device identity is established.',
      hardwareGainEligible:false,scientificAccuracy:'not-qualified',
      timingMeaning:'Each backend call re-fetches and re-verifies the same pinned stored payload; timings include payload read, decode, evaluation, projection and result parsing. Browser HTTP cache state is uncontrolled.',
      timingOrder:'CPU then requested GPU route for each user-listed sample; no warm-up or order randomization is performed.',
      fallbackTimingMeaning:'When the requested GPU path falls back, the second timing is another CPU fallback call and is not a GPU timing.',
      solverRun:false}},{allowCafesGpuPairedQualification:true});
}

export function cafesQh9OrbitalGpuJsAvailability() {
  return {available:typeof Worker==='function'&&typeof navigator!=='undefined'&&globalThis.isSecureContext===true&&'gpu' in navigator,
    fallback:'cpu-retained-qh9-evaluator',scope:'availability-only; no adapter or execution proof'};
}
