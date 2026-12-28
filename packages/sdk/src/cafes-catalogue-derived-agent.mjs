import { listNativeCafesCatalogueFields, inspectNativeCafesCatalogueField, inspectNativeCafesCatalogueFieldParity,
  findNativeCafesCatalogueFields, reduceNativeCafesCatalogueParityReceipts } from './cafes-catalogue-derived.mjs';
const safe = new Set(['CANCELLED', 'VALIDATION_FAILED', 'COVERAGE_UNAVAILABLE', 'DATA_CORRUPT']);
export async function dispatchCafesCatalogueDerivedAgent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  try {
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 512 * 1024) throw Error();
    const c = JSON.parse(text);
    if (!c || Object.keys(c).sort().join(',') !== 'arguments,method,protocolVersion,requestId' || c.protocolVersion !== 1
      || !['cafes.catalogue.derived.list', 'cafes.catalogue.derived.inspect', 'cafes.catalogue.derived.parity.inspect',
        'cafes.catalogue.derived.parity.reduce',
        'cafes.catalogue.derived.find'].includes(c.method) || typeof c.requestId !== 'string'
      || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(c.requestId) || !Array.isArray(c.arguments)
      || c.arguments.length !== (c.method.endsWith('.list') ? 0 : 1)) throw Error();
    requestId = c.requestId; method = c.method;
    const value = method.endsWith('.list') ? await listNativeCafesCatalogueFields(signal)
      : method.endsWith('.find') ? await findNativeCafesCatalogueFields(c.arguments[0], signal)
      : method === 'cafes.catalogue.derived.parity.reduce' ? await reduceNativeCafesCatalogueParityReceipts(c.arguments[0], signal)
      : method === 'cafes.catalogue.derived.parity.inspect' ? await inspectNativeCafesCatalogueFieldParity(c.arguments[0], signal)
      : await inspectNativeCafesCatalogueField(c.arguments[0], signal);
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
  } catch (error) { return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
    error: { code: safe.has(error?.code) ? error.code : 'VALIDATION_FAILED', message: 'CAFES catalogue field unavailable.' } }); }
}
