import registry from '../../../packages/contracts/registry.json';
import * as validators from '../../../packages/contracts/generated/validators.mjs';
import type { ArtifactSummary, CatalogRef, InlineTable, JsonValue, RunBudget, SourceSnapshot, StructureSummary } from '../../../packages/contracts/generated/dtos.js';
import { ArtifactError, ArtifactStore, type RunArtifacts } from '../../../packages/artifacts/src/store.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { CapabilityBroker, BridgeFault, RunHandleRegistry, type BridgeContracts, type CapabilityContext, type CapabilityHandler } from '../../../packages/runner/src/bridge.ts';
import { tutorialProvenance, tutorialStructure } from '../../web/src/tutorial.ts';

const supported = new Set(['catalog.open', 'catalog.describe', 'materials.get', 'results.page', 'view.table',
  'view.crystal', 'output.json', 'output.table', 'log']);
/** The R0 profile implements only the named synthetic tutorial and bounded outputs. */
export const r0Contracts: BridgeContracts = {
  registry: { ...registry, methods: registry.methods.map(method => ({ ...method,
    availability: supported.has(method.name) ? 'implemented' : method.availability })) }, validators,
};
export interface NativeView { id: string; kind: 'table' | 'crystal'; artifactId: string }
export interface NativeLog { level: string; message: string; data?: JsonValue }
export interface R0NativeRun {
  createBroker(capabilityToken: string): CapabilityBroker;
  artifacts: RunArtifacts;
  finish(state: 'succeeded' | 'failed' | 'cancelled' | 'timed_out'): Promise<readonly ArtifactSummary[]>;
  views(): readonly NativeView[];
  logs(): readonly NativeLog[];
}
export async function sha256(text: string): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(n => n.toString(16).padStart(2, '0')).join('');
}
function json(value: unknown): JsonValue {
  inspectJson(value, { maxBytes: 2097152, maxDepth: 32 });
  return value as JsonValue;
}
function argumentsOf<T>(validator: (value: unknown) => value is T, value: unknown): T {
  if (!validator(value)) throw new BridgeFault('VALIDATION_FAILED', 'Capability arguments failed their generated contract');
  return value;
}
export function createR0NativeRun(options: { runId: string; source: SourceSnapshot; catalogHash: string;
  budget: RunBudget; store: ArtifactStore; signal: AbortSignal }): R0NativeRun {
  const handles = new RunHandleRegistry(options.runId);
  const authoredProvenance = { ...tutorialProvenance, origin: 'user_input' as const, methodId: 'study:authored-output',
    limitations: ['Script-authored JSON/table data, not independently verified measurements.', ...tutorialProvenance.limitations] };
  const artifacts = options.store.openRun({ runId: options.runId, source: options.source, provenance: authoredProvenance,
    handles, signal: options.signal, limits: { maxRunBytes: Math.min(options.budget.artifactBytes, 8388608) } });
  const views: NativeView[] = [], logs: NativeLog[] = [];
  const catalogHash = options.catalogHash;
  let catalog: CatalogRef | undefined, structureArtifact: ArtifactSummary | undefined, logBytes = 0;
  let mutations: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const next = mutations.then(() => { if (options.signal.aborted) throw new BridgeFault('CANCELLED', 'Run stopped'); return work(); });
    mutations = next.then(() => undefined, () => undefined); return next;
  };
  const handlers = new Map<string, CapabilityHandler>();
  const add = (name: string, handler: (args: readonly JsonValue[], context: CapabilityContext) => unknown | Promise<unknown>) => handlers.set(name, async (args, context) => {
    try { return json(await handler(args, context)); }
    catch (failure) {
      if (failure instanceof ArtifactError) throw new BridgeFault(failure.code === 'ARTIFACT_NOT_FOUND' ? 'HANDLE_INVALID' : failure.code, failure.message);
      throw failure;
    }
  });
  add('catalog.open', args => {
    if (args[0] !== tutorialStructure.id) throw new BridgeFault('DEPENDENCY_UNAVAILABLE', 'R0 includes only tutorial:two-site-cell:v1');
    if (!catalog) { catalog = { id: 'catalog:' + crypto.randomUUID(), runId: options.runId, version: '1.0.0', hash: catalogHash }; handles.register({ ...catalog }); }
    return catalog;
  });
  add('catalog.describe', args => {
    const [ref] = argumentsOf(validators.validateCatalogDescribeArguments, args);
    if (!catalog || ref.id !== catalog.id) throw new BridgeFault('HANDLE_INVALID', 'Tutorial catalogue is not open');
    return { id: tutorialStructure.id, hash: catalogHash, version: '1.0.0', records: 1,
      origin: 'synthetic_fixture', limitations: tutorialProvenance.limitations };
  });
  add('materials.get', args => serial(async () => {
    const [request] = argumentsOf(validators.validateMaterialsGetArguments, args);
    if (!catalog || request.id !== tutorialStructure.id || (request.catalog && request.catalog.id !== catalog.id))
      throw new BridgeFault('HANDLE_INVALID', 'Open the pinned tutorial catalogue before reading this structure');
    structureArtifact ??= await artifacts.commit({ kind: 'structure', name: 'synthetic-structure.json', value: json(tutorialStructure), provenance: tutorialProvenance });
    const summary: StructureSummary = { id: tutorialStructure.id, kind: 'structure-summary', phaseId: tutorialStructure.phaseId,
      lattice: tutorialStructure.lattice, siteCount: tutorialStructure.sites.length, siteDataArtifactId: structureArtifact.id,
      periodic: tutorialStructure.periodic, provenance: tutorialStructure.provenance };
    return summary;
  }));
  add('view.table', args => serial(async () => {
    const [request] = argumentsOf(validators.validateViewTableArguments, args);
    const table: InlineTable = 'rows' in request.data ? request.data : { rows: artifacts.page(request.data, { offset: 0, limit: 100 }).rows };
    if (!('rows' in request.data) && request.data.count > 100) throw new BridgeFault('RESOURCE_LIMIT', 'R0 table view supports at most100 rows; larger paging follows in R1');
    const artifact = await artifacts.commit({ kind: 'view', name: request.id + '.json', value: json({ kind: 'table', table }) });
    views.push({ id: request.id, kind: 'table', artifactId: artifact.id });
    return { id: request.id, descriptorArtifactId: artifact.id, renderStatus: 'pending' };
  }));
  add('view.crystal', args => serial(async () => {
    const [request] = argumentsOf(validators.validateViewCrystalArguments, args);
    if (!structureArtifact || request.structureId !== tutorialStructure.id) throw new BridgeFault('HANDLE_INVALID', 'Structure is not bound in this run');
    if (request.repeat && request.repeat.some(n => n !== 1)) throw new BridgeFault('UNSUPPORTED', 'R0 renders one canonical cell');
    const artifact = await artifacts.commit({ kind: 'view', name: request.id + '.json', value: json({ kind: 'crystal', structure: tutorialStructure,
      structureArtifactId: structureArtifact.id, showUnitCell: request.showUnitCell ?? false }), provenance: tutorialProvenance });
    views.push({ id: request.id, kind: 'crystal', artifactId: artifact.id });
    return { id: request.id, descriptorArtifactId: artifact.id, renderStatus: 'pending' };
  }));
  add('output.json', args => serial(async () => {
    const [request] = argumentsOf(validators.validateOutputJsonArguments, args);
    const summary = await artifacts.outputJson(request); handles.register(json(summary)); return summary;
  }));
  add('output.table', args => serial(async () => {
    const [request] = argumentsOf(validators.validateOutputTableArguments, args);
    const data = 'rows' in request.data ? artifacts.createCollection(request.data.rows) : request.data;
    const summary = await artifacts.outputTable({ name: request.name, data }); handles.register(json(summary)); return summary;
  }));
  add('results.page', args => { const [ref, page] = argumentsOf(validators.validateResultsPageArguments, args); return artifacts.page(ref, page); });
  add('log', args => {
    const [entry] = argumentsOf(validators.validateLogArguments, args);
    const bytes = new TextEncoder().encode(JSON.stringify(entry)).length;
    if (logs.length >= options.budget.logEvents || bytes > options.budget.logBytes - logBytes)
      throw new BridgeFault('RESOURCE_LIMIT', 'Log quota exceeded');
    logs.push(entry); logBytes += bytes;
    return { runId: options.runId, sequence: logs.length, type: 'log', timestamp: new Date().toISOString(), payload: entry };
  });
  return { artifacts, createBroker: capabilityToken => new CapabilityBroker({ runId: options.runId, capabilityToken,
    contracts: r0Contracts, handlers, handles, limits: { maxPending: Math.min(options.budget.pendingCalls, 32), maxMessageBytes: options.budget.rpcBytes } }),
    async finish(state) { await mutations; return artifacts.finish(state); }, views: () => views.map(view => ({ ...view })), logs: () => logs.map(log => ({ ...log })) };
}
