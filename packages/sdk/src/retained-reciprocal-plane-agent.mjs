import { inspectJson } from '../../contracts/src/json.ts';
import { executeRetainedReciprocalPlane } from './retained-reciprocal-plane-native.mjs';
const codes = new Set(['CANCELLED','TIMED_OUT','VALIDATION_FAILED','RESOURCE_LIMIT','COVERAGE_UNAVAILABLE','DATA_CORRUPT','NOT_FOUND','UNSUPPORTED_CAPABILITY','OPERATOR_FAILED']);
export async function dispatchRetainedReciprocalPlaneAgent(text, signal) {
  let requestId = 'invalid-request';
  try {
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 4096) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: 4096, maxDepth: 6, maxNodes: 24 });
    if (!command || Object.keys(command).sort().join(',') !== 'arguments,method,protocolVersion,requestId'
      || command.protocolVersion !== 1 || command.method !== 'catalogue.reciprocal-plane'
      || typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId)
      || !Array.isArray(command.arguments) || command.arguments.length !== 1) throw Error();
    requestId = command.requestId;
    const value = await executeRetainedReciprocalPlane(command.arguments[0], signal);
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    const response = JSON.stringify({ protocolVersion: 1, requestId, method: command.method, ok: true, value });
    if (new TextEncoder().encode(response).length > 1046528) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    return response;
  } catch (error) {
    const code = signal?.aborted ? 'CANCELLED' : codes.has(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method: 'catalogue.reciprocal-plane', ok: false,
      error: { code, message: 'Retained reciprocal plane unavailable.', diagnostics: [] } });
  }
}
