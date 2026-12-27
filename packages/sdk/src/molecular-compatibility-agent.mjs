import { inspectJson } from '../../contracts/src/json.ts';
import { planMolecularCompatibility } from './molecular-compatibility.mjs';

export async function dispatchMolecularCompatibilityAgent(text, signal) {
  let requestId = 'invalid-request';
  try {
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    if (typeof text !== 'string' || Buffer.byteLength(text) > 530000) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: 530000, maxDepth: 20, maxNodes: 12000, maxArrayLength: 32, maxProperties: 64 });
    if (!command || Object.keys(command).length !== 4 || command.protocolVersion !== 1 ||
        typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ||
        command.method !== 'molecular.compatibility.inspect' || !Array.isArray(command.arguments) || command.arguments.length !== 1)
      throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
    requestId = command.requestId;
    const argument = command.arguments[0];
    if (!argument || typeof argument !== 'object' || Array.isArray(argument) || Object.hasOwn(argument, 'signal'))
      throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
    const value = await planMolecularCompatibility(argument.receiptText, { direction: argument.direction,
      requests: argument.requests, signal });
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    return JSON.stringify({ protocolVersion: 1, requestId, method: command.method, ok: true, value });
  } catch (error) {
    const code = ['CANCELLED', 'RESOURCE_LIMIT', 'RECEIPT_DIGEST', 'RECEIPT_JSON', 'RECEIPT_IDENTITY',
      'RECEIPT_RECORD', 'DIRECTION', 'REQUESTS', 'REQUEST_ID', 'SELECTOR', 'METHOD'].includes(error?.code)
      ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method: 'molecular.compatibility.inspect', ok: false,
      error: { code, message: 'Molecular compatibility inspection unavailable.' } });
  }
}
