import { inspectJson } from '../../contracts/src/json.ts';
import { inspectCafesFieldRecords, inspectCafesFieldPackage } from './cafes-field-study.mjs';

const safe = new Set(['CANCELLED', 'VALIDATION_FAILED', 'RESOURCE_LIMIT', 'INTEGRITY_MISMATCH']);
const check = value => { if (!value) throw Object.assign(Error(), { code: 'VALIDATION_FAILED' }); };
export async function dispatchCafesFieldStudyAgent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  try {
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    check(typeof text === 'string' && new TextEncoder().encode(text).length <= 4200000);
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: 4200000, maxDepth: 64, maxNodes: 200000, maxArrayLength: 10000, maxProperties: 1024 });
    check(command && Object.keys(command).sort().join(',') === 'arguments,method,protocolVersion,requestId' &&
      command.protocolVersion === 1 && ['cafes.field-study.inspect','cafes.field-study.inspect-package'].includes(command.method) &&
      typeof command.requestId === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) &&
      Array.isArray(command.arguments) && command.arguments.length === 1);
    requestId = command.requestId; method = command.method;
    const value = method.endsWith('.inspect-package') ? await inspectCafesFieldPackage(command.arguments[0], signal)
      : await inspectCafesFieldRecords(command.arguments[0], signal);
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    const response = JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
    if (new TextEncoder().encode(response).length > 1046528) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    return response;
  } catch (error) {
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code: safe.has(error?.code) ? error.code : 'VALIDATION_FAILED', message: 'CAFES study inspection unavailable.' } });
  }
}
