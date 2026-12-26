import { inspectJson } from '../../contracts/src/json.ts';
import { searchPubChemMolecules } from '../../data/src/pubchem-lookup.mjs';
import { acquirePubChemIdentityCapture } from '../../chains/src/pubchem-identity-data.ts';
import { validatePubChemIdentityCids } from '../../chains/src/pubchem-identity.ts';

const fault = code => Object.assign(Error(code), { code });
/** Explicit provider access. Only the caller may supply a cancellation signal or test transport. */
export async function dispatchPubChemDataAgent(text, { signal, fetchImpl } = {}) {
  let requestId = 'invalid-request', method = 'invalid-request';
  try {
    if (signal?.aborted) throw fault('CANCELLED');
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 2048) throw fault('RESOURCE_LIMIT');
    const c = JSON.parse(text);
    inspectJson(c, { maxBytes: 2048, maxDepth: 5, maxNodes: 40, maxArrayLength: 16, maxProperties: 8 });
    if (!c || Object.keys(c).length !== 4 || c.protocolVersion !== 1 ||
      typeof c.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(c.requestId) ||
      typeof c.method !== 'string' ||
      !Array.isArray(c.arguments) || c.arguments.length !== 1) throw fault('VALIDATION_FAILED');
    requestId = c.requestId;
    if (!['pubchem.data.search','pubchem.data.capture'].includes(c.method)) throw fault('METHOD_NOT_FOUND');
    method = c.method;
    const arg = c.arguments[0];
    let value;
    if (method === 'pubchem.data.search') {
      if (!arg || typeof arg !== 'object' || Object.keys(arg).length !== 1 ||
        typeof arg.query !== 'string' || arg.query.length > 120) throw fault('VALIDATION_FAILED');
      value = await searchPubChemMolecules(arg.query, { signal, fetchImpl });
    } else {
      if (!arg || typeof arg !== 'object' || Object.keys(arg).length !== 1) throw fault('VALIDATION_FAILED');
      const cids = validatePubChemIdentityCids(arg.cids);
      value = await acquirePubChemIdentityCapture(cids, { signal, fetchImpl });
    }
    if (signal?.aborted) throw fault('CANCELLED');
    const response = JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
    if (new TextEncoder().encode(response).length > 530000) throw fault('RESOURCE_LIMIT');
    return response;
  } catch (error) {
    const code = signal?.aborted || error?.kind === 'aborted' || error?.code === 'CANCELLED' ? 'CANCELLED' :
      error?.code === 'METHOD_NOT_FOUND' ? 'METHOD_NOT_FOUND' :
      error?.code === 'BUDGET_EXHAUSTED' ? 'BUDGET_EXHAUSTED' :
      error?.code === 'RESOURCE_LIMIT' || error?.kind === 'response-too-large' ? 'RESOURCE_LIMIT' :
      error?.code === 'DEPENDENCY_UNAVAILABLE' ? 'DEPENDENCY_UNAVAILABLE' :
      error?.kind === 'authentication' ? 'AUTHENTICATION_REQUIRED' :
      error?.kind === 'access-denied' ? 'ACCESS_DENIED' :
      error?.kind && error.kind !== 'invalid-response' ? 'PROVIDER_UNAVAILABLE' :
      error?.kind === 'invalid-response' ? 'PROVIDER_INVALID_RESPONSE' : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false, error: { code, message: 'PubChem data command unavailable.' } });
  }
}
