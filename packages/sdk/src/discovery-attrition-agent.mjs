import { inspectJson } from '../../contracts/src/json.ts';
import { exportDiscoverySummary, reportDiscoveryAttrition } from './discovery-attrition-native.mjs';

export async function dispatchDiscoveryAttritionAgent(text, signal) {
  let requestId='invalid-request', method='invalid-request';
  try {
    if (signal?.aborted) throw Object.assign(Error(), {code:'CANCELLED'});
    if (typeof text !== 'string' || text.length > 16778240 || new TextEncoder().encode(text).length > 16778240)
      throw Object.assign(Error(), {code:'RESOURCE_LIMIT'});
    const request=JSON.parse(text);
    inspectJson(request,{maxBytes:16778240,maxDepth:72,maxNodes:300008,maxArrayLength:10000,maxProperties:512});
    if (!request || Object.keys(request).sort().join(',')!=='arguments,method,protocolVersion,requestId' ||
        request.protocolVersion!==1 || !['campaigns.discovery.attrition','campaigns.discovery.summary'].includes(request.method) ||
        typeof request.requestId!=='string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(request.requestId) ||
        !Array.isArray(request.arguments) || request.arguments.length!==1) throw Error();
    method=request.method;
    const summary=method==='campaigns.discovery.summary';
    requestId=summary?'summary':request.requestId;

    const value=summary ? await exportDiscoverySummary(request.arguments[0],signal)
      : await reportDiscoveryAttrition(request.arguments[0],signal);
    return JSON.stringify({protocolVersion:1,requestId,method,ok:true,value});
  } catch (error) {
    const code=['RESOURCE_LIMIT','CANCELLED','INVALID_COVERAGE'].includes(error?.code)?error.code:'VALIDATION_FAILED';
    return JSON.stringify({protocolVersion:1,requestId,method,ok:false,
      error:{code,message:'Discovery coverage unavailable.',diagnostics:[]}});
  }
}
