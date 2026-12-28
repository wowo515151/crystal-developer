import { inspectWannier90HrAgent } from './wannier90-hr-review-agent.mjs';

const method = 'studies.inspectWannier90Hr';
export async function dispatchWannier90HrReview(text, signal) {
  let requestId = 'invalid-request';
  try {
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 17 * 1024 * 1024)
      throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    const command = JSON.parse(text);
    if (!command || Object.keys(command).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
        command.protocolVersion !== 1 || command.method !== method || typeof command.requestId !== 'string' ||
        !Array.isArray(command.arguments) || command.arguments.length !== 1) throw Error();
    requestId = command.requestId;
    const value = await inspectWannier90HrAgent(command.arguments[0], signal);
    const response = JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
    if (new TextEncoder().encode(response).length > 17 * 1024 * 1024) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    return response;
  } catch (error) {
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code: signal?.aborted ? 'CANCELLED' : error?.code === 'RESOURCE_LIMIT' ? 'RESOURCE_LIMIT' : 'VALIDATION_FAILED',
        message: 'Supplied Wannier90 real-space matrix review unavailable.', diagnostics: [] } });
  }
}
