import { inspectJson } from '../../contracts/src/json.ts';
import { canonical, freeze } from '../../imports/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';
import { rankNativeCandidates } from './ranking-native.mjs';

const issued = new WeakMap();
const limits = { maxBytes: 4194304, maxDepth: 64, maxNodes: 200000, maxArrayLength: 10000, maxProperties: 1024 };
const jsonCopy = value => JSON.parse(JSON.stringify(value));
const hash = value => sha256Text(canonical(value));

// Only this fixed native evaluation can issue a handle. Wire data is never a handle.
export async function issueNativeRankingStudy(request, signal) {
  inspectJson(request, limits);
  const captured = jsonCopy(request);
  const result = jsonCopy(await rankNativeCandidates(captured, signal));
  const evidence = freeze({ request: captured, result, requestSHA256: await hash(captured),
    resultSHA256: await hash(result), executionKind: 'native', compiler: null });
  const handle = Object.freeze({});
  issued.set(handle, evidence);
  return handle;
}

export function readIssuedRankingStudy(handle) {
  const evidence = handle && typeof handle === 'object' ? issued.get(handle) : undefined;
  if (!evidence) throw Object.assign(Error('Original native ranking handle required'), { code: 'VALIDATION_FAILED' });
  return evidence;
}
