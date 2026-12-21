import { inspectJson } from '../../contracts/src/json.ts';
import { listNativeOrbitalSources, inspectNativeOrbitalSource } from './orbital-source-native.mjs';

const safe = new Set(['CANCELLED', 'TIMED_OUT', 'VALIDATION_FAILED', 'SERIALIZATION_INVALID', 'RESOURCE_LIMIT',
  'COVERAGE_UNAVAILABLE', 'DATA_CORRUPT', 'UNSUPPORTED_CAPABILITY']);
export async function dispatchOrbitalSourceAgent(text, signal) {
  let requestId = 'invalid-request', method = 'invalid-request';
  try {
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > 8192)
      throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: 8192, maxDepth: 6, maxNodes: 100, maxArrayLength: 32 });
    if (!command || Object.keys(command).sort().join(',') !== 'arguments,method,protocolVersion,requestId'
      || command.protocolVersion !== 1 || !['orbitals.source.list', 'orbitals.source.inspect'].includes(command.method)
      || typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId)
      || !Array.isArray(command.arguments) || command.arguments.length !== (command.method.endsWith('.list') ? 0 : 1))
      throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
    requestId = command.requestId; method = command.method;
    const value = method.endsWith('.list') ? await listNativeOrbitalSources(signal)
      : await inspectNativeOrbitalSource(command.arguments[0], signal);
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: true, value });
  } catch (error) {
    return JSON.stringify({ protocolVersion: 1, requestId, method, ok: false,
      error: { code: safe.has(error?.code) ? error.code : 'VALIDATION_FAILED',
        message: 'Orbital source unavailable.', diagnostics: [] } });
  }
}
