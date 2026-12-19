import { chainDFixtures, type ChainDFixture } from './chain-d-controller.ts';
import { chainDDefinition, sealChainDRecord, runChainD, exportChainDProject, reopenChainDProject } from './chain-d.ts';
import { inspectJson } from '../../contracts/src/json.ts';

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw Object.assign(new Error('Chain D service: ' + message), { code: 'VALIDATION_FAILED' });
}
function active(signal?: AbortSignal) {
  if (signal?.aborted) throw Object.assign(new Error('Chain D request cancelled.'), { code: 'CANCELLED' });
}
/** Only host-declared synthetic sites may be selected. */
export async function runDeclaredChainD(request: { fixture: string; siteIds: string[]; cutoffAngstrom: number; modeCount: number }, signal?: AbortSignal) {
  inspectJson(request, { maxBytes: 8192, maxDepth: 4, maxNodes: 80 });
  check(request && Object.keys(request).length === 4 &&
    ['fixture','siteIds','cutoffAngstrom','modeCount'].every(key => Object.hasOwn(request, key)) &&
    typeof request.fixture === 'string' && Object.hasOwn(chainDFixtures, request.fixture) &&
    Array.isArray(request.siteIds) && request.siteIds.length >= 2 && request.siteIds.length <= 64 &&
    new Set(request.siteIds).size === request.siteIds.length &&
    request.siteIds.every(id => typeof id === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(id)) &&
    typeof request.cutoffAngstrom === 'number' && Number.isFinite(request.cutoffAngstrom) &&
    request.cutoffAngstrom > 0 && request.cutoffAngstrom <= 100 &&
    Number.isSafeInteger(request.modeCount) && request.modeCount >= 1 && request.modeCount < request.siteIds.length,
    'invalid declared fixture or selection');
  const fixture = request.fixture as ChainDFixture, ids = [...request.siteIds];
  check(ids.every(id => chainDFixtures[fixture].sites.some(site => site.id === id)), 'unknown source site');
  active(signal);
  const input = await sealChainDRecord(chainDFixtures[fixture]);
  active(signal);
  const result = await runChainD(chainDDefinition(ids, request.cutoffAngstrom, request.modeCount), input, signal);
  active(signal);
  const project = await exportChainDProject(result);
  active(signal);
  return { executionKind: 'native' as const, result, project };
}
/** Integrity inspection only. Imported evidence remains untrusted. */
export async function inspectDeclaredChainDProject(request: { project: string }, signal?: AbortSignal) {
  inspectJson(request, { maxBytes: 131072, maxDepth: 4, maxNodes: 4 });
  check(request && Object.keys(request).length === 1 && typeof request.project === 'string' &&
    request.project.length > 0 && request.project.length <= 131072, 'invalid project selector');
  active(signal);
  const result = await reopenChainDProject(request.project);
  active(signal);
  return result;
}
