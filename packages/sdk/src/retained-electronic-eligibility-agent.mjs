import { inspectJson } from '../../contracts/src/json.ts';
import { inspectRetainedElectronicEligibility } from './retained-electronic-eligibility-native.mjs';

const codes = new Set(['CANCELLED','VALIDATION_FAILED','RESOURCE_LIMIT','STALE_SELECTION','NOT_FOUND','UNSUPPORTED_CAPABILITY']);
export async function dispatchRetainedElectronicEligibilityAgent(text, signal) {
  let requestId = 'invalid-request';
  try {
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 32768) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: 32768, maxDepth: 12, maxNodes: 2400 });
    if (!command || Object.keys(command).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
        command.protocolVersion !== 1 || command.method !== 'catalogue.electronic-eligibility' ||
        typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ||
        !Array.isArray(command.arguments) || command.arguments.length !== 1) throw Error();
    requestId = command.requestId;
    const value = await inspectRetainedElectronicEligibility(command.arguments[0], signal);
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    const response = JSON.stringify({ protocolVersion: 1, requestId, method: command.method, ok: true, value });
    if (new TextEncoder().encode(response).length > 1046528) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    return response;
  } catch (error) {
    const code = signal?.aborted ? 'CANCELLED' : codes.has(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method: 'catalogue.electronic-eligibility', ok: false,
      error: { code, message: 'Retained electronic eligibility unavailable.', diagnostics: [] } });
  }
}
