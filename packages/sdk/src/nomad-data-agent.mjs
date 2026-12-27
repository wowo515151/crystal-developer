import { inspectJson } from '../../contracts/src/json.ts';
import { searchNomadPeriodicData, inspectNomadPeriodicData, NomadPeriodicCellError } from '../../data/src/nomad-periodic-data.ts';

const fault = code => Object.assign(new Error(code), { code });

/** Serialized opt-in data commands. The caller explicitly supplies the provider selection. */
export async function dispatchNomadDataAgent(text, { signal, fetchImpl } = {}) {
  let requestId = 'invalid-request', method = 'invalid-request';
  try {
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 2048) throw fault('RESOURCE_LIMIT');
    const request = JSON.parse(text);
    inspectJson(request, { maxBytes: 2048, maxDepth: 5, maxNodes: 40, maxArrayLength: 16, maxProperties: 8 });
    if (!request || Array.isArray(request) || Object.keys(request).length !== 4 || request.protocolVersion !== 1
      || typeof request.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/u.test(request.requestId)
      || !['nomad.data.search', 'nomad.data.inspect'].includes(request.method)
      || !Array.isArray(request.arguments) || request.arguments.length !== 1) throw fault('VALIDATION_FAILED');
    requestId = request.requestId; method = request.method;
    if (signal?.aborted) throw fault('CANCELLED');
    const arg = request.arguments[0];
    if (!arg || typeof arg !== 'object' || Array.isArray(arg)) throw fault('VALIDATION_FAILED');
    const value = method === 'nomad.data.search' ? await searchNomadPeriodicData(arg, { signal, fetchImpl })
      : await inspectNomadPeriodicData(arg, { signal, fetchImpl });
    if (signal?.aborted) throw fault('CANCELLED');
    const response = { protocolVersion: 1, requestId, method, ok: true, value };
    inspectJson(response, { maxBytes: 3 * 1024 * 1024, maxDepth: 32, maxNodes: 100000, maxArrayLength: 25000, maxProperties: 128 });
    return JSON.stringify(response);
  } catch (error) {
    const code = signal?.aborted || error?.kind === 'aborted' || error?.code === 'CANCELLED' ? 'CANCELLED'
      : error?.code === 'RESOURCE_LIMIT' || error?.kind === 'response-too-large' ? 'RESOURCE_LIMIT'
      : error?.code === 'DEPENDENCY_UNAVAILABLE' ? 'DEPENDENCY_UNAVAILABLE'
      : error?.kind && error.kind !== 'invalid-response' ? 'PROVIDER_UNAVAILABLE' : 'VALIDATION_FAILED';
    const reason = code === 'VALIDATION_FAILED' && error instanceof NomadPeriodicCellError &&
      ['LATTICE_OMITTED','LATTICE_NULL','LATTICE_MALFORMED','LATTICE_UNUSABLE'].includes(error.reason) ? error.reason : undefined;
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false, error: { code, reason, message: 'NOMAD data command unavailable.' } });
  }
}
