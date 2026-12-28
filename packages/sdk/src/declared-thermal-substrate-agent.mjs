import { reassessDeclaredThermalSubstrateConditions, screenDeclaredThermalSubstrate } from './declared-thermal-substrate-native.mjs';
import { inspectJson } from '../../contracts/src/json.ts';
export async function dispatchDeclaredThermalSubstrateAgent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  const fail = code => { throw Object.assign(Error(),{code}); };
  try {
    if (signal?.aborted) fail('CANCELLED');
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 132096) fail('RESOURCE_LIMIT');
    const c = JSON.parse(text); inspectJson(c,{maxBytes:132096,maxDepth:28,maxNodes:4200,maxArrayLength:128,maxProperties:64});
    if (!c || Object.keys(c).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
      c.protocolVersion !== 1 || !['materials.thermalSubstrate.screen','materials.thermalSubstrate.reassessConditions'].includes(c.method) ||
      typeof c.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(c.requestId) ||
      !Array.isArray(c.arguments) || c.arguments.length !== (c.method === 'materials.thermalSubstrate.screen' ? 1 : 2)) fail('VALIDATION_FAILED');
    requestId=c.requestId; method=c.method;
    const value=c.method === 'materials.thermalSubstrate.screen'
      ? screenDeclaredThermalSubstrate(c.arguments[0],signal)
      : await reassessDeclaredThermalSubstrateConditions(c.arguments[0],c.arguments[1],signal);
    const response=JSON.stringify({protocolVersion:1,requestId,method,ok:true,value});
    if (new TextEncoder().encode(response).length>132096) fail('RESOURCE_LIMIT');
    return response;
  } catch (error) {
    const code=['CANCELLED','RESOURCE_LIMIT','VALIDATION_FAILED','UNSUPPORTED_CAPABILITY','NUMERIC_RANGE',
      'STALE_SELECTION','NO_CONDITION_CHANGE'].includes(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({protocolVersion:1,requestId,method,ok:false,error:{code,message:'Thermal substrate screen unavailable.',diagnostics:[]}});
  }
}
