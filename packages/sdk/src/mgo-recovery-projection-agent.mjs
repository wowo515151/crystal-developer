import { getDeclaredMgoRecoveryRoute, projectDeclaredMgoRecovery } from './mgo-recovery-projection-native.mjs';

export async function dispatchMgoRecoveryProjectionAgent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  const reject = code => { throw Object.assign(Error(), { code }); };
  try {
    if (signal?.aborted) reject('CANCELLED');
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 3072) reject('RESOURCE_LIMIT');
    const cmd = JSON.parse(text);
    if (!cmd || typeof cmd !== 'object' || Array.isArray(cmd) ||
        Object.keys(cmd).sort().join(',') !== 'arguments,method,protocolVersion,requestId' ||
        cmd.protocolVersion !== 1 || typeof cmd.requestId !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(cmd.requestId) ||
        !Array.isArray(cmd.arguments)) reject('VALIDATION_FAILED');
    requestId = cmd.requestId; method = cmd.method;
    let value;
    if (method === 'materials.mgoRecovery.route' && cmd.arguments.length === 0)
      value = await getDeclaredMgoRecoveryRoute(signal);
    else if (method === 'materials.mgoRecovery.project' && cmd.arguments.length === 1)
      value = await projectDeclaredMgoRecovery(cmd.arguments[0], signal);
    else reject('VALIDATION_FAILED');
    if (signal?.aborted) reject('CANCELLED');
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
  } catch (error) {
    const code = ['CANCELLED', 'RESOURCE_LIMIT'].includes(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false, error: { code } });
  }
}
