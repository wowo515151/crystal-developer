import { inspectJson } from '../../contracts/src/json.ts';
import { searchCodCrystals, selectCodPeriodicGeometry } from '../../data/src/cod-crystal-lookup.mjs';
import { inspectCodNativeCifEvidence } from '../../data/src/cod-native-cif-evidence.mjs';
import { sha256Text } from '../../chains/src/sha256.ts';

const fault = code => Object.assign(new Error(code), { code });

/** Explicit COD data commands. A geometry decision supplies no execution authority. */
export async function dispatchCodDataAgent(text, { signal, fetchImpl } = {}) {
  let requestId = 'invalid-request', method = 'invalid-request';
  try {
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 5 * 1024 * 1024) throw fault('RESOURCE_LIMIT');
    let request;
    try { request = JSON.parse(text); }
    catch { if (new TextEncoder().encode(text).length > 2048) throw fault('RESOURCE_LIMIT'); throw new Error('Invalid request JSON.'); }
    const nativeCifRequest = request?.method === 'cod.data.inspect-native-cif';
    if (!nativeCifRequest && new TextEncoder().encode(text).length > 2048) throw fault('RESOURCE_LIMIT');
    inspectJson(request, { maxBytes: nativeCifRequest ? 5 * 1024 * 1024 : 2048,
      maxDepth: 5, maxNodes: nativeCifRequest ? 100 : 40, maxArrayLength: nativeCifRequest ? 4 : 16, maxProperties: 8 });
    if (!request || Array.isArray(request) || Object.keys(request).length !== 4 || request.protocolVersion !== 1 ||
      typeof request.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/u.test(request.requestId) ||
      typeof request.method !== 'string' || !Array.isArray(request.arguments) || request.arguments.length !== 1) throw fault('VALIDATION_FAILED');
    requestId = request.requestId;
    if (!['cod.data.search', 'cod.data.select', 'cod.data.inspect-native-cif'].includes(request.method)) throw fault('METHOD_NOT_FOUND');
    method = request.method;
    if (signal?.aborted) throw fault('CANCELLED');
    const arg = request.arguments[0];
    if (!arg || typeof arg !== 'object' || Array.isArray(arg)) throw fault('VALIDATION_FAILED');
    let value;
    if (method === 'cod.data.search') {
      if (Object.keys(arg).length !== 1 || typeof arg.formula !== 'string' || arg.formula.length > 120)
        throw fault('VALIDATION_FAILED');
      value = await searchCodCrystals(arg.formula, { signal, fetchImpl });
    } else if (method === 'cod.data.select') {
      if (Object.keys(arg).length !== 2 || typeof arg.id !== 'string' ||
        typeof arg.formula !== 'string' || arg.formula.length > 120) throw fault('VALIDATION_FAILED');
      const selection = await selectCodPeriodicGeometry({ id: arg.id, formula: arg.formula }, { signal, fetchImpl });
      value = { ...selection, sourceFieldsSHA256: await sha256Text(JSON.stringify(selection.record.sourceFields)) };
    } else {
      if (Object.keys(arg).length !== 4 || typeof arg.id !== 'string' || typeof arg.formula !== 'string'
        || arg.formula.length > 120 || typeof arg.fileName !== 'string' || typeof arg.text !== 'string')
        throw fault('VALIDATION_FAILED');
      value = await inspectCodNativeCifEvidence({ id: arg.id, formula: arg.formula,
        fileName: arg.fileName, text: arg.text });
    }
    if (signal?.aborted) throw fault('CANCELLED');
    const response = { protocolVersion: 1, requestId, method, ok: true, value };
    inspectJson(response, { maxBytes: 6 * 1024 * 1024, maxDepth: 32, maxNodes: 200000,
      maxArrayLength: 25000, maxProperties: 128 });
    return JSON.stringify(response);
  } catch (error) {
    const code = signal?.aborted || error?.kind === 'aborted' || error?.code === 'CANCELLED' ? 'CANCELLED' :
      error?.code === 'METHOD_NOT_FOUND' ? 'METHOD_NOT_FOUND' :
      error?.code === 'BUDGET_EXHAUSTED' || error?.kind === 'budget-exhausted' ? 'BUDGET_EXHAUSTED' :
      error?.code === 'RESOURCE_LIMIT' || error?.kind === 'response-too-large' ? 'RESOURCE_LIMIT' :
      error?.code === 'DEPENDENCY_UNAVAILABLE' ? 'DEPENDENCY_UNAVAILABLE' :
      error?.kind === 'authentication' ? 'AUTHENTICATION_REQUIRED' :
      error?.kind === 'access-denied' ? 'ACCESS_DENIED' :
      error?.kind && error.kind !== 'invalid-response' ? 'PROVIDER_UNAVAILABLE' :
      error?.kind === 'invalid-response' ? 'PROVIDER_INVALID_RESPONSE' : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code, message: 'COD data command unavailable.' } });
  }
}

