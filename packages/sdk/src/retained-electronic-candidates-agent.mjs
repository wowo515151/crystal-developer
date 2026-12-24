import { inspectJson } from '../../contracts/src/json.ts';
import { inspectRetainedElectronicCandidates } from './retained-electronic-candidates-native.mjs';

const codes = new Set(['CANCELLED','VALIDATION_FAILED','RESOURCE_LIMIT','COVERAGE_UNAVAILABLE','DATA_CORRUPT','NOT_FOUND','UNSUPPORTED_CAPABILITY']);
export async function dispatchRetainedElectronicCandidatesAgent(text, signal) {
  let requestId = 'invalid-request';
  try {
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 4096) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: 4096, maxDepth: 8, maxNodes: 40 });
    if (!command || Object.keys(command).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
        command.protocolVersion !== 1 || command.method !== 'catalogue.electronic-candidates' ||
        typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ||
        !Array.isArray(command.arguments) || command.arguments.length !== 1) throw Error();
    requestId = command.requestId;
    const value = await inspectRetainedElectronicCandidates(command.arguments[0], signal);
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    const response = JSON.stringify({ protocolVersion: 1, requestId, method: command.method, ok: true, value });
    if (new TextEncoder().encode(response).length > 1046528) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    return response;
  } catch (error) {
    const code = signal?.aborted ? 'CANCELLED' : codes.has(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method: 'catalogue.electronic-candidates', ok: false,
      error: { code, message: 'Retained electronic candidate lookup unavailable.', diagnostics: [] } });
  }
}
