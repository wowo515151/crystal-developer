import { inspectJson } from '../../contracts/src/json.ts';
import { compareNist3452Calibration } from './nist-srm3452-calibration-native.mjs';
const safe = new Set(['CANCELLED','VALIDATION_FAILED','SERIALIZATION_INVALID','RESOURCE_LIMIT','DATA_CORRUPT','DEPENDENCY_UNAVAILABLE']);
export async function dispatchNist3452CalibrationAgent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  const fail = code => { throw Object.assign(Error(), { code }); };
  try {
    if (signal?.aborted) fail('CANCELLED');
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 1024) fail('RESOURCE_LIMIT');
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: 1024, maxDepth: 5, maxNodes: 24, maxProperties: 4 });
    if (!command || Object.keys(command).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
        command.protocolVersion !== 1 || command.method !== 'materials.nist3452.calibration' ||
        typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ||
        !Array.isArray(command.arguments) || command.arguments.length !== 1) fail('VALIDATION_FAILED');
    requestId = command.requestId; method = command.method;
    const value = await compareNist3452Calibration(command.arguments[0], signal);
    if (signal?.aborted) fail('CANCELLED');
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
  } catch (error) {
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code: safe.has(error?.code) ? error.code : 'VALIDATION_FAILED', message: 'Calibration comparison unavailable.', diagnostics: [] } });
  }
}
