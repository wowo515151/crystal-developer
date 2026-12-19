import { chainEFixtures, type ChainEFixtureId } from './chain-e-controller.ts';
import { chainEDefinition, sealChainERecord, runChainE, exportChainEProject, reopenChainEProject } from './chain-e.ts';
import { inspectJson } from '../../contracts/src/json.ts';

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw Object.assign(new Error('Chain E service: ' + message), { code: 'VALIDATION_FAILED' });
}
function active(signal?: AbortSignal) {
  if (signal?.aborted) throw Object.assign(new Error('Chain E request cancelled.'), { code: 'CANCELLED' });
}
/** Fixed host-owned fixtures only. The request cannot supply code, source records or authority. */
export async function runDeclaredChainE(request: { fixture: string; millerIndices: number[] }, signal?: AbortSignal) {
  inspectJson(request, { maxBytes: 1024, maxDepth: 4, maxNodes: 16 });
  check(request && Object.keys(request).length === 2 && Object.hasOwn(request, 'fixture') &&
    Object.hasOwn(request, 'millerIndices') && typeof request.fixture === 'string' && Object.hasOwn(chainEFixtures, request.fixture) &&
    Array.isArray(request.millerIndices) && request.millerIndices.length === 3 &&
    request.millerIndices.every(n => Number.isSafeInteger(n) && Math.abs(n) <= 20), 'invalid declared fixture or indices');
  const fixture = request.fixture as ChainEFixtureId, indices = [...request.millerIndices];
  active(signal);
  const input = await sealChainERecord(chainEFixtures[fixture] as any);
  active(signal);
  const result = await runChainE(chainEDefinition(indices), input, signal);
  active(signal);
  const project = await exportChainEProject(result);
  active(signal);
  return { executionKind: 'native' as const, result, project };
}
/** Inert integrity inspection. Imported evidence never becomes a native result. */
export async function inspectDeclaredChainEProject(request: { project: string }, signal?: AbortSignal) {
  inspectJson(request, { maxBytes: 131072, maxDepth: 4, maxNodes: 4 });
  check(request && Object.keys(request).length === 1 && typeof request.project === 'string' &&
    request.project.length > 0 && request.project.length <= 131072, 'invalid project selector');
  active(signal);
  const result = await reopenChainEProject(request.project);
  active(signal);
  return result;
}
