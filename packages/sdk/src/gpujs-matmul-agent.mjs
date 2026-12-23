import { inspectJson } from '../../contracts/src/json.ts';
import { executeGpuJsMatmulChain, planGpuJsMatmulChain, gpuJsMatmulAvailability } from './gpujs-matmul-browser.mjs';

/** Fixed browser study only. Serialized input cannot select code, URLs or runtime options. */
export async function dispatchGpuJsMatmulAgent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  const fail = code => { throw Object.assign(Error(code), { code }); };
  try {
    if (signal?.aborted) fail('CANCELLED');
    if (typeof text !== 'string' || text.length > 17408 || new TextEncoder().encode(text).length > 17408) fail('RESOURCE_LIMIT');
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: 17408, maxDepth: 8, maxNodes: 256, maxArrayLength: 8, maxProperties: 8 });
    if (!command || Object.keys(command).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
      command.protocolVersion !== 1 || command.method !== 'studies.runGpuJsMatmul' ||
      typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ||
      !Array.isArray(command.arguments) || command.arguments.length !== 1) fail('VALIDATION_FAILED');
    requestId = command.requestId; method = command.method;
    const input = command.arguments[0];
    try { await planGpuJsMatmulChain(input); } catch { fail('VALIDATION_FAILED'); }
    if (signal?.aborted) fail('CANCELLED');
    if (!gpuJsMatmulAvailability().available) fail('DEPENDENCY_UNAVAILABLE');
    const value = await executeGpuJsMatmulChain(input, signal);
    if (signal?.aborted) fail('CANCELLED');
    const response = JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
    if (new TextEncoder().encode(response).length > 65536) fail('RESOURCE_LIMIT');
    return response;
  } catch (error) {
    const code = ['CANCELLED','RESOURCE_LIMIT','DEPENDENCY_UNAVAILABLE','VALIDATION_FAILED'].includes(error?.code)
      ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code, message: 'Browser GPU matrix study unavailable.', diagnostics: [] } });
  }
}
