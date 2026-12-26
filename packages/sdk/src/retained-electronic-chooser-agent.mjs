import { inspectJson } from '../../contracts/src/json.ts';
import { inspectRetainedElectronicChooser } from './retained-electronic-chooser-native.mjs';

const METHOD = 'catalogue.electronic-chooser';
const codes = new Set(['CANCELLED','VALIDATION_FAILED','RESOURCE_LIMIT','DATA_CORRUPT']);
export async function dispatchRetainedElectronicChooserAgent(text, signal) {
  let requestId = 'invalid-request';
  try {
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 8192) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: 8192, maxDepth: 9, maxNodes: 128 });
    if (!command || Object.keys(command).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
        command.protocolVersion !== 1 || command.method !== METHOD || typeof command.requestId !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) || !Array.isArray(command.arguments) || command.arguments.length !== 1)
      throw Error();
    requestId = command.requestId;
    const value = await inspectRetainedElectronicChooser(command.arguments[0], signal);
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    const response = JSON.stringify({ protocolVersion: 1, requestId, method: METHOD, ok: true, value });
    if (new TextEncoder().encode(response).length > 131072) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    return response;
  } catch (error) {
    const code = signal?.aborted ? 'CANCELLED' : codes.has(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method: METHOD, ok: false,
      error: { code, message: 'Retained electronic chooser unavailable.', diagnostics: [] } });
  }
}
