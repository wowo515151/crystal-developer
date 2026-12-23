// Explicit Node-only fixed command surface. Captures remain inert until a run command.
import { inspectJson } from '../../contracts/src/json.ts';
import { preparePubChemMMFF94Selection } from './pubchem-solver-selection.mjs';
import { runPubChemMMFF94Selection } from './pubchem-mmff94-native.mjs';

const methods = new Set(['pubchem.mmff94.select','pubchem.mmff94.run']);
const codes = new Set(['CANCELLED','RESOURCE_LIMIT','VALIDATION_FAILED','INPUT_INELIGIBLE',
  'DEPENDENCY_UNAVAILABLE','OPERATOR_FAILED','CLEANUP_UNCONFIRMED']);
const fault = code => Object.assign(Error(code), { code });

export async function dispatchPubChemMMFF94Agent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  try {
    if (signal?.aborted) throw fault('CANCELLED');
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 530000) throw fault('RESOURCE_LIMIT');
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: 530000, maxDepth: 20, maxNodes: 4200, maxArrayLength: 32, maxProperties: 64 });
    if (!command || Object.keys(command).length !== 4 || command.protocolVersion !== 1 ||
      typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ||
      !methods.has(command.method) || !Array.isArray(command.arguments) || command.arguments.length !== 1)
      throw fault('VALIDATION_FAILED');
    requestId = command.requestId; method = command.method;
    const arg = command.arguments[0];
    if (!arg || typeof arg !== 'object' || Array.isArray(arg) || Object.keys(arg).length !== 2 ||
      !Object.hasOwn(arg, 'capture') || typeof arg.cid !== 'string' || !/^[1-9]\d{0,9}$/.test(arg.cid))
      throw fault('VALIDATION_FAILED');
    const value = method === 'pubchem.mmff94.select'
      ? await preparePubChemMMFF94Selection(arg.capture, arg.cid)
      : await runPubChemMMFF94Selection(arg.capture, arg.cid, { signal });
    if (signal?.aborted) throw fault('CANCELLED');
    const response = JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
    if (new TextEncoder().encode(response).length > 530000) throw fault('RESOURCE_LIMIT');
    return response;
  } catch (error) {
    const code = codes.has(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code, message: 'PubChem MMFF94 command unavailable.', diagnostics: [] } });
  }
}
