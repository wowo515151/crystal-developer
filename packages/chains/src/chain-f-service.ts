import { inspectJson } from '../../contracts/src/json.ts';
import { catalogueSnapshot, type CatalogueRegistry } from '../../data/src/catalogue.ts';
import published from '../../data/published-packs.json' with { type: 'json' };
import { ChainFService, chainFDefinition, chainFUnknowns, reopenChainFProject, reopenChainFComparison } from './chain-f.ts';
import type { ChainFClient } from './chain-f-controller.ts';
import { snapshotChainFComparison } from './chain-f-comparison.ts';

const studyIds = ['synthetic:reference:pellet-a', 'synthetic:reference:pellet-b'] as const;
type Unknown = typeof chainFUnknowns[number];
function check(value: unknown): asserts value {
  if (!value) throw Object.assign(new Error('Invalid declared Chain F request.'), { code: 'VALIDATION_FAILED' });
}
function active(signal?: AbortSignal) {
  if (signal?.aborted) throw Object.assign(new Error('Chain F request cancelled.'), { code: 'CANCELLED' });
}
async function openDeclaredChainF(catalogues: CatalogueRegistry, signal?: AbortSignal) {
  active(signal);
  const catalogue = await catalogues.open('tutorial-solid-state@1', { signal });
  active(signal);
  const snapshot = catalogueSnapshot(catalogue);
  const pin = published.packs.find(pack => pack.id === 'crystal:synthetic:curated-v1' && pack.content === 'synthetic');
  check(pin && snapshot.manifest.id === pin.id && snapshot.manifest.version === pin.version &&
    snapshot.coverage.manifestSHA256 === pin.manifestSHA256 && snapshot.coverage.content === 'synthetic' &&
    snapshot.coverage.state === 'complete-needed-kinds');
  return new ChainFService(catalogue);
}
/** Describe the fixed host-owned synthetic studies without running a chain. */
export async function declaredChainFChoices(catalogues: CatalogueRegistry, signal?: AbortSignal) {
  const service = await openDeclaredChainF(catalogues, signal);
  const choices = await Promise.all(studyIds.map(async id => ({ source: await service.describe(id), unknowns: [...chainFUnknowns] })));
  active(signal);
  return choices;
}
/** Select only host-owned, verified synthetic studies. The registry is supplied by the host. */
export async function runDeclaredChainF(request: { studyId: string; unknowns: Unknown[] }, catalogues: CatalogueRegistry, signal?: AbortSignal) {
  inspectJson(request, { maxBytes: 1024, maxDepth: 4, maxNodes: 16 });
  check(request && Object.keys(request).length === 2 && Object.hasOwn(request, 'studyId') && Object.hasOwn(request, 'unknowns') &&
    studyIds.some(id => id === request.studyId) && Array.isArray(request.unknowns) &&
    request.unknowns.length <= chainFUnknowns.length && new Set(request.unknowns).size === request.unknowns.length &&
    request.unknowns.every(key => chainFUnknowns.includes(key)));
  const studyId = request.studyId, unknowns = [...request.unknowns];
  const service = await openDeclaredChainF(catalogues, signal);
  const source = await service.describe(studyId);
  active(signal);
  const bound = await service.bind(source, unknowns);
  const result = await service.run(chainFDefinition(), { case: bound }, signal);
  active(signal);
  const project = await service.exportProject(result);
  const reopened = await reopenChainFProject(project);
  active(signal);
  return { trust: 'native-produced' as const, evidence: reopened.evidence, project };
}
/** Validate retained evidence without issuing a case or executing a chain. */
export async function inspectDeclaredChainFProject(request: { project: string }, signal?: AbortSignal) {
  inspectJson(request, { maxBytes: 1048576, maxDepth: 4, maxNodes: 4 });
  check(request && Object.keys(request).length === 1 && typeof request.project === 'string' &&
    request.project.length > 0 && request.project.length <= 1048576);
  const project = request.project;
  active(signal);
  const reopened = await reopenChainFProject(project);
  active(signal);
  return { ...reopened, project };
}
/** Rebind retained data to the exact current closed scientific/data contracts.
 * Preparation never dispatches a scientific calculation. */
export async function prepareDeclaredChainFReplay(project: string, catalogues: CatalogueRegistry, signal?: AbortSignal) {
  inspectJson({ project }, { maxBytes: 1048576, maxDepth: 4, maxNodes: 4 });
  const service = await openDeclaredChainF(catalogues, signal);
  const prepared = await service.prepareReplay(project, signal);
  active(signal);
  return prepared;
}
/** Fixed native replay adapter for the local command host. No imported code or
 * caller-supplied definition is accepted. */
export function createBoundChainFReplayClient(service: ChainFService) {
  return {
    prepareReplay: (project: string, signal?: AbortSignal) => service.prepareReplay(project, signal),
    inspect: async (project: string, signal?: AbortSignal) => {
      active(signal);
      const opened = await reopenChainFProject(project);
      active(signal);
      return { ...opened, project };
    },
    run: async (studyId: string, unknowns: string[], signal?: AbortSignal) => {
      active(signal);
      const source = await service.describe(studyId);
      const ref = await service.bind(source, unknowns as Unknown[]);
      active(signal);
      const result = await service.run(chainFDefinition(), { case: ref }, signal);
      active(signal);
      const project = await service.exportProject(result);
      const opened = await reopenChainFProject(project);
      active(signal);
      return { trust: 'native-produced' as const, evidence: opened.evidence, project };
    }
  };
}
export async function compareDeclaredChainF(raw: unknown, catalogues: CatalogueRegistry, signal?: AbortSignal) {
  const request = snapshotChainFComparison(raw);
  const service = await openDeclaredChainF(catalogues, signal);
  const result = await service.compare(request, signal);
  active(signal);
  const project = await service.exportComparison(result);
  const reopened = await reopenChainFComparison(project);
  active(signal);
  return { trust: 'native-produced' as const, evidence: reopened.evidence, project };
}
export async function inspectDeclaredChainFComparison(request: { project: string }, signal?: AbortSignal) {
  inspectJson(request, { maxBytes: 2097152, maxDepth: 4, maxNodes: 4 });
  check(request && Object.keys(request).length === 1 && typeof request.project === 'string');
  const project = request.project;
  active(signal);
  const reopened = await reopenChainFComparison(project);
  active(signal);
  return { ...reopened, project };
}
/** Adapt the existing native service to the shared view controller. */
export function createDeclaredChainFClient(catalogues: CatalogueRegistry): ChainFClient {
  return {
    prepareReplay: (project: string, signal?: AbortSignal) => prepareDeclaredChainFReplay(project, catalogues, signal),
    choices: signal => declaredChainFChoices(catalogues, signal),
    run: (studyId, unknowns, signal) => runDeclaredChainF({ studyId, unknowns: unknowns as Unknown[] }, catalogues, signal),
    inspect: (project, signal) => inspectDeclaredChainFProject({ project }, signal),
    compare: (request, signal) => compareDeclaredChainF(request, catalogues, signal),
    inspectComparison: (project, signal) => inspectDeclaredChainFComparison({ project }, signal)
  };
}
