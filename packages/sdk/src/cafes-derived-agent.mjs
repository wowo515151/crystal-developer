import { listNativeCafesDerivedFields, inspectNativeCafesDerivedField } from './cafes-derived-native.mjs';
const safe = new Set(['CANCELLED', 'VALIDATION_FAILED', 'COVERAGE_UNAVAILABLE', 'DATA_CORRUPT']);
export async function dispatchCafesDerivedAgent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  try {
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 4096) throw Error();
    const c = JSON.parse(text);
    if (!c || Object.keys(c).sort().join(',') !== 'arguments,method,protocolVersion,requestId' || c.protocolVersion !== 1
      || !['cafes.derived.list', 'cafes.derived.inspect'].includes(c.method) || typeof c.requestId !== 'string'
      || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(c.requestId) || !Array.isArray(c.arguments)
      || c.arguments.length !== (c.method.endsWith('.list') ? 0 : 1)) throw Error();
    requestId = c.requestId; method = c.method;
    const value = method.endsWith('.list') ? listNativeCafesDerivedFields() : await inspectNativeCafesDerivedField(c.arguments[0], signal);
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
  } catch (error) { return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
    error: { code: safe.has(error?.code) ? error.code : 'VALIDATION_FAILED', message: 'CAFES derived field unavailable.' } }); }
}
