import { inspectJson } from '../../contracts/src/json.ts';
import { runDeclaredCandidateProposal, runDeclaredCandidateScreen, runDeclaredCandidateTerminal } from '../../chains/src/candidate-proposal-service.ts';
import { issueAndReviewTerminalSourceFit } from './terminal-source-fit.ts';
import { inspectGeneratedDiscoveryEvidence, inspectGeneratedDiscoveryPackage } from '../../../apps/headless/src/generated-discovery-project.ts';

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
    if (typeof text !== 'string' || text.length > 4200000 || new TextEncoder().encode(text).length > 4200000)
      throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    const command = JSON.parse(text);
    const inspecting = command?.method === 'candidates.terminal.inspect';
    const packageInspection = command?.method === 'candidates.terminal.inspect-package';
    const discoveryInspection = command?.method === 'candidates.discovery.inspect';
    const discoveryPackage = command?.method === 'candidates.discovery.inspect-package';
    inspectJson(command, packageInspection || discoveryPackage ? { maxBytes: 4200000, maxDepth: 8, maxNodes: 64 }
      : discoveryInspection ? { maxBytes: 4200000, maxDepth: 64, maxNodes: 200000, maxArrayLength: 10000, maxProperties: 1024 }
      : inspecting ? { maxBytes: 600000, maxDepth: 64, maxNodes: 100000 }
      : { maxBytes: 4096, maxDepth: 8, maxNodes: 64 });
    if (!command || Object.keys(command).length !== 4 || command.protocolVersion !== 1 ||
      typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ||
      !['candidates.generate','candidates.screen','candidates.terminal','candidates.terminal.inspect','candidates.terminal.inspect-package',
        'candidates.terminal.source-fit',
        'candidates.discovery.inspect','candidates.discovery.inspect-package'].includes(command.method) || !Array.isArray(command.arguments) || command.arguments.length !== 1)
      throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
    requestId = command.requestId; method = command.method;
    const terminalInspect = inspecting || packageInspection
      ? await import('../../../apps/headless/src/candidate-terminal-project.ts') : undefined;
    const value = discoveryPackage ? await inspectGeneratedDiscoveryPackage(command.arguments[0])
      : discoveryInspection ? await inspectGeneratedDiscoveryEvidence(command.arguments[0])
      : packageInspection ? await terminalInspect.inspectCandidateTerminalResearchPackage(command.arguments[0])
      : inspecting ? await terminalInspect.inspectCandidateTerminalEvidence(command.arguments[0])
      : method === 'candidates.terminal.source-fit' ? await issueAndReviewTerminalSourceFit(command.arguments[0], signal)
      : await (method === 'candidates.terminal' ? runDeclaredCandidateTerminal : method === 'candidates.screen' ? runDeclaredCandidateScreen : runDeclaredCandidateProposal)(command.arguments[0], signal);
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
