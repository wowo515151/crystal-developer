import { inspectJson } from '../../contracts/src/json.ts';
import { inspectRetainedElectronMotionClaim } from './electron-motion-claim-native.mjs';

const allowedCodes = new Set(['CANCELLED','VALIDATION_FAILED','RESOURCE_LIMIT','DATA_CORRUPT','NOT_FOUND',
  'COVERAGE_UNAVAILABLE','STALE_SELECTION']);

/** Fixed agent entry; the request contains only one selected claim and optional supplied-band evidence. */
export async function dispatchElectronMotionClaimAgent(text, signal) {
  let requestId = 'invalid-request';
  try {
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 196608)
      throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: 196608, maxDepth: 14, maxNodes: 15000 });
    if (!command || Object.keys(command).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
        command.protocolVersion !== 1 || command.method !== 'catalogue.inspect-electron-motion-claim' ||
        typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ||
        !Array.isArray(command.arguments) || command.arguments.length !== 1) throw Error();
    requestId = command.requestId;
    const value = await inspectRetainedElectronMotionClaim(command.arguments[0], signal);
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    const response = JSON.stringify({ protocolVersion: 1, requestId, method: command.method, ok: true, value });
    if (new TextEncoder().encode(response).length > 1046528) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    return response;
  } catch (error) {
    const code = signal?.aborted ? 'CANCELLED' : allowedCodes.has(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method: 'catalogue.inspect-electron-motion-claim', ok: false,
      error: { code, message: 'Electron motion claim inspection unavailable.', diagnostics: [] } });
  }
}
