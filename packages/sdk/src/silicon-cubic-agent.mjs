import { inspectJson } from '../../contracts/src/json.ts';
import { inspectNativeSiliconCubicReference } from './silicon-cubic-native.mjs';

const safe = new Set(['CANCELLED','VALIDATION_FAILED','SERIALIZATION_INVALID','RESOURCE_LIMIT',
  'COVERAGE_UNAVAILABLE','DATA_CORRUPT','UNSUPPORTED_CAPABILITY','DEPENDENCY_UNAVAILABLE']);
export async function dispatchSiliconCubicAgent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  const reject = code => { throw Object.assign(Error(), { code }); };
  try {
    if (signal?.aborted) reject('CANCELLED');
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 1024) reject('RESOURCE_LIMIT');
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: 1024, maxDepth: 4, maxNodes: 12, maxProperties: 4 });
    if (!command || Object.keys(command).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
        command.protocolVersion !== 1 || command.method !== 'materials.siliconCubic.inspect' ||
        typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ||
        !Array.isArray(command.arguments) || command.arguments.length !== 1) reject('VALIDATION_FAILED');
    requestId = command.requestId; method = command.method;
    const value = await inspectNativeSiliconCubicReference(command.arguments[0], signal);
    if (signal?.aborted) reject('CANCELLED');
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
  } catch (error) {
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code: safe.has(error?.code) ? error.code : 'VALIDATION_FAILED', message: 'Silicon source comparison unavailable.', diagnostics: [] } });
  }
}
