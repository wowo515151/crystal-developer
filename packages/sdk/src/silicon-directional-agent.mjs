import { inspectJson } from '../../contracts/src/json.ts';
import { predictNativeSiliconDirection } from './silicon-directional.mjs';
const codes = new Set(['CANCELLED','VALIDATION_FAILED','SERIALIZATION_INVALID','RESOURCE_LIMIT','DATA_CORRUPT',
  'COVERAGE_UNAVAILABLE','UNSUPPORTED_CAPABILITY','DEPENDENCY_UNAVAILABLE']);
export async function dispatchSiliconDirectionalAgent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  const reject = code => { throw Object.assign(Error(), { code }); };
  try {
    if (signal?.aborted) reject('CANCELLED');
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 1024) reject('RESOURCE_LIMIT');
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: 1024, maxDepth: 5, maxNodes: 16, maxProperties: 4, maxArrayLength: 3 });
    if (!command || Object.keys(command).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
      command.protocolVersion !== 1 || command.method !== 'materials.siliconCubic.predictDirection' ||
      typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ||
      !Array.isArray(command.arguments) || command.arguments.length !== 1) reject('VALIDATION_FAILED');
    requestId = command.requestId; method = command.method;
    const value = await predictNativeSiliconDirection(command.arguments[0], signal);
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
  } catch (error) {
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code: codes.has(error?.code) ? error.code : 'VALIDATION_FAILED', message: 'Directional prediction unavailable.' } });
  }
}
