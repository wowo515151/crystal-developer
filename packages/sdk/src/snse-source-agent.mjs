import { compareSnSeSource } from './snse-source-native.mjs';
import { inspectJson } from '../../contracts/src/json.ts';
export async function dispatchSnSeSourceAgent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  const fail = code => { throw Object.assign(Error(), { code }); };
  try {
    if (signal?.aborted) fail('CANCELLED');
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 1024) fail('RESOURCE_LIMIT');
    const c = JSON.parse(text);
    inspectJson(c, { maxBytes: 1024, maxDepth: 4, maxNodes: 12, maxProperties: 4 });
    if (!c || Object.keys(c).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
      c.protocolVersion !== 1 || c.method !== 'materials.snseSource.compare' ||
      typeof c.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(c.requestId) ||
      !Array.isArray(c.arguments) || c.arguments.length !== 2) fail('VALIDATION_FAILED');
    requestId = c.requestId; method = c.method;
    const value = await compareSnSeSource(c.arguments[0], c.arguments[1], signal);
    if (signal?.aborted) fail('CANCELLED');
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
  } catch (error) {
    const code = ['CANCELLED','RESOURCE_LIMIT','VALIDATION_FAILED','DEPENDENCY_UNAVAILABLE'].includes(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code, message: 'Source comparison unavailable.', diagnostics: [] } });
  }
}
