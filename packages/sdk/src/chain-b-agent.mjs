import { inspectJson } from '../../contracts/src/json.ts';
import { runNativeCapturedChainB, inspectCapturedChainBProject } from '../../../apps/headless/src/native-chain-b-host.mjs';
import { selectCapturedChainBCandidate } from '../../chains/src/chain-b-study.ts';
import { replayNativeCapturedChainB } from '../../../apps/headless/src/native-chain-b-replay.mjs';
const fault = code => Object.assign(Error(code), { code });
/** Serialized native host only. Inspection cannot issue a worker or native handle. */
export async function dispatchCapturedChainBAgent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  try {
    if (signal?.aborted) throw fault('CANCELLED');
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 1046528) throw fault('RESOURCE_LIMIT');
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: 1046528, maxDepth: 12, maxNodes: 512 });
    if (!command || Object.keys(command).length !== 4 || command.protocolVersion !== 1 ||
      typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ||
      !['studies.runCapturedChainB','studies.inspectCapturedChainBProject','studies.replayCapturedChainB','studies.selectCapturedChainBCandidate'].includes(command.method) ||
      !Array.isArray(command.arguments) || command.arguments.length !== 1) throw fault('VALIDATION_FAILED');
    requestId = command.requestId; method = command.method;
    const arg = command.arguments[0];
    let value;
    if (method === 'studies.runCapturedChainB') value = await runNativeCapturedChainB(arg, signal);
    else if (method === 'studies.replayCapturedChainB') value = await replayNativeCapturedChainB(arg, signal);
    else if (method === 'studies.selectCapturedChainBCandidate') {
      if (!arg || typeof arg !== 'object' || Array.isArray(arg) || Object.keys(arg).length !== 2 ||
        typeof arg.project !== 'string' || !Number.isSafeInteger(arg.seed) || arg.seed < 1 || arg.seed > 4)
        throw fault('VALIDATION_FAILED');
      value = await selectCapturedChainBCandidate(arg.project, arg.seed, signal);
    } else {
      if (!arg || Object.keys(arg).length !== 1 || typeof arg.project !== 'string') throw fault('VALIDATION_FAILED');
      value = await inspectCapturedChainBProject(arg.project, signal);
    }
    if (signal?.aborted) throw fault('CANCELLED');
    const response = JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
    if (new TextEncoder().encode(response).length > 1046528) throw fault('RESOURCE_LIMIT');
    return response;
  } catch (error) {
    const code = ['CANCELLED','RESOURCE_LIMIT','VALIDATION_FAILED','DEPENDENCY_UNAVAILABLE','TIMED_OUT'].includes(error?.code)
      ? error.code : 'OPERATOR_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code, message: 'Captured Chain B operation unavailable.', diagnostics: [] } });
  }
}
