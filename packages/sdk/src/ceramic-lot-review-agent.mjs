import { inspectJson } from '../../contracts/src/json.ts';
import { reviewCeramicLots } from './ceramic-lot-review-native.mjs';

export async function dispatchCeramicLotAgent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  try {
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    if (typeof text !== 'string' || text.length > 525312 || new TextEncoder().encode(text).length > 525312)
      throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    const wire = JSON.parse(text);
    inspectJson(wire, { maxBytes: 525312, maxDepth: 26, maxNodes: 35008, maxArrayLength: 128, maxProperties: 64 });
    if (!wire || Object.keys(wire).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
        wire.protocolVersion !== 1 || wire.method !== 'materials.ceramicLots.review' ||
        typeof wire.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(wire.requestId) ||
        !Array.isArray(wire.arguments) || wire.arguments.length !== 1) throw Error();
    requestId = wire.requestId; method = wire.method;
    const value = reviewCeramicLots(wire.arguments[0], signal);
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
  } catch (err) {
    const code = ['RESOURCE_LIMIT','CANCELLED'].includes(err?.code) ? err.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code, message: 'Ceramic lot review unavailable.', diagnostics: [] } });
  }
}
