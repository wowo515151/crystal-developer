import { inspectJson } from '../../contracts/src/json.ts';
import { executeCafesQh9GpuOrbital, planCafesQh9GpuOrbital, cafesQh9GpuOrbitalAvailability } from './cafes-qh9-gpu-orbital-browser.mjs';

/** Fixed selection-only route. Input cannot name a worker, runtime, URL, kernel, or code. */
export async function dispatchCafesQh9GpuOrbitalAgent(text, signal) {
  let requestId='invalid-request',method='invalid-request';
  const fail=code=>{throw Object.assign(Error(code),{code});};
  try {
    if(signal?.aborted)fail('CANCELLED');
    if(typeof text!=='string'||new TextEncoder().encode(text).length>8192)fail('RESOURCE_LIMIT');
    const command=JSON.parse(text);
    inspectJson(command,{maxBytes:8192,maxDepth:8,maxNodes:256,maxArrayLength:32,maxProperties:8});
    if(!command||Object.keys(command).sort().join(',')!=='arguments,method,protocolVersion,requestId'||command.protocolVersion!==1||
      command.method!=='cafes.qh9.rhf-mo.project'||typeof command.requestId!=='string'||
      !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId)||!Array.isArray(command.arguments)||command.arguments.length!==1)
      fail('VALIDATION_FAILED');
    requestId=command.requestId;method=command.method;
    try{await planCafesQh9GpuOrbital(command.arguments[0]);}catch{fail('VALIDATION_FAILED');}
    if(signal?.aborted)fail('CANCELLED');
    const result=await executeCafesQh9GpuOrbital(command.arguments[0],signal);
    if(signal?.aborted)fail('CANCELLED');
    const response=JSON.stringify({protocolVersion:1,requestId,method,ok:true,
      availability:cafesQh9GpuOrbitalAvailability(),value:result});
    if(new TextEncoder().encode(response).length>131072)fail('RESOURCE_LIMIT');
    return response;
  } catch(error) {
    const code=['CANCELLED','RESOURCE_LIMIT','VALIDATION_FAILED','COVERAGE_UNAVAILABLE','DATA_CORRUPT','GPUJS_INPUT',
      'GPUJS_LIMIT','GPUJS_DEVICE_IDENTITY_UNAVAILABLE','GPUJS_DEVICE_LOST','GPUJS_RUNTIME','GPUJS_RESULT',
      'GPUJS_REFERENCE','GPUJS_COMPUTE','GPUJS_CLEANUP','OPERATOR_FAILED'].includes(error?.code)?error.code:'VALIDATION_FAILED';
    return JSON.stringify({protocolVersion:1,requestId,method,ok:false,error:{code,message:'CAFES source-orbital projection unavailable.'}});
  }
}
