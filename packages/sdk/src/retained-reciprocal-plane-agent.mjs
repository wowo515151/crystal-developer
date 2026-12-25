import { inspectJson } from '../../contracts/src/json.ts';
import { executeRetainedReciprocalPlane, recheckRetainedPlaneHistory } from './retained-reciprocal-plane-native.mjs';
const codes = new Set(['CANCELLED','TIMED_OUT','VALIDATION_FAILED','RESOURCE_LIMIT','COVERAGE_UNAVAILABLE','DATA_CORRUPT','NOT_FOUND','UNSUPPORTED_CAPABILITY','OPERATOR_FAILED']);
export async function dispatchRetainedReciprocalPlaneAgent(text, signal) {
  let requestId = 'invalid-request';
  let method = 'catalogue.reciprocal-plane';
  try {
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 4096) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    const command = JSON.parse(text);
    if (['catalogue.reciprocal-plane','catalogue.retained-plane-history-recheck'].includes(command?.method)) method = command.method;
    inspectJson(command, { maxBytes: 4096, maxDepth: 6,
      maxNodes: command?.method === 'catalogue.retained-plane-history-recheck' ? 32 : 24 });
    if (!command || Object.keys(command).sort().join(',') !== 'arguments,method,protocolVersion,requestId'
      || command.protocolVersion !== 1 || !['catalogue.reciprocal-plane','catalogue.retained-plane-history-recheck'].includes(command.method)
      || typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId)
      || !Array.isArray(command.arguments) || command.arguments.length !== 1) throw Error();
    requestId = command.requestId;
    method = command.method;
    const value = method === 'catalogue.reciprocal-plane'
      ? await executeRetainedReciprocalPlane(command.arguments[0], signal)
      : await recheckRetainedPlaneHistory(command.arguments[0], signal);
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    const response = JSON.stringify({ protocolVersion: 1, requestId, method: command.method, ok: true, value });
    if (new TextEncoder().encode(response).length > 1046528) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    return response;
  } catch (error) {
    const code = signal?.aborted ? 'CANCELLED' : codes.has(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code, message: 'Retained reciprocal plane unavailable.', diagnostics: [] } });
  }
}
