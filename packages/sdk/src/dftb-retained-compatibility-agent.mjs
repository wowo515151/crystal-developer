import { inspectRetainedDFTBCompatibility } from './dftb-retained-compatibility.mjs';

const method = 'catalogue.dftb-retained-compatibility';
const token = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@+-]{0,99}$/.test(value);
export async function dispatchRetainedDFTBCompatibilityAgent(text, signal) {
  let requestId = 'invalid-request';
  try {
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 1048576) throw Error();
    const command = JSON.parse(text);
    if (!command || Object.keys(command).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
        command.protocolVersion !== 1 || command.method !== method || !token(command.requestId) ||
        !Array.isArray(command.arguments) || command.arguments.length !== 1) throw Error();
    requestId = command.requestId;
    const value = await inspectRetainedDFTBCompatibility(command.arguments[0], signal);
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
  } catch (error) {
    const code = signal?.aborted ? 'CANCELLED' : ['RESOURCE_LIMIT','SOURCE_BINDING_INVALID','DUPLICATE_RECORD','SURFACE_DISAGREEMENT']
      .includes(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code, message: 'Retained DFTB compatibility unavailable.', diagnostics: [] } });
  }
}
