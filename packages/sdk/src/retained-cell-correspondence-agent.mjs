import { inspectJson } from '../../contracts/src/json.ts';
import { compareRetainedCell, inspectDeclaredOrbitalBasis, inspectSuppliedBandRows } from './retained-cell-correspondence-native.mjs';

const codes = new Set(['CANCELLED','VALIDATION_FAILED','RESOURCE_LIMIT','COVERAGE_UNAVAILABLE','DATA_CORRUPT','NOT_FOUND','UNSUPPORTED_CAPABILITY','STALE_SELECTION']);
export async function dispatchRetainedCellCorrespondenceAgent(text, signal) {
  return dispatch(text, signal, 'catalogue.compare-cell', compareRetainedCell, 16384, 1800);
}
export async function dispatchDeclaredOrbitalBasisAgent(text, signal) {
  return dispatch(text, signal, 'catalogue.inspect-orbital-basis', inspectDeclaredOrbitalBasis, 32768, 3500);
}
export async function dispatchSuppliedBandRowsAgent(text, signal) {
  return dispatch(text, signal, 'catalogue.inspect-supplied-bands', inspectSuppliedBandRows, 98304, 9000);
}
async function dispatch(text, signal, method, inspect, limit, nodes) {
  let requestId = 'invalid-request';
  try {
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > limit) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: limit, maxDepth: 12, maxNodes: nodes });
    if (!command || Object.keys(command).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
        command.protocolVersion !== 1 || command.method !== method ||
        typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ||
        !Array.isArray(command.arguments) || command.arguments.length !== 1) throw Error();
    requestId = command.requestId;
    const value = await inspect(command.arguments[0], signal);
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    const response = JSON.stringify({ protocolVersion: 1, requestId, method: command.method, ok: true, value });
    if (new TextEncoder().encode(response).length > 1046528) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    return response;
  } catch (error) {
    const code = signal?.aborted ? 'CANCELLED' : codes.has(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code, message: 'Retained cell comparison unavailable.', diagnostics: [] } });
  }
}
