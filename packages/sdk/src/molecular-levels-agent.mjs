import { object, parseJSON, id } from '../../imports/src/json.ts';
import { inspectMolecularLevels } from './molecular-levels-native.mjs';

const method = 'orbitals.levels.inspect';
const safe = new Set(['CANCELLED','STALE_STUDY','RESOURCE_LIMIT','UNSUPPORTED_CAPABILITY',
  'ELECTRON_COUNT','SPIN_CAPACITY','SPIN_CONFLICT','VALIDATION_FAILED']);

export async function dispatchMolecularLevelsAgent(text, signal) {
  let requestId = 'invalid-request';
  try {
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    const request = object(parseJSON(text), ['protocolVersion','requestId','method','arguments']);
    id(request.requestId);
    if (request.protocolVersion !== 1 || request.method !== method ||
      !Array.isArray(request.arguments) || request.arguments.length !== 1) throw Error();
    requestId = request.requestId;
    const value = await inspectMolecularLevels(request.arguments[0], signal);
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
  } catch (error) {
    const code = signal?.aborted ? 'CANCELLED' : safe.has(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code, message: 'Molecular level inspection rejected.', diagnostics: [] } });
  }
}
