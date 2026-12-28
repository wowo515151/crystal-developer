import { inspectJson } from '../../contracts/src/json.ts';
import { parseJSON } from '../../imports/src/json.ts';
import { inspectBoundStudySettlement } from '../../chains/src/study-settlement.ts';
import { checkMultiChainNodeRetention, planMultiChainInvalidation } from '../../chains/src/chain-executor.ts';
import { inspectStudyAttemptHistoryRecords } from '../../chains/src/study-attempt-history.mjs';

const PLAN_METHOD = 'studies.planMultiChainInvalidation';
const CHECK_METHOD = 'studies.checkMultiChainNodeRetention';
const INSPECT_METHOD = 'studies.inspectBoundStudySettlement';
const INSPECT_HISTORY_METHOD = 'studies.inspectStudyAttemptHistory';
const fail = code => { throw Object.assign(Error('Typed chain invalidation unavailable.'), { code }); };
const errorCodes = new Set(['CANCELLED', 'RESOURCE_LIMIT', 'VALIDATION_FAILED', 'STALE_DEPENDENCY', 'STALE_DEFINITION',
  'STALE_STUDY', 'STALE_SETTLEMENT', 'INTEGRITY_MISMATCH']);

/** Serialized dependency planning and historical settlement inspection. No operation dispatch. */
export async function dispatchChainInvalidationAgent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  try {
    if (signal?.aborted) fail('CANCELLED');
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 262144) fail('RESOURCE_LIMIT');
    const command = parseJSON(text);
    inspectJson(command, { maxBytes: 262144, maxDepth: 16, maxNodes: 12000,
      maxArrayLength: 1024, maxProperties: 64 });
    if (!command || Object.keys(command).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
        command.protocolVersion !== 1 || ![PLAN_METHOD, CHECK_METHOD, INSPECT_METHOD, INSPECT_HISTORY_METHOD].includes(command.method) || typeof command.requestId !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ||
        !Array.isArray(command.arguments) || command.arguments.length !== 1) fail('VALIDATION_FAILED');
    requestId = command.requestId; method = command.method;
    const argument = command.arguments[0];
    if (!argument || typeof argument !== 'object' || Array.isArray(argument)) fail('VALIDATION_FAILED');
    let value;
    if (command.method === INSPECT_HISTORY_METHOD) {
      if (Object.keys(argument).sort().join(',') !== 'records') fail('VALIDATION_FAILED');
      value = await inspectStudyAttemptHistoryRecords(argument.records, signal);
    } else if (command.method === INSPECT_METHOD) {
      value = await inspectBoundStudySettlement(argument);
    } else if (command.method === PLAN_METHOD) {
      if (Object.keys(argument).sort().join(',') !== 'changes,definition') fail('VALIDATION_FAILED');
      value = await planMultiChainInvalidation(argument.definition, argument.changes);
    } else {
      if (Object.keys(argument).sort().join(',') !== 'changes,definition,nodeId,previousDefinitionSHA256') fail('VALIDATION_FAILED');
      const plan = await planMultiChainInvalidation(argument.definition, argument.changes);
      value = checkMultiChainNodeRetention(plan, argument.nodeId, argument.previousDefinitionSHA256);
    }
    if (signal?.aborted) fail('CANCELLED');
    const response = JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
    if (new TextEncoder().encode(response).length > 131072) fail('RESOURCE_LIMIT');
    return response;
  } catch (error) {
    const code = signal?.aborted ? 'CANCELLED' : errorCodes.has(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code, message: 'Typed chain invalidation unavailable.', diagnostics: [] } });
  }
}
