import { listNativeCafesCatalogue, inspectNativeCafesCatalogue, listNativeCafesOrbitalLevels } from './cafes-catalogue-native.mjs';
const safe = new Set(['CANCELLED', 'VALIDATION_FAILED', 'COVERAGE_UNAVAILABLE', 'DATA_CORRUPT']);
export async function dispatchCafesCatalogueAgent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  try {
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 4096) throw Error();
    const command = JSON.parse(text);
    if (!command || Object.keys(command).sort().join(',') !== 'arguments,method,protocolVersion,requestId'
      || command.protocolVersion !== 1 || !['cafes.catalogue.list', 'cafes.catalogue.inspect', 'cafes.catalogue.levels'].includes(command.method)
      || typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId)
      || !Array.isArray(command.arguments) || command.arguments.length !== 1) throw Error();
    requestId = command.requestId; method = command.method;
    const value = method.endsWith('.list')
      ? await listNativeCafesCatalogue(command.arguments[0] ?? undefined, signal)
      : method === 'cafes.catalogue.levels'
        ? await listNativeCafesOrbitalLevels(command.arguments[0],signal)
        : await inspectNativeCafesCatalogue(command.arguments[0], signal);
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
  } catch (error) {
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code: safe.has(error?.code) ? error.code : 'VALIDATION_FAILED', message: 'CAFES catalogue selection unavailable.' } });
  }
}
