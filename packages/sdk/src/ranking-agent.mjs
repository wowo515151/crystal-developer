import { inspectJson } from '../../contracts/src/json.ts';
import { rankNativeCandidates } from './ranking-native.mjs';

const safe = new Set(['CANCELLED','VALIDATION_FAILED','RESOURCE_LIMIT','SERIALIZATION_INVALID','UNSUPPORTED_CAPABILITY']);
export async function dispatchRankingAgent(text, signal) {
  let requestId = 'invalid-request';
  const fail = code => { throw Object.assign(Error(), { code }); };
  try {
    if (signal?.aborted) fail('CANCELLED');
    if (typeof text !== 'string' || text.length > 4194304 || new TextEncoder().encode(text).length > 4194304) fail('RESOURCE_LIMIT');
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: 4194304, maxDepth: 64, maxNodes: 200000, maxArrayLength: 4096, maxProperties: 128 });
    if (!command || Object.keys(command).length !== 4 ||
        !['protocolVersion','requestId','method','arguments'].every(k => Object.hasOwn(command, k)) ||
        command.protocolVersion !== 1 || command.method !== 'ranking.evaluate' ||
        typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ||
        !Array.isArray(command.arguments) || command.arguments.length !== 1) fail('VALIDATION_FAILED');
    requestId = command.requestId;
    const value = await rankNativeCandidates(command.arguments[0], signal);
    const response = JSON.stringify({ protocolVersion: 1, requestId, method: 'ranking.evaluate', ok: true, value });
    if (response.length > 4194304 || new TextEncoder().encode(response).length > 4194304) fail('RESOURCE_LIMIT');
    return response;
  } catch (error) {
    return JSON.stringify({ protocolVersion: 1, requestId, method: 'ranking.evaluate', ok: false,
      error: { code: safe.has(error?.code) ? error.code : 'VALIDATION_FAILED' } });
  }
}
