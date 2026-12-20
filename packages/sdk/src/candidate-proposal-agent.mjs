import { inspectJson } from '../../contracts/src/json.ts';
import { runDeclaredCandidateProposal, runDeclaredCandidateScreen, runDeclaredCandidateTerminal } from '../../chains/src/candidate-proposal-service.ts';

const safeCodes = new Set(['CANCELLED','VALIDATION_FAILED','RESOURCE_LIMIT','PROTOTYPE_NOT_ADMITTED','REFERENCE_NOT_ADMITTED',
  'INTEGRITY_MISMATCH','UNSUPPORTED','DEPENDENCY_UNAVAILABLE','SERIALIZATION_INVALID']);
/**
 * Isolated native agent protocol. This follows the host dispatch envelope and
 * invokes only the fixed candidate service. It publishes no guest capability.
 */
export async function dispatchCandidateAgent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  try {
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 4096)
      throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: 4096, maxDepth: 8, maxNodes: 64 });
    if (!command || Object.keys(command).length !== 4 || command.protocolVersion !== 1 ||
      typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ||
      !['candidates.generate','candidates.screen','candidates.terminal'].includes(command.method) || !Array.isArray(command.arguments) || command.arguments.length !== 1)
      throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
    requestId = command.requestId; method = command.method;
    const value = await (method === 'candidates.terminal' ? runDeclaredCandidateTerminal : method === 'candidates.screen' ? runDeclaredCandidateScreen : runDeclaredCandidateProposal)(command.arguments[0], signal);
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    const response = JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
    if (new TextEncoder().encode(response).length > 1046528)
      throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    return response;
  } catch (error) {
    const code = safeCodes.has(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code, message: 'Candidate operation unavailable.', diagnostics: [] } });
  }
}
