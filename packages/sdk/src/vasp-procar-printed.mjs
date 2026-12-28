import { inspectVaspProcarPrinted, pinVaspProcarSelection } from '../../data/src/vasp-procar-printed.mjs';
import { inspectJson } from '../../contracts/src/json.ts';
import { parseJSON } from '../../imports/src/json.ts';

const method = 'catalogue.vasp-procar-printed';
const agentSourceBytes = 1024 * 1024;
const fail = code => { throw Object.assign(Error('VASP PROCAR inspection unavailable.'), { code }); };

function requestObject(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.getPrototypeOf(input) !== Object.prototype) fail('VALIDATION_FAILED');
  const keys = Reflect.ownKeys(input);
  if (keys.some(key => typeof key !== 'string') || keys.length !== 3 ||
      keys.slice().sort().join(',') !== 'binding,selection,sourceBytes') fail('VALIDATION_FAILED');
  for (const key of keys) if (!('value' in Object.getOwnPropertyDescriptor(input, key))) fail('VALIDATION_FAILED');
  return input;
}

export async function inspectVaspProcar(input, signal) {
  if (signal?.aborted) fail('CANCELLED');
  const request = requestObject(input);
  const result = await inspectVaspProcarPrinted(request.sourceBytes, request.binding, request.selection, signal);
  if (signal?.aborted) fail('CANCELLED');
  return result;
}

export async function pinVaspProcarInput(sourceBytes, binding, selector) {
  return pinVaspProcarSelection(sourceBytes, binding, selector);
}

function decodeBase64(text) {
  if (typeof text !== 'string' || text.length > 1398104 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text)) fail('RESOURCE_LIMIT');
  let binary;
  try { binary = atob(text); } catch { fail('VALIDATION_FAILED'); }
  if (btoa(binary) !== text || binary.length > agentSourceBytes) fail('RESOURCE_LIMIT');
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** Serialized data-only protocol. sourceBase64 preserves the exact UTF-8 file bytes. */
export async function dispatchVaspProcarAgent(text, signal) {
  let requestId = 'invalid-request';
  try {
    if (signal?.aborted) fail('CANCELLED');
    if (typeof text !== 'string' || new TextEncoder().encode(text).byteLength > 1536 * 1024) fail('RESOURCE_LIMIT');
    const command = parseJSON(text);
    inspectJson(command, { maxBytes: 1536 * 1024, maxDepth: 12, maxNodes: 20000, maxArrayLength: 4096, maxProperties: 64 });
    if (!command || Object.keys(command).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
        command.protocolVersion !== 1 || command.method !== method || typeof command.requestId !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) || !Array.isArray(command.arguments) || command.arguments.length !== 1)
      fail('VALIDATION_FAILED');
    requestId = command.requestId;
    const input = command.arguments[0];
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail('VALIDATION_FAILED');
    const fields = Object.keys(input).sort().join(',');
    if (fields !== 'binding,operation,selection,sourceBase64' || !['pin', 'inspect'].includes(input.operation)) fail('VALIDATION_FAILED');
    const bytes = decodeBase64(input.sourceBase64);
    const value = input.operation === 'pin'
      ? { schema: 'vasp-procar-selection@1', binding: input.binding,
        selection: await pinVaspProcarSelection(bytes, input.binding, input.selection) }
      : await inspectVaspProcar({ sourceBytes: bytes, binding: input.binding, selection: input.selection }, signal);
    if (signal?.aborted) fail('CANCELLED');
    const response = JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
    if (new TextEncoder().encode(response).byteLength > 262144) fail('RESOURCE_LIMIT');
    return response;
  } catch (error) {
    const code = signal?.aborted ? 'CANCELLED' : ['CANCELLED', 'RESOURCE_LIMIT', 'STALE_SELECTION', 'UNSUPPORTED_SPIN', 'UNSUPPORTED_SPINOR', 'DEPENDENCY_UNAVAILABLE'].includes(error?.code)
      ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code, message: 'VASP PROCAR inspection withheld.', diagnostics: [] } });
  }
}
