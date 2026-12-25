import { inspectJson } from '../../contracts/src/json.ts';
import { compareSiliconTransportReproduction, siliconTransportReproductionMethod } from '../../data/src/silicon-transport-reproduction.ts';
import { sha256Text } from '../../chains/src/sha256.ts';

const safe = new Set(['CANCELLED', 'VALIDATION_FAILED', 'RESOURCE_LIMIT', 'SOURCE_CORRUPT',
  'SOURCE_HASH_MISSING', 'SOURCE_HASH_MISMATCH', 'RECORD_MISMATCH', 'CONDITION_MISMATCH', 'VALUES_INVALID',
  'DEPENDENCY_UNAVAILABLE']);

export async function dispatchSiliconTransportAgent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  const reject = code => { throw Object.assign(Error(), { code }); };
  try {
    if (signal?.aborted) reject('CANCELLED');
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 4096) reject('RESOURCE_LIMIT');
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: 4096, maxDepth: 6, maxNodes: 48, maxProperties: 24 });
    if (!command || Object.keys(command).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
        command.protocolVersion !== 1 || command.method !== siliconTransportReproductionMethod ||
        typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ||
        !Array.isArray(command.arguments) || command.arguments.length !== 1) reject('VALIDATION_FAILED');
    requestId = command.requestId;
    method = command.method;
    const value = await compareSiliconTransportReproduction(command.arguments[0], sha256Text, signal);
    if (signal?.aborted) reject('CANCELLED');
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
  } catch (error) {
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code: safe.has(error?.code) ? error.code : 'VALIDATION_FAILED',
        message: 'Silicon transport comparison unavailable.', diagnostics: [] } });
  }
}
