import { estimateMgoSpecificStiffness } from './mgo-aggregate-specific-stiffness-native.mjs';
import { inspectJson } from '../../contracts/src/json.ts';
export async function dispatchMgoSpecificStiffnessAgent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  const fail = code => { throw Object.assign(Error(), { code }); };
  try {
    if (signal?.aborted) fail('CANCELLED');
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 8192) fail('RESOURCE_LIMIT');
    const c = JSON.parse(text); inspectJson(c, { maxBytes: 8192, maxDepth: 5, maxNodes: 20, maxProperties: 4 });
    if (!c || Object.keys(c).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
      c.protocolVersion !== 1 || c.method !== 'materials.mgo.aggregateSpecificStiffness' ||
      typeof c.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(c.requestId) ||
      !Array.isArray(c.arguments) || c.arguments.length !== 2) fail('VALIDATION_FAILED');
    requestId = c.requestId; method = c.method;
    const value = await estimateMgoSpecificStiffness(c.arguments[0], c.arguments[1], signal);
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
  } catch (error) {
    const code = ['CANCELLED','RESOURCE_LIMIT','VALIDATION_FAILED','UNSUPPORTED_CAPABILITY','NUMERIC_RANGE'].includes(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false, error: { code, message: 'MgO aggregate evaluation unavailable.', diagnostics: [] } });
  }
}
