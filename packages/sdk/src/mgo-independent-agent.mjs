import { compareNativeMgoIndependent } from './mgo-independent-native.mjs';
import { inspectJson } from '../../contracts/src/json.ts';
export async function dispatchMgoIndependentAgent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  const reject = code => { throw Object.assign(Error(), { code }); };
  try {
    if (signal?.aborted) reject('CANCELLED');
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 1024) reject('RESOURCE_LIMIT');
    const c = JSON.parse(text);
    inspectJson(c, { maxBytes: 1024, maxDepth: 4, maxNodes: 12, maxProperties: 4 });
    if (!c || Object.keys(c).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
        c.protocolVersion !== 1 || c.method !== 'materials.mgoPericlase.compareIndependent' ||
        typeof c.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(c.requestId) ||
        !Array.isArray(c.arguments) || c.arguments.length !== 0) reject('VALIDATION_FAILED');
    requestId = c.requestId; method = c.method;
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value: await compareNativeMgoIndependent(signal) });
  } catch (error) {
    const code = ['CANCELLED','RESOURCE_LIMIT','COVERAGE_UNAVAILABLE'].includes(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false, error: { code } });
  }
}
