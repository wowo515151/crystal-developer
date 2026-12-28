import { inspectJson } from '../../contracts/src/json.ts';
import { parseJSON } from '../../imports/src/json.ts';
import { inspectResearchCampaignCustodyIndex, inspectResearchCampaignCustodyPart,
  inspectResearchCampaignCustodyReceipt } from './research-campaign-custody.mjs';

const INSPECT_PART = 'research.campaign.custody.inspect-part';
const INSPECT_INDEX = 'research.campaign.custody.inspect-index';
const INSPECT_RECEIPT = 'research.campaign.custody.inspect-receipt';
const METHODS = new Set([INSPECT_PART, INSPECT_INDEX, INSPECT_RECEIPT]);
const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
const errorCodes = new Set(['CANCELLED', 'RESOURCE_LIMIT', 'VALIDATION_FAILED', 'INTEGRITY_MISMATCH', 'REVISION_CONFLICT', 'REFERENCE_UNRESOLVED']);
function fail(code) { throw Object.assign(Error('Research campaign custody unavailable.'), { code }); }
function exact(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype ||
      Reflect.ownKeys(value).length !== keys.length || Reflect.ownKeys(value).some(key => typeof key !== 'string' || !keys.includes(key)) ||
      keys.some(key => { const d = Object.getOwnPropertyDescriptor(value, key); return !d || !d.enumerable || !Object.hasOwn(d, 'value'); })) fail('VALIDATION_FAILED');
}

/** Stateless serialized reader; callers can submit a single indexed part at a time. */
export async function dispatchResearchCampaignCustodyAgent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  try {
    if (signal?.aborted) fail('CANCELLED');
    if (typeof text !== 'string' || new TextEncoder().encode(text).byteLength > MAX_REQUEST_BYTES) fail('RESOURCE_LIMIT');
    const command = parseJSON(text);
    inspectJson(command, { maxBytes: MAX_REQUEST_BYTES, maxDepth: 32, maxNodes: 250000, maxArrayLength: 10000, maxProperties: 128 });
    exact(command, ['protocolVersion', 'requestId', 'method', 'arguments']);
    if (command.protocolVersion !== 1 || typeof command.requestId !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/u.test(command.requestId) ||
        !METHODS.has(command.method) || !Array.isArray(command.arguments) || command.arguments.length !== 1) fail('VALIDATION_FAILED');
    requestId = command.requestId; method = command.method;
    const argument = command.arguments[0];
    let value;
    if (method === INSPECT_PART) {
      exact(argument, ['index', 'indexSHA256', 'part']);
      value = await inspectResearchCampaignCustodyPart(argument.index, argument.indexSHA256, argument.part, signal);
    } else if (method === INSPECT_INDEX) {
      exact(argument, ['index', 'indexSHA256']);
      value = await inspectResearchCampaignCustodyIndex(argument.index, argument.indexSHA256);
    } else {
      exact(argument, ['index', 'indexSHA256', 'text']);
      value = await inspectResearchCampaignCustodyReceipt(argument.index, argument.indexSHA256, argument.text);
    }
    if (signal?.aborted) fail('CANCELLED');
    const response = JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
    if (new TextEncoder().encode(response).byteLength > 262144) fail('RESOURCE_LIMIT');
    return response;
  } catch (error) {
    const descriptor = error && typeof error === 'object' ? Object.getOwnPropertyDescriptor(error, 'code') : undefined;
    const code = signal?.aborted ? 'CANCELLED' : descriptor && Object.hasOwn(descriptor, 'value') && errorCodes.has(descriptor.value)
      ? descriptor.value : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code, message: 'Research campaign custody unavailable.', diagnostics: [] } });
  }
}
