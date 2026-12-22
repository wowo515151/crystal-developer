import { inspectJson } from '../../contracts/src/json.ts';
import { screenSiliconAM0Finite } from './silicon-am0-finite-screen.mjs';
/** Fixed read-only method. Source bytes are independently pinned by the native service. */
export async function dispatchSiliconAM0FiniteAgent(text, alphaBytes, solarText, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  try {
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 1024) throw Error();
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: 1024, maxDepth: 5, maxNodes: 16, maxProperties: 4 });
    if (!command || Object.keys(command).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
        command.protocolVersion !== 1 || command.method !== 'solar.silicon.am0-finite-screen' ||
        typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ||
        !Array.isArray(command.arguments) || command.arguments.length !== 1) throw Error();
    requestId = command.requestId; method = command.method;
    const value = await screenSiliconAM0Finite(alphaBytes, solarText, command.arguments[0], signal);
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
  } catch (error) {
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code: error?.code === 'CANCELLED' ? 'CANCELLED' : 'VALIDATION_FAILED', message: 'Screen unavailable.' } });
  }
}
