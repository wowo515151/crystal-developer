import { runDeclaredKclCrystallizationContext } from './kcl-crystallization-analog.ts';
export async function dispatchKclCrystallizationAnalogAgent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  const reject = code => { throw Object.assign(Error(), { code }); };
  try {
    if (signal?.aborted) reject('CANCELLED');
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 4096) reject('RESOURCE_LIMIT');
    const command = JSON.parse(text);
    if (!command || typeof command !== 'object' || Array.isArray(command) ||
        Object.keys(command).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
        command.protocolVersion !== 1 || command.method !== 'materials.kclCrystallization.context' ||
        typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ||
        !Array.isArray(command.arguments) || command.arguments.length !== 1) reject('VALIDATION_FAILED');
    requestId = command.requestId; method = command.method;
    const value = await runDeclaredKclCrystallizationContext(command.arguments[0], signal);
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
  } catch (error) {
    const code = ['CANCELLED','RESOURCE_LIMIT'].includes(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false, error: { code } });
  }
}
