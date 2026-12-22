import { effectiveR1Contracts, r1Methods } from './r1-contracts.ts';
import * as validators from '../../../packages/contracts/generated/validators.mjs';
import type * as DTO from '../../../packages/contracts/generated/dtos.js';
import {
  ArtifactStore,
  type RunArtifacts
} from '../../../packages/artifacts/src/store.ts';
import {
  CapabilityBroker,
  BridgeFault,
  RunHandleRegistry,
  type BridgeContracts,
  type CapabilityContext,
  type CapabilityHandler
} from '../../../packages/runner/src/bridge.ts';
import {
  CatalogueRegistry,
  catalogueSnapshot,
  type CatalogueAlias,
  type NativeCatalogue
} from '../../../packages/data/src/catalogue.ts';
import {
  searchMaterials,
  selectPropertyObservations,
  requirePropertyCoverage
} from '../../../packages/data/src/query.ts';
import {
  deriveZT
} from '../../../packages/core/src/derive.ts';
import {
  validateStructure
} from '../../../packages/core/src/structures.ts';
import {
  validateReaction,
  balanceReaction
} from '../../../packages/core/src/reaction.ts';
import {
  R1State,
  checked,
  clone,
  copyData,
  freeze,
  canonical,
  json,
  record,
  fresh,
  provenance,
  same
} from './r1-state.ts';
import {
  assessR1Product
} from './r1-process.ts';
import { projectCostFlowView } from './r1-cost-flow-view.ts';
import { runDeclaredAcquiredChainACampaign, inspectDeclaredAcquiredChainACampaignProject } from '../../../packages/chains/src/chain-acquired-campaign-sdk-service.ts';
import { AcquiredCampaignSession } from '../../../packages/chains/src/chain-acquired-campaign-session.ts';
import { runDeclaredPublicChainE, inspectDeclaredPublicChainEProject } from '../../../packages/chains/src/chain-e-public-sdk-service.ts';
import { runDeclaredChainE, inspectDeclaredChainEProject } from '../../../packages/chains/src/chain-e-service.ts';
import { runDeclaredChainAGraph, inspectDeclaredChainAGraphProject } from '../../../packages/chains/src/chain-a-graph-service.ts';
import type { ChainAGraphExecutor } from '../../../packages/chains/src/chain-a-graph-controller.ts';
import { runDeclaredSyntheticCeramic, inspectDeclaredSyntheticCeramicProject } from '../../../packages/chains/src/chain-ceramic-service.ts';
import { runDeclaredSyntheticThermal, inspectDeclaredSyntheticThermalProject } from '../../../packages/chains/src/chain-thermal-service.ts';
import { runDeclaredSyntheticZT, inspectDeclaredSyntheticZTProject } from '../../../packages/chains/src/chain-zt-service.ts';
import { runDeclaredSyntheticSLME, inspectDeclaredSyntheticSLMEProject } from '../../../packages/chains/src/chain-slme-service.ts';
import { runDeclaredChainA, inspectDeclaredChainAProject } from '../../../packages/chains/src/chain-a-service.ts';
import { runDeclaredChainF, inspectDeclaredChainFProject } from '../../../packages/chains/src/chain-f-service.ts';
import { runDeclaredAcquiredChainD, inspectDeclaredAcquiredChainDProject, compareDeclaredChainFBounded, inspectDeclaredChainFComparisonBounded } from '../../../packages/chains/src/chain-comparison-sdk-service.ts';
import { runDeclaredChainD, inspectDeclaredChainDProject } from '../../../packages/chains/src/chain-d-service.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import {
  R1Science,
  type R1ScienceServices,
  type RouteBinding
} from './r1-science.ts';
export interface R1View {
  readonly id: string;
  readonly kind: 'table' | 'crystal' | 'routes' | 'costs' | 'scatter' | 'line';
  readonly artifactId: string
}
export interface R1Log {
  readonly level: string;
  readonly message: string;
  readonly data?: DTO.JsonValue
}
export interface R1NativeServices extends R1ScienceServices {
  readonly catalogues: CatalogueRegistry
}
export interface R1NativeOptions {
  /** Trusted host capability, not part of any SDK/agent request. */
  readonly chainAGraphExecutor?: ChainAGraphExecutor;
  readonly runId: string;
  readonly source: DTO.SourceSnapshot;
  readonly input: DTO.InputSnapshot;
  readonly budget: DTO.RunBudget;
  readonly store: ArtifactStore;
  readonly signal: AbortSignal;
  readonly services: R1NativeServices;
  readonly emitLog: (entry: DTO.JsonValue) => DTO.RunEvent;
  readonly presentation?: 'visual' | 'headless';
  readonly readSharedMaterialStudy?: (projectId: string, revision: number, bindingSHA256: string) => Promise<DTO.JsonRecord>;
  readonly readSharedStudyConditionalCost?: (request: DTO.SharedStudyCostReadRequest) => Promise<DTO.JsonRecord>;
  readonly compareNistSeebeckReference?: (request: DTO.NistSeebeckComparisonReadRequest) => Promise<DTO.JsonRecord>;
  readonly readLiuDetectorResponse?: (request: DTO.LiuDetectorResponseReadRequest) => Promise<DTO.JsonRecord>;
}
export interface R1NativeRun {
  readonly artifacts: RunArtifacts;
  readonly contracts: BridgeContracts;
  createBroker(token: string): CapabilityBroker;
  finish(state: 'succeeded' | 'failed' | 'cancelled' | 'timed_out'): Promise<readonly DTO.ArtifactSummary[]>;
  views(): readonly R1View[];
  logs(): readonly R1Log[];
  manifestData(): DTO.JsonValue
}
const errors: Readonly<Record<string, DTO.ProtocolError['code']>>= {
  COVERAGE_UNAVAILABLE: 'DATA_INCOMPLETE',
  DATA_CORRUPT: 'VALIDATION_FAILED',
  NOT_FOUND: 'HANDLE_INVALID',
  STORAGE_UNAVAILABLE: 'DEPENDENCY_UNAVAILABLE',
  UNSUPPORTED_CAPABILITY: 'UNSUPPORTED',
  UNSUPPORTED: 'UNSUPPORTED',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  REVISION_CONFLICT: 'REVISION_CONFLICT',
  DEPENDENCY_UNAVAILABLE: 'DEPENDENCY_UNAVAILABLE',
  SERIALIZATION_INVALID: 'SERIALIZATION_INVALID',
  RESOURCE_LIMIT: 'RESOURCE_LIMIT',
  CANCELLED: 'CANCELLED',
  ARTIFACT_NOT_FOUND: 'ARTIFACT_NOT_FOUND',
  HANDLE_INVALID: 'HANDLE_INVALID'
};
const fieldUnits: Readonly<Record<string, string>>=Object.freeze({
  'cost.perKgAccepted': 'currency/kg_accepted',
  'properties.zt': '1'
});
const projectionFields = new Set([
  'id', 'routeId', 'materialId', 'phaseId', 'specimenId', 'structureId',
  'cost.perKgAccepted', 'cost.batchCost', 'properties.zt', 'properties.conditions',
  'scenarioId', 'scenarioVersion', 'scenarioHash', 'inputHash', 'catalogHash',
  'provenance', 'flowChecks', 'checks',
]);
function active(signal: AbortSignal): void {
  if (signal.aborted) throw new BridgeFault('CANCELLED', 'Native capability stopped');
}
function field(row: DTO.JsonRecord, path: string): DTO.JsonValue | undefined {
  if (!projectionFields.has(path)) throw new BridgeFault('UNSUPPORTED', 'Field path is not in the finite R1 projection registry');
  let value: DTO.JsonValue = row;
  for (const key of path.split('.')) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, key)) return undefined;
    value = value[key];
  }
  return value;
}
function scalar(value: DTO.JsonValue | undefined): string | number | boolean | null | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value) && typeof value.status === 'string') {
    if (value.status !== 'known') return undefined;
    value = value.value;
  }
  return value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value: undefined;
}
/** Candidate native R1 profile. Global registry availability is unchanged; the parent activates only after observed reference execution. */
export function createR1NativeRun(options: R1NativeOptions): R1NativeRun {
  if (options.presentation !== undefined && options.presentation !== 'visual' && options.presentation !== 'headless') {
    throw new BridgeFault('VALIDATION_FAILED', 'Unknown native R1 presentation mode');
  }
  const input = freeze(copyData(checked(validators.validateInputSnapshot, options.input)));
  const source = freeze(clone(checked(validators.validateSourceSnapshot, options.source)));
  const budget = freeze(clone(checked(validators.validateRunBudget, options.budget)));
  const handles = new RunHandleRegistry(options.runId);
  const services = Object.freeze({
    ...options.services
  });
  const authored: DTO.Provenance = {
    origin: 'user_input',
    extraction: 'direct_record',
    review: 'validated_schema',
    phaseMatch: 'unresolved',
    sources: [],
    methodId: 'study:authored-output',
    methodVersion: '1.0.0',
    inputIds: [source.documentId],
    limitations: ['Script-authored selection/output; actual native row evidence stays explicit.']
  };
  const artifacts = options.store.openRun({
    runId: options.runId,
    source,
    provenance: authored,
    handles,
    signal: options.signal,
    limits: {
      maxRunBytes: Math.min(budget.artifactBytes, 8388608)
    }
  });
  const state = new R1State(options.runId, artifacts, handles, input);
  const science = new R1Science(state, services, options.signal);
  const handlers = new Map<string, CapabilityHandler>();
  const views: R1View[] = [];
  const logs: R1Log[] = [];
  const catalogAliases = new Map<string, DTO.CatalogRef>();
  const scenarioNames = new Map<string, DTO.ScenarioRef>();
  const structureArtifacts = new Map<string, DTO.ArtifactSummary>();
  const tableArtifacts = new Map<string, DTO.ArtifactSummary>();
  let sequence: Promise<unknown> = Promise.resolve();
  let logBytes = 0;
  let partial = false;
  let coveragePartial = false;
  const scopes = new Map<string, DTO.JsonRecord>();
  let closed = false;
  const brokers = new Set<CapabilityBroker>();
  const acquiredCampaignOwner = new AcquiredCampaignSession();
  const derivedIds = new Set<string>();
  const scheduleScientific = (name: string, signal: AbortSignal, work: () => unknown | Promise<unknown>) => {
    const task = sequence.then(async () => {
      if (closed) throw new BridgeFault('CANCELLED', 'Native run is closed');
      active(signal);
      science.signal = signal;
      try {
        const output = json(await work());
        if (output && typeof output === 'object' && !Array.isArray(output)) {
          const coverage = output.coverage;
          if (coverage && typeof coverage === 'object' && !Array.isArray(coverage)) {
            coveragePartial ||= coverage.status === 'partial'
              || coverage.state !== undefined && coverage.state !== 'complete-needed-kinds';
          }
          coveragePartial ||= output.completion === 'partial';
          if (coverage !== undefined || output.completion !== undefined) {
            const scope = record({
              method: name,
              ...(coverage !== undefined ? { coverage } : {}),
              ...(output.completion !== undefined ? { completion: output.completion } : {}),
              ...(output.stopReason !== undefined ? { stopReason: output.stopReason } : {}),
            });
            if (scopes.size < 128) scopes.set(canonical(scope), scope);
          }
        }
        return output;
      } catch (error) {
        if (error instanceof BridgeFault) throw error;
        const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? errors[error.code]: undefined;
        throw new BridgeFault(code ?? 'INTERNAL_ERROR', error instanceof Error ? error.message: 'Native capability failed');
      } finally {
        partial ||= signal.aborted;
        science.signal = options.signal;
      }
    });
    sequence = task.then(() => undefined, () => undefined);
    return task;
  };
  const add = <T extends readonly unknown[]>(
    name: string,
    validator: (value: unknown) => value is T,
    work: (args: T, context: CapabilityContext, signal: AbortSignal) => unknown | Promise<unknown>,
  ) => {
    handlers.set(name, (args, context) => {
      const request = freeze(copyData(checked(validator, args)));
      const signal = AbortSignal.any([options.signal, context.signal]);
      return scheduleScientific(name, signal, () => work(checked(validator, request), context, signal));
    });
  };
  // Admission reserves the owner slot before scheduling; only status and
  // close bypass the scientific queue, so control cannot deadlock.
  const addCampaignOwner = <T extends readonly unknown[]>(
    name: string, validator: (value: unknown) => value is T,
    work: (args: T, signal: AbortSignal) => unknown | Promise<unknown>
  ) => {
    handlers.set(name, async (args, context) => {
      const request = freeze(copyData(checked(validator, args)));
      const signal = AbortSignal.any([options.signal, context.signal]);
      if (closed) throw new BridgeFault('CANCELLED', 'Native run is closed');
      active(signal);
      try { return json(await work(checked(validator, request), signal)); }
      catch (error) {
        if (error instanceof BridgeFault) throw error;
        const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? errors[error.code] : undefined;
        throw new BridgeFault(code ?? 'INTERNAL_ERROR', error instanceof Error ? error.message : 'Native capability failed');
      } finally { partial ||= signal.aborted; }
    });
  };
  addCampaignOwner('studies.startAcquiredChainACampaignSession', validators.validateStartAcquiredChainACampaignSessionArguments,
    ([request], signal) => acquiredCampaignOwner.start(request, signal,
      (scheduledSignal, work) => scheduleScientific('studies.startAcquiredChainACampaignSession', scheduledSignal, work)));
  addCampaignOwner('studies.resumeAcquiredChainACampaignSession', validators.validateResumeAcquiredChainACampaignSessionArguments,
    ([request], signal) => acquiredCampaignOwner.resume(request, signal,
      (scheduledSignal, work) => scheduleScientific('studies.resumeAcquiredChainACampaignSession', scheduledSignal, work)));
  addCampaignOwner('studies.getAcquiredChainACampaignSession', validators.validateGetAcquiredChainACampaignSessionArguments,
    () => acquiredCampaignOwner.status());
  addCampaignOwner('studies.closeAcquiredChainACampaignSession', validators.validateCloseAcquiredChainACampaignSessionArguments,
    () => acquiredCampaignOwner.close());
  add('studies.read', validators.validateSharedStudyReadArguments, async ([request], _context, signal) => {
    if (!options.readSharedMaterialStudy) throw new BridgeFault('UNAVAILABLE', 'An active project study reader is required.');
    active(signal);
    const study = await options.readSharedMaterialStudy(request.projectId, request.expectedRevision, request.bindingSHA256);
    active(signal);
    return study;
  });
  add('studies.runAcquiredChainACampaign', validators.validateAcquiredChainACampaignArguments, ([request], _context, signal) => runDeclaredAcquiredChainACampaign(request, signal));
  add('studies.inspectAcquiredChainACampaignProject', validators.validateAcquiredChainACampaignProjectInspectArguments, ([request], _context, signal) => inspectDeclaredAcquiredChainACampaignProject(request, signal));
  add('studies.runPublicChainE', validators.validatePublicChainEArguments, ([request], _context, signal) => runDeclaredPublicChainE(request, signal));
  add('studies.inspectPublicChainEProject', validators.validatePublicChainEProjectInspectArguments, ([request], _context, signal) => inspectDeclaredPublicChainEProject(request, signal));
  add('studies.runChainE', validators.validateChainEFixtureArguments, ([request], _context, signal) =>
    runDeclaredChainE(request, signal));
  add('studies.inspectChainEProject', validators.validateChainEProjectInspectArguments, ([request], _context, signal) =>
    inspectDeclaredChainEProject(request, signal));
  add('studies.runChainAGraph', validators.validateChainAGraphArguments, ([request], _context, signal) =>
    runDeclaredChainAGraph(request, signal, options.chainAGraphExecutor));
  add('studies.inspectChainAGraphProject', validators.validateChainAGraphProjectInspectArguments, ([request], _context, signal) =>
    inspectDeclaredChainAGraphProject(request, signal));
  add('studies.runSyntheticCeramic', validators.validateSyntheticCeramicArguments, ([request], _context, signal) =>
    runDeclaredSyntheticCeramic(request, signal));
  add('studies.runSyntheticThermal', validators.validateSyntheticThermalArguments, ([request], _context, signal) =>
    runDeclaredSyntheticThermal(request, signal));
  add('studies.runSyntheticZT', validators.validateSyntheticZTArguments, ([request], _context, signal) =>
    runDeclaredSyntheticZT(request, signal));
  add('studies.runSyntheticSLME', validators.validateSyntheticSLMEArguments, ([request], _context, signal) =>
    runDeclaredSyntheticSLME(request, signal));
  add('studies.inspectSyntheticCeramicProject', validators.validateSyntheticCeramicProjectInspectArguments, ([request], _context, signal) =>
    inspectDeclaredSyntheticCeramicProject(request, signal));
  add('studies.inspectSyntheticThermalProject', validators.validateSyntheticThermalProjectInspectArguments, ([request], _context, signal) =>
    inspectDeclaredSyntheticThermalProject(request, signal));
  add('studies.inspectSyntheticZTProject', validators.validateSyntheticZTProjectInspectArguments, ([request], _context, signal) =>
    inspectDeclaredSyntheticZTProject(request, signal));
  add('studies.inspectSyntheticSLMEProject', validators.validateSyntheticSLMEProjectInspectArguments, ([request], _context, signal) =>
    inspectDeclaredSyntheticSLMEProject(request, signal));
  add('studies.runChainA', validators.validateChainAArguments, ([request], _context, signal) =>
    runDeclaredChainA(request, signal));
  add('studies.inspectChainAProject', validators.validateChainAProjectInspectArguments, ([request], _context, signal) =>
    inspectDeclaredChainAProject(request, signal));
  add('studies.runAcquiredChainD', validators.validateAcquiredChainDArguments, ([request], _context, signal) =>
    runDeclaredAcquiredChainD(request, signal));
  add('studies.inspectAcquiredChainDProject', validators.validateAcquiredChainDProjectInspectArguments, ([request], _context, signal) =>
    inspectDeclaredAcquiredChainDProject(request, signal));
  add('studies.compareChainF', validators.validateChainFComparisonArguments, ([request], _context, signal) =>
    compareDeclaredChainFBounded(request, services.catalogues, signal));
  add('studies.inspectChainFComparison', validators.validateChainFComparisonInspectArguments, ([request], _context, signal) =>
    inspectDeclaredChainFComparisonBounded(request, signal));
  add('studies.runChainF', validators.validateChainFArguments, ([request], _context, signal) =>
    runDeclaredChainF(request, services.catalogues, signal));
  add('studies.inspectChainFProject', validators.validateChainFProjectInspectArguments, ([request], _context, signal) =>
    inspectDeclaredChainFProject(request, signal));
  add('studies.runChainD', validators.validateChainDFixtureArguments, ([request], _context, signal) =>
    runDeclaredChainD(request, signal));
  add('studies.inspectChainDProject', validators.validateChainDProjectInspectArguments, ([request], _context, signal) =>
    inspectDeclaredChainDProject(request, signal));
  add('studies.readConditionalCost', validators.validateSharedStudyCostReadArguments, async ([request], _context, signal) => {
    if (!options.readSharedStudyConditionalCost) throw new BridgeFault('UNAVAILABLE', 'An active project conditional cost reader is required.');
    active(signal);
    const result = await options.readSharedStudyConditionalCost(request);
    active(signal);
    return result;
  });
  add('studies.readLiuDetectorResponse', validators.validateLiuDetectorResponseReadArguments, async ([request], _context, signal) => {
    if (!options.readLiuDetectorResponse) throw new BridgeFault('UNAVAILABLE', 'An active project response reader is required.');
    active(signal);
    try {
      const result = await options.readLiuDetectorResponse(request);
      active(signal);
      return result;
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
      if (code === 'REVISION_CONFLICT' || code === 'VALIDATION_FAILED' || code === 'RESOURCE_LIMIT' || code === 'DEPENDENCY_UNAVAILABLE')
        throw new BridgeFault(code, 'The bound response reference is unavailable or invalid.');
      throw error;
    }
  });
  add('studies.compareNistSeebeck', validators.validateNistSeebeckComparisonReadArguments, async ([request], _context, signal) => {
    if (!options.compareNistSeebeckReference) throw new BridgeFault('UNAVAILABLE', 'An active project NIST comparison reader is required.');
    active(signal);
    let result: DTO.JsonRecord;
    try { result = await options.compareNistSeebeckReference(request); }
    catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
      if (code === 'REVISION_CONFLICT' || code === 'VALIDATION_FAILED' || code === 'RESOURCE_LIMIT' || code === 'DEPENDENCY_UNAVAILABLE') {
        throw new BridgeFault(code, 'The bound NIST comparison is unavailable or invalid.');
      }
      throw error;
    }
    active(signal);
    return result;
  });
  const hash = (value: unknown) => services.hashText(canonical(value));
  const persistViewData = async (data: DTO.CollectionRef, signal: AbortSignal) => {
    active(signal);
    state.rows(data);
    const key = canonical(data);
    let artifact = tableArtifacts.get(key);
    if (!artifact) {
      artifact = await artifacts.outputTable({ name: 'view-data-' + tableArtifacts.size + '.json', data });
      active(signal);
      handles.register(json(artifact));
      tableArtifacts.set(key, artifact);
    }
    return { id: artifact.id, hash: artifact.hash, rowType: data.rowType, count: data.count };
  };
  const projectView = async (id: string, kind: R1View['kind'], value: unknown, signal: AbortSignal, p?: DTO.Provenance) => {
    active(signal);
    const renderStatus = options.presentation === 'headless' ? 'not_requested' : 'pending';
    const artifact = await artifacts.commit({
      kind: 'view',
      name: id + '.json',
      value: json({ ...record(value), renderStatus }),
      ...(p ? {
        provenance: p
      }: {
      })
    });
    active(signal);
    views.push({
      id,
      kind,
      artifactId: artifact.id
    });
    return {
      id,
      descriptorArtifactId: artifact.id,
      renderStatus
    };
  };
  const opened = (catalog?: DTO.CatalogRef): NativeCatalogue => {
    if (catalog) return state.catalogue(catalog);
    const candidates = [...state.catalogues.values()];
    if (candidates.length !== 1) throw new BridgeFault('HANDLE_INVALID', 'An unambiguous actual catalogue must be open');
    return candidates[0].catalogue;
  };
  add('catalog.open', validators.validateCatalogOpenArguments, async ([alias], _context, signal) => {
    if (alias !== 'tutorial-solid-state@1' && alias !== 'jarvis-curated@1') {
      throw new BridgeFault('DEPENDENCY_UNAVAILABLE', 'Only reviewed pinned catalogue aliases are installed');
    }
    const old = catalogAliases.get(alias);
    if (old) return old;
    const catalogue = await services.catalogues.open(alias satisfies CatalogueAlias, {
      signal
    });
    active(signal);
    const snapshot = catalogueSnapshot(catalogue),
    ref = checked(validators.validateCatalogRef, {
      id: fresh('catalog'),
      runId: options.runId,
      version: snapshot.manifest.version,
      hash: snapshot.hash
    });
    handles.register(json(ref));
    state.catalogues.set(ref.id, {
      ref,
      catalogue
    });
    catalogAliases.set(alias, ref);
    return ref;
  });
  add('catalog.describe', validators.validateCatalogDescribeArguments, ([ref]) => state.catalogue(ref).describe());
  add('inputs.costScenario', validators.validateInputsCostScenarioArguments, async ([name], _context, signal) => {
    const old = scenarioNames.get(name);
    if (old) return old;
    const inputs = record(input.inputs.costScenarios);
    if (!Object.hasOwn(inputs, name)) throw new BridgeFault('DATA_INCOMPLETE', 'Named cost scenario is absent from the immutable input snapshot');
    const scenario = science.economics.scenario(inputs[name]),
    scenarioHash = await hash(scenario);
    active(signal);
    const products = [...state.catalogues.values()].flatMap(binding => [
      ...binding.catalogue.studies().flatMap(study => study.request.targets
        .filter(target => scenario.acceptedTargetIds.includes(target.id))
        .map(target => target.spec)),
      ...binding.catalogue.referenceStudies().filter(reference => scenario.acceptedTargetIds.includes(reference.targetId)).map(reference => reference.desiredProduct),
    ]);
    if (!products.length) throw new BridgeFault('DATA_INCOMPLETE', 'Scenario has no actual bound ProductSpec in an open verified catalogue');
    const productContexts = products.map(({
      id: _id,
      ...context
    }) => canonical(context));
    if (new Set(productContexts).size !== 1) throw new BridgeFault('DATA_INCOMPLETE', 'Scenario accepted ProductSpecs have incompatible contexts');
    const ref = checked(validators.validateScenarioRef, {
      id: fresh('scenario'),
      runId: options.runId,
      version: scenario.version,
      hash: scenarioHash,
      currency: scenario.currency,
      productSpecId: products[0].id
    });
    handles.register(json(ref));
    state.scenarios.set(ref.id, {
      ref,
      scenario
    });
    scenarioNames.set(name, ref);
    return ref;
  });
  add('materials.get', validators.validateMaterialsGetArguments, async ([request], _context, signal) => {
    const catalogue = opened(request.catalog),
    snapshot = catalogueSnapshot(catalogue),
    phase = snapshot.tables.phases.get(request.id),
    specimen = snapshot.tables.specimens.get(request.id),
    structure = snapshot.tables.structures.get(request.id);
    if (phase) return phase;
    if (specimen) return specimen;
    if (!structure) throw new BridgeFault('HANDLE_INVALID', 'Material ID is absent from the actual catalogue');
    const structureKey = canonical([snapshot.hash, structure.id]);
    let artifact = structureArtifacts.get(structureKey);
    if (!artifact) {
      artifact = await artifacts.commit({
        kind: 'structure',
        name: structure.id + '.json',
        value: json(structure),
        provenance: structure.provenance
      });
      active(signal);
      structureArtifacts.set(structureKey, artifact);
    }
    return checked(validators.validateStructureSummary, {
      id: structure.id,
      kind: 'structure-summary',
      phaseId: structure.phaseId,
      lattice: structure.lattice,
      siteCount: structure.sites.length,
      siteDataArtifactId: artifact.id,
      periodic: structure.periodic,
      provenance: structure.provenance
    });
  });
  add('materials.search', validators.validateMaterialsSearchArguments, async ([request], _context, signal) => {
    const catalogue = state.catalogue(request.catalog),
    {
      catalog: _catalog,
      ...query
    } = request;
    const result = await searchMaterials(catalogue, query, {
      ...services.contracts,
      validateMaterialRow: validators.validateMaterialRow,
      hashText: services.hashText,
      now: services.now,
      yieldControl: services.yieldControl
    }, {
      signal
    });
    active(signal);
    for (const row of [...result.matches, ...result.unknown])state.bindMaterial({
      row,
      catalogue,
      request: query,
      observations: result.observations.filter(record => record.subject.kind === row.subject.kind && record.subject.id === row.subject.id)
    });
    const coverage = checked(validators.validateCoverage, {
      status: result.coverage.state === 'complete-needed-kinds' && !result.coverage.query.truncated ? 'complete': 'partial',
      scope: 'Pinned ' + result.coverage.alias + ' ' + result.coverage.manifestSHA256 + '; subjects ' + result.coverage.query.scannedSubjects + '/' + result.coverage.query.totalSubjects,
      reasons: [...result.coverage.limitations,
      ...result.coverage.missingShards.map(shard => shard.id + ':' + shard.reason),
      ...(result.coverage.query.truncated ? ['Query stopped: ' + result.coverage.query.stop]: [])].slice(0, 128),
      visitedShards: result.coverage.visitedShards,
      missingShards: result.coverage.missingShards.map(shard => shard.id)
    });
    return checked(validators.validateSearchResult, {
      matches: state.issue('material', result.matches),
      unknown: state.issue('material', result.unknown),
      coverage,
      diagnostics: result.unresolvedSubjects.slice(0, 256).map(subject => ({
        code: subject.reason,
        severity: 'warning',
        message: subject.kind + ':' + subject.id,
        evidenceIds: []
      }))
    });
  });
  const selectProperties = async (request: DTO.PropertiesSelectArguments[0] | DTO.PropertiesSelectConditionedArguments[0], signal: AbortSignal) => {
    const catalogue = state.catalogue(request.catalog),
    snapshot = catalogueSnapshot(catalogue),
    selected: DTO.PropertyRow[] = [],
    unknown: DTO.PropertyRow[] = [];
    const diagnostics: DTO.Diagnostic[] = [];
    let examined = 0, unsupportedWireRows = 0;
    const visited = new Set(snapshot.coverage.visitedShards);
    const unread = snapshot.manifest.shards.filter(shard => shard.kind === 'properties' && !visited.has(shard.id));
    if (new Set(request.properties.map(filter => filter.id)).size !== request.properties.length)
      throw new BridgeFault('VALIDATION_FAILED', 'Unique property IDs required');
    // Validate even when the subject collection is empty.
    for (const filter of request.properties) selectPropertyObservations([], filter, request.evidencePolicy, services.contracts);
    for (const value of state.rows(request.subjects, 'material')) {
      const material = checked(validators.validateMaterialRow, value),
      binding = state.material(material);
      if (!binding || binding.catalogue !== catalogue) throw new BridgeFault('HANDLE_INVALID', 'Property selection subject lacks actual catalogue binding');
      for (const filter of request.properties) {
        const records = [...snapshot.tables.properties.values()].filter(record => record.subject.kind === material.subject.kind && record.subject.id === material.subject.id && record.propertyId === filter.id),
        decision = requirePropertyCoverage(selectPropertyObservations(records, filter, request.evidencePolicy, services.contracts), unread);
        if (decision.status === 'unknown' && diagnostics.length < 256) {
          diagnostics.push({
            code: 'PROPERTY_SELECTION_UNKNOWN', severity: 'warning',
            message: decision.reasons.join('; ').slice(0, 2048),
            path: material.id + '.' + filter.id,
            evidenceIds: decision.observationIds.slice(0, 128),
          });
        }
        if (decision.value.status === 'known'
          && (filter.minimum !== undefined && decision.value.value < filter.minimum
            || filter.maximum !== undefined && decision.value.value > filter.maximum)) {
          if (diagnostics.length < 256) diagnostics.push({
            code: 'PROPERTY_OUTSIDE_BOUND', severity: 'info',
            message: 'Known compatible value is outside the explicitly requested scalar bounds',
            evidenceIds: decision.observationIds.slice(0, 128),
          });
          continue;
        }
        for (const observation of records) {
          if (examined>=request.limit) break;
          examined++;
          // Native historical observations remain retrievable as source-qualified
          // JSON, while the published v1 typed-row contract remains unchanged.
          if (observation.unit === 'degC_IPTS1948' || observation.unit === 'delta_degC_IPTS1948') {
            if (decision.status !== 'unknown') throw new BridgeFault('VALIDATION_FAILED', 'Historical observation cannot qualify a modern-scale scalar selection');
            unsupportedWireRows++;
            if (diagnostics.length < 256) diagnostics.push({
              code: 'PROPERTY_WIRE_UNIT_UNSUPPORTED', severity: 'warning',
              message: 'The v1 typed property row cannot represent this historical temperature unit. Raw observation and source context are available in catalog.describe().propertyReferences; no modern-scale conversion is inferred.',
              evidenceIds: [observation.id],
            });
            continue;
          }
          const row = checked(validators.validatePropertyRow, {
            id: observation.id,
            record: observation,
            inputHash: await hash({
              input: input.hash,
              catalog: snapshot.hash,
              request,
              recordId: observation.id
            }),
            catalogHash: snapshot.hash,
            provenance: observation.provenance
          });
          (decision.status === 'known' ? selected: unknown).push(row);
        }
      }
      active(signal);
      await services.yieldControl();
    }
    return checked(validators.validatePropertySelectionResult, {
      selected: state.issue('property', selected),
      unknown: state.issue('property', unknown),
      coverage: {
        status: examined>=request.limit || unsupportedWireRows > 0 || snapshot.coverage.state !== 'complete-needed-kinds' ? 'partial': 'complete',
        scope: 'Actual same-subject observations in pinned catalogue',
        reasons: [...(examined>=request.limit ? ['Selection row ceiling reached']: []),
          ...(snapshot.coverage.state !== 'complete-needed-kinds' ? ['Catalogue coverage is incomplete.']: []),
          ...(unsupportedWireRows > 0 ? ['Historical observations omitted from the v1 typed row collection; raw source-qualified observations remain in catalogue description.']: [])],
        visitedShards: snapshot.coverage.visitedShards,
        missingShards: snapshot.coverage.missingShards.map(shard => shard.id)
      },
      diagnostics
    });
  };
  add('properties.select', validators.validatePropertiesSelectArguments, ([request], _context, signal) => selectProperties(request, signal));
  add('properties.selectConditioned', validators.validatePropertiesSelectConditionedArguments, ([request], _context, signal) => selectProperties(request, signal));
  add('properties.derive', validators.validatePropertiesDeriveArguments, async ([request], _context, signal) => {
    const catalogue = state.catalogue(request.catalog),
    snapshot = catalogueSnapshot(catalogue),
    records = request.inputIds.map(id => snapshot.tables.properties.get(id)),
    inputHash = await hash({
      input: input.hash,
      catalog: snapshot.hash,
      request
    });
    active(signal);
    const missing = () => ({
      status: 'unknown',
      inputIds: request.inputIds,
      inputHash,
      diagnostics: [{
        code: 'INPUT_BINDING_MISSING',
        severity: 'warning',
        message: 'Exact actual transport/phase/specimen inputs are unavailable',
        evidenceIds: request.inputIds
      }]
    });
    if (records.some(record => !record)) return checked(validators.validatePropertyDerivationResult, missing());
    if (request.outputId && (derivedIds.has(request.outputId)
      || Object.values(snapshot.tables).some(table => table.has(request.outputId)))) {
      return checked(validators.validatePropertyDerivationResult, {
        status: 'unknown', inputIds: request.inputIds, inputHash,
        diagnostics: [{
          code: 'OUTPUT_ID_EXISTS', severity: 'warning',
          message: 'Derived output identity already names an immutable catalogue or run record',
          evidenceIds: [request.outputId],
        }],
      });
    }
    const seebeck = records.find(record => record?.propertyId === 'seebeck'),
    sigma = records.find(record => record?.propertyId === 'electrical_conductivity'),
    kappa = records.find(record => record?.propertyId === 'thermal_conductivity');
    if (!seebeck || !sigma || !kappa || seebeck.subject.kind !== 'specimen') return checked(validators.validatePropertyDerivationResult, missing());
    const specimen = snapshot.tables.specimens.get(seebeck.subject.id),
    phase = specimen && snapshot.tables.phases.get(specimen.phaseId);
    if (!specimen || !phase) return checked(validators.validatePropertyDerivationResult, missing());
    const result = deriveZT(seebeck, sigma, kappa, services.contracts, {
      specimen,
      phase,
      outputId: request.outputId ?? fresh('property')
    });
    if (result.status === 'known') derivedIds.add(result.record.id);
    return checked(validators.validatePropertyDerivationResult, result.status === 'known' ? {
      status: 'known',
      record: result.record,
      inputHash
    }: {
      status: 'unknown',
      inputIds: result.inputIds,
      inputHash,
      diagnostics: result.reasons.map(reason => ({
        code: reason.code,
        severity: 'warning',
        message: reason.message,
        path: reason.field,
        evidenceIds: result.inputIds
      }))
    });
  });
  add('chemistry.validateReaction', validators.validateChemistryValidateReactionArguments, async ([request]) => {
    const result = validateReaction(request.reaction, services.contracts, services.createRational());
    return checked(validators.validateReactionValidationResult, {
      status: result.status,
      ...(result.record ? {
        record: result.record
      }: {
      }),
      ...(result.conservation ? {
        conservation: result.conservation
      }: {
      }),
      inputHash: await hash(request),
      diagnostics: result.diagnostics.map(reason => ({
        code: reason.code,
        severity: 'warning',
        message: reason.message,
        evidenceIds: []
      }))
    });
  });
  add('chemistry.balance', validators.validateChemistryBalanceArguments, async ([request]) => {
    const result = balanceReaction(request.reaction, services.contracts, services.createRational()),
    inputHash = await hash(request);
    return checked(validators.validateReactionBalanceResult, {
      status: result.status,
      ...(result.record ? {
        record: result.record
      }: {
      }),
      inputHash,
      diagnostics: result.diagnostics.map(reason => ({
        code: reason.code,
        severity: 'warning',
        message: reason.message,
        evidenceIds: []
      }))
    });
  });
  add('recipes.find', validators.validateRecipesFindArguments, async ([request]) => {
    const catalogue = state.catalogue(request.catalog),
    snapshot = catalogueSnapshot(catalogue),
    rows: DTO.RecipeRow[] = [],
    diagnostics: DTO.Diagnostic[] = [];
    for (const raw of state.rows(request.targets, 'material')) {
      const material = checked(validators.validateMaterialRow, raw),
      binding = state.material(material);
      if (!binding || binding.catalogue !== catalogue) throw new BridgeFault('HANDLE_INVALID', 'Recipe targets must come from this catalogue');
      if (request.evidencePolicy !== 'tutorial-records') {
        diagnostics.push({
          code: 'RECIPE_EVIDENCE_UNAVAILABLE',
          severity: 'warning',
          message: 'Real source recipe metadata remains quarantined; no validated planner recipe is invented.',
          evidenceIds: []
        });
        continue;
      }
      for (const study of catalogue.studies().filter(study => study.specimenId === material.specimenId && study.phaseId === material.phaseId))for (const producer of study.catalogue.producers.filter(producer => study.binding.allowedProducerIds.includes(producer.id))) {
        if (rows.length>=request.limit) break;
        rows.push(checked(validators.validateRecipeRow, {
          id: producer.recipe.id,
          phaseId: study.phaseId,
          recipe: producer.recipe,
          inputHash: await hash({
            input: input.hash,
            material: material.inputHash,
            study: study.id,
            producer: producer.id
          }),
          catalogHash: snapshot.hash,
          provenance: material.provenance
        }));
      }
    }
    return checked(validators.validateRecipeSearchResult, {
      matches: state.issue('recipe', rows),
      unknown: state.issue('recipe', []),
      coverage: {
        status: rows.length>=request.limit || diagnostics.length ? 'partial': 'complete',
        scope: 'Actual specimen/history-bound validated synthetic studies only; real source metadata quarantined',
        reasons: rows.length>=request.limit ? ['Recipe row ceiling reached']: [],
        visitedShards: snapshot.coverage.visitedShards,
        missingShards: snapshot.coverage.missingShards.map(shard => shard.id)
      },
      diagnostics
    });
  });
  add('synthesis.plan', validators.validateSynthesisPlanArguments, ([request]) => science.plan(request));
  add('synthesis.planThermoelectricLeg', validators.validateSynthesisPlanThermoelectricLegArguments, ([request]) => {
    const { intent, ...product } = request.product;
    return science.plan({ ...request, product }, intent);
  });
  add('synthesis.validate', validators.validateSynthesisValidateArguments, ([request]) => {
    state.scenario(request.scenario);
    const valid: DTO.RouteRow[] = [],
    failed: DTO.RouteRow[] = [],
    unknown: DTO.RouteRow[] = [];
    for (const raw of state.rows(request.routes, 'route')) {
      const row = checked(validators.validateRouteRow, raw),
      bound = science.route(row.id),
      actual = evaluateRouteChecks(bound, services);
      const projected = checked(validators.validateRouteRow, {
        ...row,
        checks: actual.checks
      });
      const physical = [
        ...Object.values(actual.checks),
        ...Object.entries(actual.flow.checks)
          .filter(([key]) => key !== 'financialCompleteness')
          .map(([, check]) => check),
      ];
      if (physical.some(check => check.status === 'fail')) failed.push(projected);
      else if (physical.some(check => check.status === 'unknown')) unknown.push(projected);
      else valid.push(projected);
    }
    return checked(validators.validateRouteValidationResult, {
      valid: state.issue('route', valid),
      failed: state.issue('route', failed),
      unknown: state.issue('route', unknown),
      diagnostics: []
    });
  });
  add('cost.evaluate', validators.validateCostEvaluateArguments, ([request]) => science.evaluate(request));
  add('cost.sensitivity', validators.validateCostSensitivityArguments, ([request]) => science.sensitivity(request));
  add('rank.pareto', validators.validateRankParetoArguments, ([request]) => science.rank(request));
  add('rank.score', validators.validateRankScoreArguments, ([request]) => science.rank(request, true));
  add('results.page', validators.validateResultsPageArguments, ([ref, page]) => state.page(ref, page));
  add('results.select', validators.validateResultsSelectArguments, ([request]) => {
    const matches: DTO.JsonRecord[] = [],
    unknown: DTO.JsonRecord[] = [],
    money = services.createMoney();
    let truncated = false;
    const compare = (actual: DTO.JsonValue | undefined, filter: typeof request.filters[number]): boolean | undefined => {
      const value = scalar(actual);
      const declaredUnknown = actual === undefined || actual !== null
        && typeof actual === 'object' && !Array.isArray(actual)
        && ['unknown', 'missing', 'inapplicable'].includes(String(actual.status));
      if (filter.operator === 'isKnown') return !declaredUnknown;
      if (filter.operator === 'isUnknown') return declaredUnknown;
      if (value === undefined) return undefined;
      if (!('value' in filter)) return undefined;
      const other = scalar(filter.value);
      if (other === undefined) return undefined;
      let order: number;
      const financial = filter.field === 'cost.perKgAccepted' || filter.field === 'cost.batchCost';
      const decimal = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;
      if (financial) {
        if (typeof value !== 'string' || typeof other !== 'string'
          || !decimal.test(value) || !decimal.test(other)) return undefined;
        order = money.compare(value, other);
      } else if (typeof value === 'number' && typeof other === 'number') {
        order = value === other ? 0 : value < other ? -1 : 1;
      } else if (typeof value === 'string' && typeof other === 'string') {
        order = value === other ? 0 : value < other ? -1 : 1;
      } else if (typeof value === 'boolean' && typeof other === 'boolean') {
        order = value === other ? 0 : value ? 1 : -1;
      } else if (value === null && other === null) {
        order = 0;
      } else {
        return undefined;
      }
      switch (filter.operator) {
        case 'eq': return order === 0;
        case 'ne': return order !== 0;
        case 'lt': return order < 0;
        case 'lte': return order <= 0;
        case 'gt': return order > 0;
        case 'gte': return order >= 0;
      }
    };
    for (const row of state.rows(request.data)) {
      if (matches.length + unknown.length>=request.limit) {
        truncated = true;
        break;
      }
      const decisions = request.filters.map(filter => compare(field(row, filter.field), filter));
      if (decisions.some(decision => decision === false)) continue;
      const projected: DTO.JsonRecord = {
      };
      for (const path of request.fields) {
        const value = field(row, path);
        if (value !== undefined)projected[path] = value;
      }
      (decisions.some(decision => decision === undefined) ? unknown: matches).push(projected);
    }
    return checked(validators.validateResultSelectionResult, {
      matches: state.issue('generic', matches),
      unknown: state.issue('generic', unknown),
      diagnostics: truncated ? [{
        code: 'PROJECTION_LIMIT',
        severity: 'warning',
        message: 'Projection row ceiling reached',
        evidenceIds: []
      }]: []
    });
  });
  add('results.openArtifact', validators.validateResultsOpenArtifactArguments, async ([request], _context, signal) => {
    const selection = await options.store.select(request.artifactId),
    metadata = options.store.inspect(selection);
    active(signal);
    if (metadata.summary.hash !== request.expectedHash || metadata.rowType !== request.rowType) throw new BridgeFault('VALIDATION_FAILED', 'Pinned prior artifact hash/row type differs');
    if (metadata.format !== 'table') throw new BridgeFault('UNSUPPORTED', 'R1 collection rebinding accepts actual typed immutable table artifacts only');
    const values = options.store.selected(selection).payload.value;
    if (!Array.isArray(values)) throw new BridgeFault('VALIDATION_FAILED', 'Stored table payload is not row data');
    // Rebind preserves the immutable prior source/provenance/hash; eligibility sources are not reissued.
    const ref = artifacts.rebind(selection);
    const adopted = state.adopt(ref, values);
    tableArtifacts.set(canonical(adopted), metadata.summary);
    return adopted;
  });
  add('view.table', validators.validateViewTableArguments, async ([request], _context, signal) => {
    const data = 'rows' in request.data ? state.issue('generic', request.data.rows) : request.data;
    const dataArtifact = await persistViewData(data, signal);
    return projectView(request.id, 'table', {
      kind: 'table',
      dataArtifact,
      ...('rows' in request.data ? { table: request.data } : {
        data: request.data,
        preview: state.page(data, { offset: 0, limit: Math.min(100, Math.max(1, data.count)) }),
      }),
    }, signal);
  });
  for (const [method, kind, validator] of [['view.scatter', 'scatter', validators.validateViewScatterArguments], ['view.line', 'line', validators.validateViewLineArguments]] as const)add(method, validator, async ([request], _context, signal) => {
    if (!fieldUnits[request.x] || !fieldUnits[request.y]) throw new BridgeFault('UNSUPPORTED', 'Plot fields lack registered units');
    const rows = state.rows(request.data);
    const dataIds = new Set(rows.flatMap(row => typeof row.id === 'string' ? [row.id] : []));
    const highlightIds: string[] = [];
    for (const row of request.highlight ? state.rows(request.highlight) : []) {
      if (typeof row.id !== 'string' || !dataIds.has(row.id) || highlightIds.includes(row.id)) {
        throw new BridgeFault('VALIDATION_FAILED', 'Plot highlights require distinct row IDs present in the actual plotted data');
      }
      highlightIds.push(row.id);
    }
    const points = rows.map(row => ({
      id: row.id,
      x: scalar(field(row, request.x)),
      y: scalar(field(row, request.y))
    })).map(point => ({
      id: point.id ?? null,
      x: point.x ?? null,
      y: point.y ?? null
    }));
    const dataArtifact = await persistViewData(request.data, signal);
    return projectView(request.id, kind, {
      kind,
      data: request.data,
      dataArtifact,
      highlightIds,
      ...(request.highlight ? {
        highlight: request.highlight
      }: {
      }),
      x: {
        field: request.x,
        unit: fieldUnits[request.x]
      },
      y: {
        field: request.y,
        unit: fieldUnits[request.y]
      },
      points,
      displayOnly: true
    }, signal);
  });
  add('view.routes', validators.validateViewRoutesArguments, ([request], _context, signal) => {
    const bound = science.route(request.routeId);
    return projectView(request.id, 'routes', {
      kind: 'routes',
      route: bound.row,
      graph: bound.source
    }, signal, bound.row.provenance);
  });
  add('view.costs', validators.validateViewCostsArguments, ([request], _context, signal) => {
    const bound = science.evaluation(request.evaluationId);
    const descriptor = {
      kind: 'costs', evaluation: bound.row, materials: bound.cost.materials,
      categories: bound.cost.categories, productCostContext: science.productCost(request.evaluationId),
      missing: bound.cost.missing
    };
    const physicalFlow = projectCostFlowView(bound.cost, bound.row.id, bound.row.routeId);
    // Keep the existing cost view available if the combined descriptor exceeds its wire budget.
    const combined = { ...descriptor, physicalFlow, renderStatus: options.presentation === 'headless' ? 'not_requested' : 'pending' };
    try { inspectJson(combined); json(combined); }
    catch { return projectView(request.id, 'costs', descriptor, signal, bound.row.provenance); }
    return projectView(request.id, 'costs', { ...descriptor, physicalFlow }, signal, bound.row.provenance);
  });
  add('view.crystal', validators.validateViewCrystalArguments, ([request], _context, signal) => {
    const candidates = [...state.catalogues.values()].flatMap(binding => {
      const structure = catalogueSnapshot(binding.catalogue).tables.structures.get(request.structureId);
      return structure ? [structure]: [];
    });
    if (candidates.length !== 1) throw new BridgeFault('HANDLE_INVALID', 'An exact actual structure must be bound to this run');
    const structure = validateStructure(candidates[0], services.contracts).structure;
    return projectView(request.id, 'crystal', {
      kind: 'crystal',
      structure,
      repeat: request.repeat ?? [1,
      1,
      1],
      showUnitCell: request.showUnitCell ?? false
    }, signal, candidates[0].provenance);
  });
  add('output.json', validators.validateOutputJsonArguments, async ([request], _context, signal) => {
    active(signal);
    const result = await artifacts.outputJson(request);
    handles.register(json(result));
    return result;
  });
  add('output.table', validators.validateOutputTableArguments, async ([request], _context, signal) => {
    active(signal);
    const data = 'rows'in request.data ? state.issue('generic', request.data.rows): request.data;
    if (!('rows'in request.data))state.rows(data);
    const result = await artifacts.outputTable({
      name: request.name,
      data
    });
    handles.register(json(result));
    const key = canonical(data);
    if (!tableArtifacts.has(key)) tableArtifacts.set(key, result);
    return result;
  });
  add('log', validators.validateLogArguments, ([entry]) => {
    const bytes = new TextEncoder().encode(JSON.stringify(entry)).length;
    if (logs.length>=budget.logEvents || bytes>budget.logBytes - logBytes) throw new BridgeFault('RESOURCE_LIMIT', 'Log quota exceeded');
    logBytes += bytes;
    logs.push(copyData(entry));
    return options.emitLog(json(entry));
  });
  if (handlers.size !== r1Methods.size || [...r1Methods].some(name => !handlers.has(name))) {
    throw new BridgeFault('INTERNAL_ERROR', 'Candidate profile does not match actual installed native handlers');
  }
  const contracts = effectiveR1Contracts(options);
  return {
    artifacts,
    contracts,
    createBroker: token => {
      if (closed) throw new BridgeFault('CANCELLED', 'Native run is closed');
      const broker = new CapabilityBroker({
        runId: options.runId,
        capabilityToken: token,
        contracts,
        handlers,
        handles,
        limits: {
          maxPending: Math.min(budget.pendingCalls, 32),
          maxMessageBytes: budget.rpcBytes,
        },
      });
      brokers.add(broker);
      return broker;
    },
    async finish(status) {
      await acquiredCampaignOwner.dispose();
      await sequence;
      partial ||= status !== 'succeeded';
      closed = true;
      for (const broker of brokers) broker.close();
      return artifacts.finish(partial && status === 'succeeded' ? 'cancelled' : status);
    },
    views: () => views.map(view => ({
      ...view
    })),
    logs: () => logs.map(entry => copyData(entry)),
    manifestData: () => json({
      catalogues: [...state.catalogues.values()].map(binding => ({
        ref: binding.ref,
        manifestSHA256: catalogueSnapshot(binding.catalogue).coverage.manifestSHA256,
        coverage: catalogueSnapshot(binding.catalogue).coverage
      })),
      scenarios: [...scenarioNames].map(([name, ref]) => {
        const binding = state.scenarios.get(ref.id);
        if (!binding) throw new BridgeFault('INTERNAL_ERROR', 'Issued scenario source metadata disappeared');
        return {
          name, ref, inputPath: ['costScenarios', name],
          sourceId: binding.scenario.id,
          sourceVersion: binding.scenario.version,
          normalizedHash: ref.hash,
        };
      }),
      algorithms: [{
        id: 'headless:r1-native-profile',
        version: '1.0.0'
      },
      {
        id: 'derive:zt-total-open-circuit',
        version: '1.0.0'
      },
      {
        id: 'native:r1-plan',
        version: '1.0.0'
      },
      {
        id: 'native:r1-evaluate',
        version: '1.0.0'
      },
      {
        id: 'native:r1-pareto',
        version: '1.0.0'
      }],
      collections: [...state.collections.values()].map(binding => binding.ref),
      scopes: [...scopes.values()],
      partial: partial || coveragePartial,
      executionPartial: partial,
      coveragePartial,
      nativeComputations: {
        routes: science.routes.size,
        evaluations: science.evaluations.size,
        cachedActualCostResults: new Set([...science.evaluations.values()].map(entry => entry.cost.id)).size,
        financialPartial: [...science.evaluations.values()].filter(entry => entry.cost.completeness !== 'scenario_total').length,
      },
      candidateProfile: true
    })
  };
}
function evaluateRouteChecks(bound: RouteBinding, services: R1ScienceServices) {
  return assessR1Product(bound.source, bound.study.context, services);
}
