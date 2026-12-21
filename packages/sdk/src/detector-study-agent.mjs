import { inspectJson } from '../../contracts/src/json.ts';
import { declaredDetectorStudyProfile, evaluateDeclaredDetectorStudy } from './detector-study-native.mjs';

const safe = new Set(['CANCELLED', 'VALIDATION_FAILED', 'RESOURCE_LIMIT', 'UNSUPPORTED_CAPABILITY',
  'NUMERIC_RANGE', 'SERIALIZATION_INVALID', 'DEPENDENCY_UNAVAILABLE']);

/** Closed protocol-v1 dispatch. JSON carries declarations only. */
export async function dispatchDeclaredDetectorAgent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  try {
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    if (typeof text !== 'string' || text.length > 35000 || new TextEncoder().encode(text).length > 35000)
      throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: 35000, maxDepth: 14, maxNodes: 2112, maxArrayLength: 32, maxProperties: 32 });
    if (!command || Object.keys(command).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
        command.protocolVersion !== 1 || typeof command.requestId !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ||
        !declaredDetectorStudyProfile.methods.includes(command.method) || !Array.isArray(command.arguments) ||
        command.arguments.length !== (command.method === 'detectors.describe' ? 0 : 1))
      throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
    requestId = command.requestId; method = command.method;
    const value = method === 'detectors.describe' ? declaredDetectorStudyProfile
      : await evaluateDeclaredDetectorStudy(command.arguments[0], signal);
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    const response = JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
    if (new TextEncoder().encode(response).length > 1046528) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    return response;
  } catch (error) {
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code: safe.has(error?.code) ? error.code : 'VALIDATION_FAILED', message: 'Detector study unavailable.', diagnostics: [] } });
  }
}
