import { inspectJson } from '../../contracts/src/json.ts';
import { inspectPubChemIdentityCapture } from './pubchem-identity.mjs';

const safeCodes = new Set(['CANCELLED','RESOURCE_LIMIT','SERIALIZATION_INVALID','VALIDATION_FAILED','DEPENDENCY_UNAVAILABLE']);
/** Native inspection envelope. Imported evidence remains untrusted. */
export async function dispatchPubChemIdentityAgent(text, signal) {
  let requestId = 'invalid-request';
  try {
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 530000)
      throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: 530000, maxDepth: 20, maxNodes: 4200, maxArrayLength: 32, maxProperties: 64 });
    if (!command || Object.keys(command).length !== 4 || command.protocolVersion !== 1 ||
      typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ||
      command.method !== 'pubchem.identity.inspect' || !Array.isArray(command.arguments) || command.arguments.length !== 1)
      throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
    requestId = command.requestId;
    const value = await inspectPubChemIdentityCapture(command.arguments[0]);
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    return JSON.stringify({ protocolVersion: 1, requestId, method: 'pubchem.identity.inspect', ok: true, value });
  } catch (error) {
    const code = safeCodes.has(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method: 'pubchem.identity.inspect', ok: false,
      error: { code, message: 'PubChem identity inspection unavailable.' } });
  }
}
