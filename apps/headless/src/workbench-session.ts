import { AcquiredCampaignSession } from '../../../packages/chains/src/chain-acquired-campaign-session.ts';
import { runDeclaredAcquiredChainACampaign, inspectDeclaredAcquiredChainACampaignProject, type AcquiredCampaignRequest } from '../../../packages/chains/src/chain-acquired-campaign-sdk-service.ts';
import { runDeclaredPublicChainE, inspectDeclaredPublicChainEProject } from '../../../packages/chains/src/chain-e-public-sdk-service.ts';
import { runDeclaredChainE, inspectDeclaredChainEProject } from '../../../packages/chains/src/chain-e-service.ts';
import { inspectDeclaredChainAGraphProject, type ChainAGraphRequest, type ChainAGraphProjectInspectRequest } from '../../../packages/chains/src/chain-a-graph-service.ts';
import { runDeclaredSyntheticCeramic, inspectDeclaredSyntheticCeramicProject, type SyntheticCeramicRequest, type SyntheticCeramicProjectInspectRequest } from '../../../packages/chains/src/chain-ceramic-service.ts';
import { runDeclaredSyntheticThermal, inspectDeclaredSyntheticThermalProject, type SyntheticThermalRequest, type SyntheticThermalProjectInspectRequest } from '../../../packages/chains/src/chain-thermal-service.ts';
import { runDeclaredSyntheticZT, inspectDeclaredSyntheticZTProject, type SyntheticZTRequest, type SyntheticZTProjectInspectRequest } from '../../../packages/chains/src/chain-zt-service.ts';
import { runDeclaredSyntheticSLME, inspectDeclaredSyntheticSLMEProject, type SyntheticSLMERequest, type SyntheticSLMEProjectInspectRequest } from '../../../packages/chains/src/chain-slme-service.ts';
import { runDeclaredChainA, inspectDeclaredChainAProject } from '../../../packages/chains/src/chain-a-service.ts';
import { runDeclaredChainF, inspectDeclaredChainFProject } from '../../../packages/chains/src/chain-f-service.ts';
import { runDeclaredAcquiredChainD, inspectDeclaredAcquiredChainDProject, compareDeclaredChainFBounded, inspectDeclaredChainFComparisonBounded } from '../../../packages/chains/src/chain-comparison-sdk-service.ts';
import { runDeclaredChainD, inspectDeclaredChainDProject } from '../../../packages/chains/src/chain-d-service.ts';
import type { ArtifactSummary, ImportResearchPackageRequest, ImportResearchPackageResult, InputSnapshot, JsonRecord, JsonValue,
  ReadImportArchiveRequest, ReadImportArchiveResult, ReadImportArtifactEvidenceRequest, ReadImportArtifactEvidenceResult, RunBudget, RunState, SourceSnapshot, StageImportRequest, StageImportResult, Structure,
  WriteImportChunkRequest, WriteImportChunkResult } from '../../../packages/contracts/generated/dtos.js';
import * as validators from '../../../packages/contracts/generated/validators.mjs';
import sdkDeclarations from '../../../packages/sdk/generated/crystal.d.ts?raw';
import type { CompilerService } from '../../../packages/compiler/src/compiler-service.ts';
import { ArtifactStore, MemoryArtifactBackend, canonicalJson, type ArtifactBackend } from '../../../packages/artifacts/src/store.ts';
import { IndexedDbArtifactBackend } from '../../../packages/artifacts/src/indexeddb.ts';
import { RunController, type ControlledRunResult, type RunHandle } from '../../../packages/runner/src/run-controller.ts';
import { createR0NativeRun, r0Contracts, sha256, type NativeLog, type NativeView, type R0NativeRun } from './r0-native.ts';
import { r1Contracts } from './r1-contracts.ts';
import { AutomationFault, automationCopy, type AutomationMethod } from './automation.ts';
import { WorkbenchAutomation, type AutomationSubmission } from './workbench-automation.ts';
import { hostMethods, limits as automationLimits } from './automation-profile.mjs';
import { tutorialStudy, tutorialStructure } from '../../web/src/tutorial.ts';
import type { R1Workbench, R1WorkbenchOptions } from './r1-workbench.ts';
import { inspectDataViewerStructureReferences, planDataViewerStructureReference } from '../../../packages/data/src/dataviewer-structure-reference.ts';
import type { SharedMaterialStudySelection } from '../../../packages/data/src/shared-material-study.ts';
import { completeCurrentProjectRead, isRenderedProjectCurrent } from './project-caller-context.ts';
import { inspectTeBi2Te3SourceReferenceCaptures, planTeBi2Te3SourceReferenceCapture,
  type TeBi2Te3CaptureReadback, type TeBi2Te3SourceReferenceCapture, type TeBi2Te3SourceReferenceResult } from '../../../packages/thermoelectric/src/source-reference.ts';
import { inspectSnSeReferenceSelections, planSnSeReferenceSelection, type SnSeReference, type SnSeReferenceReadback } from '../../../packages/thermoelectric/src/snse-project-reference.ts';
import { assertMgoPhaseFormCallerContext, assertMgoRouteCallerContext, type MgoCostWorksheetInput, type MgoRouteCostScenarioComparisonInput } from '../../../packages/data/src/mgo-process-reference.ts';
import type { R1NativeRun, R1View } from './r1-native.ts';
import type { ProjectRun, ProjectState } from '../../../packages/projects/src/store.ts';
import type { R1Imports } from './r1-imports.ts';
import { createProjectResearchPackage, inspectProjectResearchPackageArtifacts, restoreProjectResearchPackageInert, type RetainedRunCapture } from './project-research-package.ts';
import { ResearchPackageError } from '../../../packages/projects/src/research-package.ts';
import { ResearchImportStaging } from './research-import-staging.ts';
import { IndexedDbResearchPackageArchiveBackend, ResearchPackageArchive, ResearchPackageArchiveError } from './import-package-archive.ts';
import { mgoEiaPriceReferenceSaveContextNotice } from './mgo-eia-reference-save.ts';
import { mgoSupplierPriceReferenceSaveContextNotice } from './mgo-supplier-price-reference-save.ts';
export { mgoEiaPriceReferenceSaveContextNotice } from './mgo-eia-reference-save.ts';
export { mgoSupplierPriceReferenceSaveContextNotice } from './mgo-supplier-price-reference-save.ts';
export type WorkbenchView = NativeView | R1View;
export interface WorkbenchOptions { mode: WorkbenchSnapshot['mode']; profile?: 'r0' | 'r1'; r1?: R1WorkbenchOptions; signal?: AbortSignal }
const archiveFailureWarning = 'Native import succeeded, but the original package archive was not retained. Keep the original file.';
const archiveSessionWarning = 'Native import succeeded, but its original package archive is session-only. Keep the original file.';
export const mgoRouteSaveContextNotice = (projectId: string, revision: number, contextChanged: boolean): string | null => contextChanged
  ? `Route save completed in project ${projectId} at revision ${revision}; the active view changed during saving. Reopen that project to inspect the saved route.`
  : null;
export const mgoRouteComparisonSaveContextNotice = (projectId: string, revision: number, contextChanged: boolean): string | null => contextChanged
  ? `Comparison save completed in project ${projectId} at revision ${revision}; the active view changed during saving. Reopen that project to inspect the saved comparison.`
  : null;
export const mgoProcessFlowSaveContextNotice = (projectId: string, revision: number, contextChanged: boolean): string | null => contextChanged
  ? `Process-flow inputs were saved in project ${projectId} at revision ${revision}; the active view changed during saving. Reopen that project to inspect the saved inputs.`
  : null;
function mergeImportWarning(nativeWarning: string | undefined, archiveWarning?: string): string | null {
  if (!archiveWarning) return nativeWarning ?? null;
  if (!nativeWarning) return archiveWarning;
  const prefix = nativeWarning.slice(0, Math.max(0, 511 - archiveWarning.length));
  return (prefix ? prefix + ' ' : '') + archiveWarning;
}

export interface WorkbenchDiagnostic {
  code: string | number; message: string; severity: string; category?: string;
  line?: number; column?: number; rawStack?: string;
}
export interface WorkbenchSnapshot {
  readonly mode: 'monaco' | 'standalone' | 'headless';
  readonly profile?: 'r0' | 'r1';
  readonly ready: boolean; readonly busy: boolean; readonly state: RunState | 'idle';
  readonly source: string; readonly revision: number; readonly runId?: string; readonly sourceHash?: string;
  readonly inputRevision?: number; readonly inputHash?: string;
  readonly runInputRevision?: number; readonly runInputHash?: string;
  readonly diagnostics: readonly WorkbenchDiagnostic[]; readonly artifacts: readonly ArtifactSummary[];
  readonly views: readonly WorkbenchView[]; readonly logs: readonly NativeLog[];
  readonly project?: { readonly id: string; readonly revision: number; readonly durability: 'memory' | 'indexeddb'; readonly unsaved: boolean; readonly warning?: string;
    readonly sourceHash: string; readonly inputHash: string; readonly packs: readonly { readonly id: string; readonly version: string; readonly manifestSHA256: string }[];
    readonly sharedMaterialStudies: readonly JsonRecord[]; readonly sharedMaterialStudyIssues: readonly JsonRecord[];
    readonly mgoProcessRouteReferences: readonly JsonRecord[]; readonly mgoProcessCostWorksheets: readonly JsonRecord[]; readonly mgoProcessCostWorksheetForms: readonly JsonRecord[]; readonly mgoProcessCostSubtotalSummaries: readonly JsonRecord[]; readonly mgoProcessScenarioSummaries: readonly JsonRecord[]; readonly mgoProcessEiaPriceReferences: readonly JsonRecord[]; readonly mgoProcessEiaPriceReferenceIssues: readonly JsonRecord[]; readonly mgoProcessSupplierPriceReferences: readonly JsonRecord[]; readonly mgoProcessSupplierPriceReferenceIssues: readonly JsonRecord[]; readonly mgoProcessRouteCostComparisons: readonly JsonRecord[]; readonly mgoProcessRouteCostComparisonSummaries: readonly JsonRecord[]; readonly mgoProcessRouteCostComparisonIssues: readonly JsonRecord[]; readonly mgoProcessCostIssues: readonly JsonRecord[];
    readonly mgoProcessPhaseFormObservations: readonly JsonRecord[]; readonly mgoProcessPhaseFormIssues: readonly JsonRecord[];
    readonly mgoProcessFlowInputs: readonly JsonRecord[]; readonly mgoProcessFlowInputIssues: readonly JsonRecord[];
    readonly studyProcessReferenceLinks: readonly JsonRecord[]; readonly studyProcessReferenceLinkIssues: readonly JsonRecord[];
    readonly transportSourceObservations: readonly JsonRecord[]; readonly transportSourceObservationIssues: readonly JsonRecord[];
    readonly externalStructureReferences: readonly JsonRecord[]; readonly externalStructureReferenceIssues: readonly JsonRecord[] };
  readonly durability: 'memory' | 'indexeddb'; readonly error?: string;
}
export async function createWorkbenchSession(options: WorkbenchOptions): Promise<WorkbenchSession> {
  if (options.profile !== undefined && options.profile !== 'r0' && options.profile !== 'r1') throw new TypeError('Unknown native workbench profile');
  let r1: R1Workbench | undefined;
  if (options.profile === 'r1') {
    if (!options.r1) throw new Error('Explicit native R1 environment/project options required');
    const { createR1Workbench } = await import('./r1-workbench.ts');
    r1 = await createR1Workbench(options.r1, options.signal ?? new AbortController().signal);
  }
  let backend: ArtifactBackend;
  try { backend = new IndexedDbArtifactBackend(); await backend.get('storage-availability-probe'); }
  catch { backend = new MemoryArtifactBackend(); }
  let archive: ResearchPackageArchive | undefined;
  let archiveBackend: IndexedDbResearchPackageArchiveBackend | undefined;
  try {
    if (r1?.state.durability === 'indexeddb') {
      try {
        archiveBackend = new IndexedDbResearchPackageArchiveBackend();
        await archiveBackend.get('archive-startup-probe');
        archive = new ResearchPackageArchive(archiveBackend, sha256);
      } catch {
        await archiveBackend?.close().catch(() => {}); archiveBackend = undefined;
      }
    }
    if (options.signal?.aborted) throw new Error('Workbench startup cancelled');
    return new WorkbenchSession(options.mode, backend, await sha256(JSON.stringify(tutorialStructure)),
      await sha256('{"type":"object","additionalProperties":false}'), r1, archive);
  } catch (error) { await archive?.close().catch(() => {}); await archiveBackend?.close().catch(() => {});
    await r1?.close(); if (backend instanceof IndexedDbArtifactBackend) await backend.close(); throw error; }
}

/** Shared UI/headless orchestration. Guest code never receives this object. */
export class WorkbenchSession {
  #snapshot: WorkbenchSnapshot;
  #listeners = new Set<(snapshot: WorkbenchSnapshot) => void>();
  #controller: RunController; #store: ArtifactStore; #backend: ArtifactBackend;
  #compiler?: CompilerService; #compilerPending?: Promise<CompilerService>;
  #compilerStartup?: AbortController;
  #acquiredCampaignOwner = new AcquiredCampaignSession();
  #container?: HTMLElement; #editorAbort = new AbortController(); #disposed = false;
  #native = new Map<string, R0NativeRun | R1NativeRun>(); #inspectable = new Set<string>();
  #catalogHash: string; #schemaHash: string; #latestResult?: ControlledRunResult;
  #preparing?: string;
  #r1?: R1Workbench; #runTail: Promise<void> = Promise.resolve(); #tasks = new Set<Promise<unknown>>(); #disposeTask?: Promise<void>;
  #automation: WorkbenchAutomation;
  #archive?: ResearchPackageArchive;
  #exports = new Map<string, ArtifactSummary>();
  #exportPending = 0;
  #imports?: R1Imports; #importsPending?: Promise<R1Imports>;
  #researchImportStaging?: ResearchImportStaging;
  #importsRecords?: string; #evidenceTail: Promise<unknown> = Promise.resolve();
  constructor(mode: WorkbenchSnapshot['mode'], backend: ArtifactBackend, catalogHash: string, schemaHash: string,
    r1?: R1Workbench, archive?: ResearchPackageArchive) {
    if (!['monaco', 'standalone', 'headless'].includes(mode)) throw new TypeError('Unknown editor mode');
    this.#backend = backend; this.#catalogHash = catalogHash; this.#schemaHash = schemaHash; this.#r1 = r1; this.#archive = archive;
    if (r1) this.#researchImportStaging = new ResearchImportStaging(text => r1.environment.services.hashText(text),
      async (text, newProjectId, signal) => {
        const document = r1.project.document;
        const restored = await restoreProjectResearchPackageInert(r1.project.store, text,
          { newProjectId, packs: document.packs, input: document.input, signal }, value => r1.environment.services.hashText(value),
          r1.environment.replayIdentityInventory);
        const state = restored.state;
        let archiveWarning: string | undefined;
        const latest = state.project.revisions.at(-1), revisionHash = latest?.hash;
        if (!this.#archive || state.project.id !== newProjectId || state.durability !== 'indexeddb'
          || state.unsaved || typeof revisionHash !== 'string') {
          archiveWarning = archiveFailureWarning;
        } else {
          try {
            const saved = await this.#archive.saveImported({ projectId: state.project.id, revisionHash, text });
            archiveWarning = saved ? this.#archive.durability === 'memory' ? archiveSessionWarning : undefined : archiveFailureWarning;
          } catch { archiveWarning = archiveFailureWarning; }
        }
        return { projectId: state.project.id, revision: state.project.revision, imported: true, executed: false,
          activeProjectUnchanged: true, replayPerformed: false, scientificQualification: 'not-assessed',
          replayBlockers: restored.replayBlockers, missingDependencyCount: restored.missingDependencies.length,
          durability: state.durability, unsaved: state.unsaved, warning: mergeImportWarning(state.warning, archiveWarning) };
      }, () => crypto.randomUUID(), () => Date.now());
    this.#snapshot = { mode, ready: mode === 'headless', busy: false, state: 'idle', source: tutorialStudy,
      revision: 1, diagnostics: [], artifacts: [], views: [], logs: [], durability: backend.durability,
      ...(r1 ? { profile: 'r1' as const, source: r1.project.document.source.source, revision: r1.project.document.source.revision, artifacts: r1.restoredArtifacts, project: this.#projectState(r1.state) } : {}) };
    this.#store = new ArtifactStore({ projectId: r1?.state.project.id ?? 'project:r0-local', backend, validators,
      authorizeSelection: metadata => this.#inspectable.has(metadata.summary.id) || Boolean(this.#r1?.authorize(metadata)) });
    this.#controller = new RunController({
      validate: context => {
        if (this.#r1) { this.#native.set(context.run.runId, this.#r1.native({ runId: context.run.runId, source: context.run.source, input: context.run.input,
          budget: context.run.budget, signal: context.signal, store: this.#store, emitLog: entry => context.emit('log', entry),
          presentation: context.run.mode })); return; }
        if (Object.keys(context.run.input.inputs).length) throw new Error('R0 accepts only its static empty input schema');
        this.#native.set(context.run.runId, createR0NativeRun({ runId: context.run.runId, source: context.run.source,
          budget: context.run.budget, signal: context.signal, catalogHash: this.#catalogHash, store: this.#store,
          emitLog: entry => context.emit('log', entry) }));
      },
      createCompiler: context => this.#ensureCompiler(context.signal),
      runtimeOptions: context => ({
        createWorker: () => this.#r1 ? new Worker(new URL('./r1-runtime.worker.ts', import.meta.url), { type: 'module' }) : new Worker(new URL('./r0-runtime.worker.ts', import.meta.url), { type: 'module' }),
        brokerFactory: ({ capabilityToken }) => {
          const native = this.#native.get(context.run.runId); if (!native) throw new Error('Missing native run binding');
          return native.createBroker(capabilityToken);
        },
      }),
      finalize: async context => {
        const native = this.#native.get(context.run.runId);
        return native ? { artifacts: await native.finish(context.terminalState) } : undefined;
      },
      onEvent: event => {
        this.#automation?.event(event);
        if (event.runId !== this.#snapshot.runId || this.#disposed) return;
        if (event.type === 'state' && event.payload && typeof event.payload === 'object' && 'state' in event.payload)
          this.#update({ state: event.payload.state as RunState });
      },
    });
    const input: InputSnapshot = r1?.input ?? { revision: 1, schemaId: 'inputs:r0-empty', schemaVersion: '1.0.0',
      schemaHash, inputs: {}, hash: '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a' };
    this.#snapshot = { ...this.#snapshot, inputRevision: input.revision, inputHash: input.hash };
    const registry = this.#r1 ? r1Contracts.registry : r0Contracts.registry;
    this.#automation = new WorkbenchAutomation({
      enabled: Boolean(r1),
      identity: {
        releaseId: r1?.identity.releaseId ?? 'local:r0-unversioned',
        sourceCommit: r1?.identity.sourceCommit ?? 'local-unversioned',
        sdkVersion: r1?.identity.sdkVersion ?? 'unpublished-r0',
        runtimeVersion: r1?.identity.runtimeVersion ?? 'r0-local-profile', compilerVersion: '5.9.3',
        bindings: [
          { id: input.schemaId, kind: 'schema', version: input.schemaVersion, hash: input.schemaHash },
          ...(r1?.project.document.packs.map(pack => ({ id: pack.id, kind: 'catalogue' as const,
            version: pack.version, hash: pack.manifestSHA256 })) ?? []),
        ],
        registry: { ...registry, methods: registry.methods.map(method => ({ ...method,
          availability: r1 && method.surface === 'host' && hostMethods.includes(method.name) ? 'implemented' : method.availability })) },
      },
      source: () => ({ documentId: r1?.project.document.source.documentId ?? 'document:research',
        revision: this.#snapshot.revision, source: this.#snapshot.source }),
      replaceSource: (expected, source) => {
        if (this.#snapshot.revision !== expected) throw new AutomationFault('REVISION_CONFLICT', 'Source changed before the atomic replacement.',
          { sourceRevision: this.#snapshot.revision, inputRevision: this.#automation.input.revision });
        if (this.#snapshot.revision >= Number.MAX_SAFE_INTEGER) throw new AutomationFault('RESOURCE_LIMIT', 'Source revision capacity reached.');
        this.setSource(source);
      },
      validateInputs: inputs => {
        try {
          if (r1) r1.validateInputs(inputs);
          else if (Object.keys(inputs).length) throw new Error('R0 requires empty inputs');
        } catch { throw new AutomationFault('VALIDATION_FAILED', 'Inputs failed the approved schema or native economic domain validation.'); }
      },
      inputChanged: next => this.#update({ inputRevision: next.revision, inputHash: next.hash }),
      hash: sha256,
      reserve: runId => { this.#preparing = runId; this.#update({ runId, busy: true, state: 'queued', diagnostics: [], error: undefined }); },
      preparationRejected: runId => {
        if (this.#preparing === runId) this.#preparing = undefined;
        if (this.#snapshot.runId === runId) this.#update({ busy: false, state: 'failed', error: 'Immutable submission preparation failed.' });
      },
      start: submission => this.#startCaptured(submission),
      cancel: async runId => {
        if (this.#preparing === runId) { this.#preparing = undefined; this.#automation.fail(runId, 'CANCELLED', 'Queued run was cancelled.');
          if (this.#snapshot.runId === runId) this.#update({ busy: false, state: 'cancelled' }); }
        if (this.#controller.activeRunId === runId) await this.#controller.stop();
      },
      compile: async source => {
        if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before validation.');
        // The selected adapter owns a module-global compiler resource. Compile
        // the immutable snapshot through that owner; validation never disposes
        // an editor-owned adapter. The automation validation lock blocks runs.
        const compiler = await this.#ensureCompiler(this.#editorAbort.signal);
        return compiler.compile(source, { signal: this.#editorAbort.signal });
      },
      readArtifact: async request => {
        const artifacts = this.#exports.has(request.runId) ? [this.#exports.get(request.runId)!] : this.#automation.ledger.get(request.runId).artifacts;
        if (!artifacts.some(artifact => artifact.id === request.artifactId)) throw new AutomationFault('ARTIFACT_NOT_FOUND', 'Artifact is not retained for this run.');
        const selection = await this.#store.select(request.artifactId), metadata = this.#store.inspect(selection);
        if (metadata.format === 'json') {
          const chunk = this.#store.readChunk(selection, { offset: request.offset, limit: request.limit });
          return { artifactId: request.artifactId, runId: request.runId, offset: chunk.offset, limit: request.limit,
            total: chunk.total, rows: [{ format: 'json-text', encoding: 'utf-16', text: chunk.text, nextOffset: chunk.nextOffset }],
            truncated: chunk.truncated };
        }
        const page = this.#store.read(selection, { offset: request.offset, limit: request.limit });
        return { artifactId: request.artifactId, runId: request.runId, offset: page.offset, limit: page.limit,
          total: page.total, rows: page.rows, truncated: page.truncated };
      },
      artifacts: runId => this.#exports.has(runId) ? [this.#exports.get(runId)!] : this.#automation.ledger.get(runId).artifacts,
      exportProject: () => this.#stageProjectExport(),
      readSharedMaterialStudy: request => this.readSharedMaterialStudy(request.projectId, request.expectedRevision, request.bindingSHA256),
      readSharedStudyConditionalCost: request => this.readSharedStudyConditionalCost(request),
      compareNistSeebeckReference: request => this.compareNistSeebeckReference(request),
      readLiuDetectorResponse: request => this.readLiuDetectorResponse(request),
      startAcquiredChainACampaignSession: (request, signal) => this.#declaredChainOperation(async () => this.#acquiredCampaignOwner.start(request, signal)),
      resumeAcquiredChainACampaignSession: (request, signal) => this.#declaredChainOperation(async () => this.#acquiredCampaignOwner.resume(request, signal)),
      getAcquiredChainACampaignSession: (request) => this.#declaredChainOperation(async () => this.#acquiredCampaignOwner.status()),
      closeAcquiredChainACampaignSession: (request) => this.#declaredChainOperation(async () => this.#acquiredCampaignOwner.close()),
      runAcquiredChainACampaign: (request, signal) => this.#declaredChainOperation(() => runDeclaredAcquiredChainACampaign(request, signal)),
      inspectAcquiredChainACampaignProject: (request, signal) => this.#declaredChainOperation(() => inspectDeclaredAcquiredChainACampaignProject(request, signal)),
      runPublicChainE: request => this.runPublicChainE(request),
      inspectPublicChainEProject: request => this.inspectPublicChainEProject(request),
      runChainE: request => this.runChainE(request),
      inspectChainEProject: request => this.inspectChainEProject(request),
      runChainAGraph: (request, signal) => this.runChainAGraph(request, signal),
      inspectChainAGraphProject: request => this.inspectChainAGraphProject(request),
      runSyntheticCeramic: request => this.runSyntheticCeramic(request),
      runSyntheticThermal: request => this.runSyntheticThermal(request),
      runSyntheticZT: request => this.runSyntheticZT(request),
      runSyntheticSLME: request => this.runSyntheticSLME(request),
      inspectSyntheticCeramicProject: request => this.inspectSyntheticCeramicProject(request),
      inspectSyntheticThermalProject: request => this.inspectSyntheticThermalProject(request),
      inspectSyntheticZTProject: request => this.inspectSyntheticZTProject(request),
      inspectSyntheticSLMEProject: request => this.inspectSyntheticSLMEProject(request),
      runChainA: request => this.runChainA(request),
      inspectChainAProject: request => this.inspectChainAProject(request),
      runAcquiredChainD: request => this.runAcquiredChainD(request),
      inspectAcquiredChainDProject: request => this.inspectAcquiredChainDProject(request),
      compareChainF: request => this.compareChainF(request),
      inspectChainFComparison: request => this.inspectChainFComparison(request),
      runChainF: request => this.runChainF(request),
      inspectChainFProject: request => this.inspectChainFProject(request),
      runChainD: request => this.runChainD(request),
      inspectChainDProject: request => this.inspectChainDProject(request),
      exportResearchPackage: () => this.#stageResearchPackageExport(),
      stageImport: request => this.stageImport(request),
      writeImportChunk: request => this.writeImportChunk(request),
      importResearchPackage: request => this.importResearchPackage(request),
      readImportArchive: request => this.readImportArchive(request),
      readImportArtifactEvidence: request => this.readImportArtifactEvidence(request),
      importProject: data => {
        if (!this.#r1) throw new AutomationFault('UNAVAILABLE', 'An active R1 project is required.');
        return this.#track(this.#r1.importInert(automationCopy(data)).catch(() => {
          throw new AutomationFault('VALIDATION_FAILED', 'Portable project failed native project validation.');
        }));
      },
      registerHypothesis: request => this.#evidenceCall(native => native.registerHypothesis(request.registration, request.expectedProjectRevision)),
      importScientificRecord: request => this.#evidenceCall(native => native.importScientificRecord(request.text, request.expectedProjectRevision)),
      listImportedEvidence: request => this.#evidenceCall(native => native.listImportedEvidence(request)),
      compareExperiment: request => this.#evidenceCall(native => native.compareExperiment(request)),
      exportResult: request => this.#stageResultExport(request),
    }, input);
  }
  get snapshot(): WorkbenchSnapshot { return this.#snapshot; }
  get latestResult(): ControlledRunResult | undefined { return this.#latestResult; }
  automation(method: AutomationMethod, request: JsonRecord, signal?: AbortSignal): Promise<unknown> {
    if (this.#disposed) throw new AutomationFault('CANCELLED', 'Session is disposed.');
    return this.#track(this.#automation.dispatch(method, request, signal));
  }
  #projectState(state: ProjectState): NonNullable<WorkbenchSnapshot['project']> {
    const saved = state.project.revisions[state.project.revisions.length - 1].document;
    return { id: state.project.id, revision: state.project.revision, durability: state.durability, unsaved: state.unsaved,
      sourceHash: saved.source.hash, inputHash: saved.input.hash, packs: saved.packs.map(pack => ({ ...pack })),
      sharedMaterialStudies: this.#r1?.sharedMaterialStudyReadback.records ?? [],
      sharedMaterialStudyIssues: this.#r1?.sharedMaterialStudyReadback.issues ?? [],
      mgoProcessRouteReferences: this.#r1?.mgoProcessReadback.routes ?? [],
      mgoProcessCostWorksheets: this.#r1?.mgoProcessReadback.worksheets ?? [],
      mgoProcessCostWorksheetForms: this.#r1?.mgoProcessReadback.worksheetForms ?? [],
      mgoProcessCostSubtotalSummaries: this.#r1?.mgoProcessReadback.subtotalSummaries ?? [],
      mgoProcessScenarioSummaries: this.#r1?.mgoProcessReadback.scenarioSummaries ?? [],
      mgoProcessEiaPriceReferences: this.#r1?.mgoProcessReadback.eiaPriceReferences ?? [],
      mgoProcessEiaPriceReferenceIssues: this.#r1?.mgoProcessReadback.eiaPriceReferenceIssues ?? [],
      mgoProcessSupplierPriceReferences: this.#r1?.mgoProcessReadback.supplierPriceReferences ?? [],
      mgoProcessSupplierPriceReferenceIssues: this.#r1?.mgoProcessReadback.supplierPriceReferenceIssues ?? [],
      mgoProcessRouteCostComparisons: this.#r1?.mgoProcessReadback.routeCostComparisons ?? [],
      mgoProcessRouteCostComparisonSummaries: this.#r1?.mgoProcessReadback.routeCostComparisonSummaries ?? [],
      mgoProcessRouteCostComparisonIssues: this.#r1?.mgoProcessReadback.routeCostComparisonIssues ?? [],
      mgoProcessCostIssues: this.#r1?.mgoProcessReadback.issues ?? [],
      mgoProcessPhaseFormObservations: this.#r1?.mgoProcessReadback.phaseFormObservations ?? [],
      mgoProcessPhaseFormIssues: this.#r1?.mgoProcessReadback.phaseFormIssues ?? [],
      mgoProcessFlowInputs: this.#r1?.mgoProcessReadback.processFlowInputs ?? [],
      mgoProcessFlowInputIssues: this.#r1?.mgoProcessReadback.processFlowInputIssues ?? [],
      studyProcessReferenceLinks: this.#r1?.studyProcessLinkReadback.links ?? [],
      studyProcessReferenceLinkIssues: this.#r1?.studyProcessLinkReadback.issues ?? [],
      transportSourceObservations: this.#r1?.transportSourceObservationReadback.observations ?? [],
      transportSourceObservationIssues: this.#r1?.transportSourceObservationReadback.issues ?? [],
      externalStructureReferences: this.#r1?.externalStructureReadback.references ?? [],
      externalStructureReferenceIssues: this.#r1?.externalStructureReadback.issues ?? [],
      ...(state.warning ? { warning: state.warning } : {}) };
  }
  #syncProject(): void { if (this.#r1) this.#update({ project: this.#projectState(this.#r1.state) }); }
  listSharedMaterialStudyChoices(): Promise<readonly JsonRecord[]> {
    if (this.#disposed || !this.#r1) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    return this.#track(this.#r1.listSharedMaterialStudyChoices());
  }
  readSharedMaterialStudy(projectId: string, expectedRevision: number, bindingSHA256: string): Promise<JsonRecord> {
    const active = this.#r1;
    if (this.#disposed || !active) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    const current = () => !this.#disposed && this.#r1 === active
      && isRenderedProjectCurrent(projectId, expectedRevision, active.state.project.id, active.state.project.revision);
    return this.#track(completeCurrentProjectRead(current,
      () => active.readSharedMaterialStudy(projectId, expectedRevision, bindingSHA256), () => {}));
  }
  readSharedStudyConditionalCost(request: import('../../../packages/contracts/generated/dtos.js').SharedStudyCostReadRequest): Promise<JsonRecord> {
    const active = this.#r1;
    if (this.#disposed || !active) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    const current = () => !this.#disposed && this.#r1 === active
      && isRenderedProjectCurrent(request.projectId, request.expectedRevision, active.state.project.id, active.state.project.revision);
    return this.#track(completeCurrentProjectRead(current, () => active.readSharedStudyConditionalCost(request), () => {}));
  }
  readLiuDetectorResponse(request: import('../../../packages/contracts/generated/dtos.js').LiuDetectorResponseReadRequest): Promise<JsonRecord> {
    const active = this.#r1;
    if (this.#disposed || !active) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    const current = () => !this.#disposed && this.#r1 === active
      && isRenderedProjectCurrent(request.projectId, request.expectedRevision, active.state.project.id, active.state.project.revision);
    return this.#track(completeCurrentProjectRead(current, () => active.readLiuDetectorResponse(request), () => {}));
  }
  #declaredChainOperation(work: () => Promise<unknown>): Promise<JsonRecord> {
    const active = this.#r1;
    if (this.#disposed || !active) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    return this.#track(completeCurrentProjectRead(() => !this.#disposed && this.#r1 === active, async () => {
      const result = await work();
      return JSON.parse(JSON.stringify(result)) as JsonRecord;
    }, () => {}));
  }
  runPublicChainE(request: import('../../../packages/chains/src/chain-e-public-sdk-service.ts').PublicChainERequest): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => runDeclaredPublicChainE(request));
  }
  inspectPublicChainEProject(request: { project: string }): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => inspectDeclaredPublicChainEProject(request));
  }
  runChainE(request: import('../../../packages/contracts/generated/dtos.js').ChainEFixtureRequest): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => runDeclaredChainE(request));
  }
  inspectChainEProject(request: import('../../../packages/contracts/generated/dtos.js').ChainEProjectInspectRequest): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => inspectDeclaredChainEProject(request));
  }
  runChainAGraph(request: ChainAGraphRequest, signal?: AbortSignal): Promise<JsonRecord> {
    const active = this.#r1;
    return this.#declaredChainOperation(() => active!.runChainAGraph(request, signal));
  }
  inspectChainAGraphProject(request: ChainAGraphProjectInspectRequest): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => inspectDeclaredChainAGraphProject(request));
  }
  runSyntheticCeramic(request: SyntheticCeramicRequest): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => runDeclaredSyntheticCeramic(request));
  }
  runSyntheticThermal(request: SyntheticThermalRequest): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => runDeclaredSyntheticThermal(request));
  }
  runSyntheticZT(request: SyntheticZTRequest): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => runDeclaredSyntheticZT(request));
  }
  runSyntheticSLME(request: SyntheticSLMERequest): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => runDeclaredSyntheticSLME(request));
  }
  inspectSyntheticCeramicProject(request: SyntheticCeramicProjectInspectRequest): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => inspectDeclaredSyntheticCeramicProject(request));
  }
  inspectSyntheticThermalProject(request: SyntheticThermalProjectInspectRequest): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => inspectDeclaredSyntheticThermalProject(request));
  }
  inspectSyntheticZTProject(request: SyntheticZTProjectInspectRequest): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => inspectDeclaredSyntheticZTProject(request));
  }
  inspectSyntheticSLMEProject(request: SyntheticSLMEProjectInspectRequest): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => inspectDeclaredSyntheticSLMEProject(request));
  }
  runChainA(request: import('../../../packages/contracts/generated/dtos.js').ChainARequest): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => runDeclaredChainA(request));
  }
  inspectChainAProject(request: import('../../../packages/contracts/generated/dtos.js').ChainAProjectInspectRequest): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => inspectDeclaredChainAProject(request));
  }
  runAcquiredChainD(request: import('../../../packages/chains/src/chain-comparison-sdk-service.ts').AcquiredChainDRequest): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => runDeclaredAcquiredChainD(request));
  }
  inspectAcquiredChainDProject(request: { project: string }): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => inspectDeclaredAcquiredChainDProject(request));
  }
  compareChainF(request: import('../../../packages/chains/src/chain-f-comparison.ts').ChainFComparisonRequest): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => compareDeclaredChainFBounded(request, this.#r1!.environment.services.catalogues));
  }
  inspectChainFComparison(request: { project: string }): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => inspectDeclaredChainFComparisonBounded(request));
  }
  runChainF(request: import('../../../packages/contracts/generated/dtos.js').ChainFRequest): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => runDeclaredChainF(request, this.#r1!.environment.services.catalogues));
  }
  inspectChainFProject(request: import('../../../packages/contracts/generated/dtos.js').ChainFProjectInspectRequest): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => inspectDeclaredChainFProject(request));
  }
  runChainD(request: import('../../../packages/contracts/generated/dtos.js').ChainDFixtureRequest): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => runDeclaredChainD(request));
  }
  inspectChainDProject(request: import('../../../packages/contracts/generated/dtos.js').ChainDProjectInspectRequest): Promise<JsonRecord> {
    return this.#declaredChainOperation(() => inspectDeclaredChainDProject(request));
  }
  compareNistSeebeckReference(request: import('../../../packages/contracts/generated/dtos.js').NistSeebeckComparisonReadRequest): Promise<JsonRecord> {
    const active = this.#r1;
    if (this.#disposed || !active) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    const current = () => !this.#disposed && this.#r1 === active
      && isRenderedProjectCurrent(request.projectId, request.expectedRevision, active.state.project.id, active.state.project.revision);
    return this.#track(completeCurrentProjectRead(current, () => active.compareNistSeebeckReference(request), () => {}));
  }
  readSharedMaterialStudyStructure(projectId: string, expectedRevision: number, bindingSHA256: string): Promise<Structure> {
    const active = this.#r1;
    if (this.#disposed || !active) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    const current = () => !this.#disposed && this.#r1 === active
      && isRenderedProjectCurrent(projectId, expectedRevision, active.state.project.id, active.state.project.revision);
    return this.#track(completeCurrentProjectRead(current,
      () => active.readSharedMaterialStudyStructure(projectId, expectedRevision, bindingSHA256), () => this.#syncProject()));
  }
  searchExternalPeriodicStructures(query: string, projectId: string, expectedRevision: number, signal: AbortSignal): Promise<JsonRecord> {
    if (this.#disposed || !this.#r1) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before searching external structure records.');
    return this.#track(this.#r1.searchExternalPeriodicStructures(query, projectId, expectedRevision, signal));
  }
  loadExternalPeriodicStructure(searchId: string, recordId: string, projectId: string, expectedRevision: number, signal: AbortSignal): Promise<JsonRecord> {
    if (this.#disposed || !this.#r1) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before loading an external structure record.');
    return this.#track(this.#r1.loadExternalPeriodicStructure(searchId, recordId, projectId, expectedRevision, signal));
  }
  saveExternalPeriodicStructureReference(captureId: string, projectId: string, expectedRevision: number): Promise<{ record: JsonRecord; projectId: string; revision: number; durability: 'memory' | 'indexeddb'; created: boolean }> {
    if (this.#disposed || !this.#r1) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before retaining an external structure reference.');
    if (this.#r1.state.project.id !== projectId || this.#r1.state.project.revision !== expectedRevision) throw new AutomationFault('REVISION_CONFLICT', 'Active project changed before retaining the external structure reference.');
    return this.#track((async () => {
      const saved = await this.#r1!.saveExternalPeriodicStructureReference(captureId, projectId, expectedRevision);
      this.#syncProject();
      return { record: saved.record, projectId: saved.state.project.id, revision: saved.state.project.revision,
        durability: saved.state.durability, created: saved.created };
    })());
  }
  saveSharedMaterialStudy(selection: SharedMaterialStudySelection, renderedProjectId: string, renderedProjectRevision: number): Promise<{ record: JsonRecord; projectId: string; revision: number; revisionHash: string; durability: 'memory' | 'indexeddb'; created: boolean }> {
    if (this.#disposed || !this.#r1) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before saving a source-bound study.');
    const activeR1 = this.#r1;
    if (!isRenderedProjectCurrent(renderedProjectId, renderedProjectRevision, activeR1.state.project.id, activeR1.state.project.revision)) {
      throw new AutomationFault('REVISION_CONFLICT', 'The rendered project revision is stale or different. No save was started.');
    }
    return this.#track((async () => {
      const saved = await activeR1.saveSharedMaterialStudy(selection, renderedProjectRevision);
      this.#syncProject();
      const revision = saved.state.project.revisions.at(-1)!;
      return { record: saved.record, projectId: saved.state.project.id, revision: saved.state.project.revision,
        revisionHash: revision.hash, durability: saved.state.durability, created: saved.created };
    })());
  }
  saveMgoLiteratureRouteReference(input: MgoCostWorksheetInput, rationale: string, renderedProjectId: string,
    renderedProjectRevision: number): Promise<{ route: JsonRecord; worksheet: JsonRecord; projectId: string; revision: number; revisionHash: string; durability: 'memory' | 'indexeddb'; created: boolean; contextNotice: string | null }> {
    const activeR1 = this.#r1;
    if (this.#disposed || !activeR1) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before saving route evidence.');
    assertMgoRouteCallerContext(renderedProjectId, renderedProjectRevision, activeR1.state.project.id, activeR1.state.project.revision);
    const ensureActive = () => {
      if (this.#disposed || this.#r1 !== activeR1 || this.#snapshot.project?.id !== renderedProjectId) {
        throw new AutomationFault('REVISION_CONFLICT', 'The rendered MgO route selection is no longer active; no route was saved.');
      }
    };
    return this.#track((async () => {
      ensureActive();
      const saved = await activeR1.saveMgoLiteratureRouteReference(input, rationale, renderedProjectId, renderedProjectRevision, ensureActive);
      const contextChanged = this.#disposed || this.#r1 !== activeR1 || this.#snapshot.project?.id !== renderedProjectId;
      if (!contextChanged) this.#syncProject();
      const revision = saved.state.project.revisions.at(-1)!;
      return { route: saved.route, worksheet: saved.worksheet, projectId: saved.state.project.id, revision: saved.state.project.revision,
        revisionHash: revision.hash, durability: saved.state.durability, created: saved.created,
        contextNotice: mgoRouteSaveContextNotice(saved.state.project.id, saved.state.project.revision, contextChanged) };
    })());
  }
  saveMgoDolomiteLiteratureRouteReference(renderedProjectId: string, renderedProjectRevision: number): Promise<{ route: JsonRecord; projectId: string; revision: number; revisionHash: string; durability: 'memory' | 'indexeddb'; created: boolean; contextNotice: string | null }> {
    const activeR1 = this.#r1;
    if (this.#disposed || !activeR1) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before saving route evidence.');
    assertMgoRouteCallerContext(renderedProjectId, renderedProjectRevision, activeR1.state.project.id, activeR1.state.project.revision);
    const ensureActive = () => {
      if (this.#disposed || this.#r1 !== activeR1 || this.#snapshot.project?.id !== renderedProjectId) {
        throw new AutomationFault('REVISION_CONFLICT', 'The rendered MgO route selection is no longer active; no route was saved.');
      }
    };
    return this.#track((async () => {
      ensureActive();
      const saved = await activeR1.saveMgoDolomiteLiteratureRouteReference(renderedProjectId, renderedProjectRevision, ensureActive);
      const contextChanged = this.#disposed || this.#r1 !== activeR1 || this.#snapshot.project?.id !== renderedProjectId;
      if (!contextChanged) this.#syncProject();
      const revision = saved.state.project.revisions.at(-1)!;
      return { route: saved.route, projectId: saved.state.project.id, revision: saved.state.project.revision,
        revisionHash: revision.hash, durability: saved.state.durability, created: saved.created,
        contextNotice: mgoRouteSaveContextNotice(saved.state.project.id, saved.state.project.revision, contextChanged) };
    })());
  }
  saveMgoRouteCostScenarioComparison(input: MgoRouteCostScenarioComparisonInput, renderedProjectId: string, renderedProjectRevision: number): Promise<{
    comparison: JsonRecord; projectId: string; revision: number; revisionHash: string; durability: 'memory' | 'indexeddb'; created: boolean; contextNotice: string | null;
  }> {
    const activeR1 = this.#r1;
    if (this.#disposed || !activeR1) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before saving route comparison assumptions.');
    assertMgoRouteCallerContext(renderedProjectId, renderedProjectRevision, activeR1.state.project.id, activeR1.state.project.revision);
    const ensureActive = () => {
      if (this.#disposed || this.#r1 !== activeR1 || this.#snapshot.project?.id !== renderedProjectId) {
        throw new AutomationFault('REVISION_CONFLICT', 'The rendered route comparison is no longer active; no comparison was saved.');
      }
    };
    return this.#track((async () => {
      ensureActive();
      const saved = await activeR1.saveMgoRouteCostScenarioComparison(input, renderedProjectId, renderedProjectRevision, ensureActive);
      const contextChanged = this.#disposed || this.#r1 !== activeR1 || this.#snapshot.project?.id !== renderedProjectId;
      if (!contextChanged) this.#syncProject();
      const revision = saved.state.project.revisions.at(-1)!;
      return { comparison: saved.comparison, projectId: saved.state.project.id, revision: saved.state.project.revision,
        revisionHash: revision.hash, durability: saved.state.durability, created: saved.created,
        contextNotice: mgoRouteComparisonSaveContextNotice(saved.state.project.id, saved.state.project.revision, contextChanged) };
    })());
  }
  saveMgoEiaIndustrialPriceReference(renderedProjectId: string, renderedProjectRevision: number, referenceId?: string): Promise<{ reference: JsonRecord; projectId: string; revision: number; revisionHash: string; durability: 'memory' | 'indexeddb'; created: boolean; contextNotice: string | null }> {
    const activeR1 = this.#r1;
    if (this.#disposed || !activeR1) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before saving the source-price reference.');
    assertMgoRouteCallerContext(renderedProjectId, renderedProjectRevision, activeR1.state.project.id, activeR1.state.project.revision);
    const ensureActive = () => {
      if (this.#disposed || this.#r1 !== activeR1 || this.#snapshot.project?.id !== renderedProjectId) {
        throw new AutomationFault('REVISION_CONFLICT', 'The rendered source-price reference action is no longer active.');
      }
    };
    return this.#track((async () => {
      ensureActive();
      const saved = await activeR1.saveMgoEiaIndustrialPriceReference(renderedProjectId, renderedProjectRevision, ensureActive, referenceId);
      const contextChanged = this.#disposed || this.#r1 !== activeR1 || this.#snapshot.project?.id !== renderedProjectId;
      if (!contextChanged) this.#syncProject();
      const revision = saved.state.project.revisions.at(-1)!;
      return { reference: saved.reference, projectId: saved.state.project.id, revision: saved.state.project.revision,
        revisionHash: revision.hash, durability: saved.state.durability, created: saved.created,
        contextNotice: mgoEiaPriceReferenceSaveContextNotice(saved.state.project.id, saved.state.project.revision, contextChanged) };
    })());
  }
  saveMgoSupplierCataloguePriceReference(renderedProjectId: string, renderedProjectRevision: number): Promise<{ reference: JsonRecord; projectId: string; revision: number; revisionHash: string; durability: 'memory' | 'indexeddb'; created: boolean; contextNotice: string | null }> {
    const activeR1 = this.#r1;
    if (this.#disposed || !activeR1) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before saving the supplier catalogue reference.');
    assertMgoRouteCallerContext(renderedProjectId, renderedProjectRevision, activeR1.state.project.id, activeR1.state.project.revision);
    const ensureActive = () => {
      if (this.#disposed || this.#r1 !== activeR1 || this.#snapshot.project?.id !== renderedProjectId) {
        throw new AutomationFault('REVISION_CONFLICT', 'The rendered supplier-reference action is no longer active.');
      }
    };
    return this.#track((async () => {
      ensureActive();
      const saved = await activeR1.saveMgoSupplierCataloguePriceReference(renderedProjectId, renderedProjectRevision, ensureActive);
      const contextChanged = this.#disposed || this.#r1 !== activeR1 || this.#snapshot.project?.id !== renderedProjectId;
      if (!contextChanged) this.#syncProject();
      const revision = saved.state.project.revisions.at(-1)!;
      return { reference: saved.reference, projectId: saved.state.project.id, revision: saved.state.project.revision,
        revisionHash: revision.hash, durability: saved.state.durability, created: saved.created,
        contextNotice: mgoSupplierPriceReferenceSaveContextNotice(saved.state.project.id, saved.state.project.revision, contextChanged) };
    })());
  }
  saveMgoProcessFlowInputs(draft: unknown, routeId: string, routeBindingSHA256: string, renderedProjectId: string,
    renderedProjectRevision: number): Promise<{ record: JsonRecord; projectId: string; revision: number; revisionHash: string; durability: 'memory' | 'indexeddb'; created: boolean; contextNotice: string | null }> {
    const activeR1 = this.#r1;
    if (this.#disposed || !activeR1) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before saving process-flow inputs.');
    assertMgoRouteCallerContext(renderedProjectId, renderedProjectRevision, activeR1.state.project.id, activeR1.state.project.revision);
    const ensureActive = () => {
      if (this.#disposed || this.#r1 !== activeR1 || this.#snapshot.project?.id !== renderedProjectId) {
        throw new AutomationFault('REVISION_CONFLICT', 'The rendered process-flow input action is no longer active; no input was saved.');
      }
    };
    return this.#track((async () => {
      ensureActive();
      const saved = await activeR1.saveMgoProcessFlowInputs(draft, routeId, routeBindingSHA256, renderedProjectId, renderedProjectRevision, ensureActive);
      const contextChanged = this.#disposed || this.#r1 !== activeR1 || this.#snapshot.project?.id !== renderedProjectId;
      if (!contextChanged) this.#syncProject();
      const revision = saved.state.project.revisions.at(-1)!;
      return { record: saved.record, projectId: saved.state.project.id, revision: saved.state.project.revision,
        revisionHash: revision.hash, durability: saved.state.durability, created: saved.created,
        contextNotice: mgoProcessFlowSaveContextNotice(saved.state.project.id, saved.state.project.revision, contextChanged) };
    })());
  }
  assessMgoProcessFlowInputs(inputId: string, routeId: string, routeBindingSHA256: string, renderedProjectId: string,
    renderedProjectRevision: number): Promise<{ record: JsonRecord; result: JsonRecord; projectId: string; revision: number }> {
    const activeR1 = this.#r1;
    if (this.#disposed || !activeR1) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before assessing saved process-flow inputs.');
    assertMgoRouteCallerContext(renderedProjectId, renderedProjectRevision, activeR1.state.project.id, activeR1.state.project.revision);
    const ensureActive = () => {
      if (this.#disposed || this.#r1 !== activeR1 || this.#snapshot.project?.id !== renderedProjectId) {
        throw new AutomationFault('REVISION_CONFLICT', 'The selected process-flow assessment is no longer active; its transient result was withheld.');
      }
    };
    return this.#track((async () => {
      ensureActive();
      const assessed = await activeR1.assessMgoProcessFlowInputs(inputId, routeId, routeBindingSHA256, renderedProjectId, renderedProjectRevision, ensureActive);
      ensureActive();
      return assessed;
    })());
  }
  saveMgoPhaseFormObservation(renderedProjectId: string, renderedProjectRevision: number, routeBindingSHA256: string): Promise<{ observation: JsonRecord; projectId: string; revision: number; revisionHash: string; durability: 'memory' | 'indexeddb'; created: boolean }> {
    if (this.#disposed || !this.#r1) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before saving phase/form documentation.');
    const activeProject = this.#r1.state.project;
    assertMgoPhaseFormCallerContext(renderedProjectId, renderedProjectRevision, activeProject.id, activeProject.revision);
    return this.#track((async () => {
      const saved = await this.#r1!.saveMgoPhaseFormObservation(renderedProjectId, renderedProjectRevision, routeBindingSHA256);
      this.#syncProject();
      const revision = saved.state.project.revisions.at(-1)!;
      return { observation: saved.observation, projectId: saved.state.project.id, revision: saved.state.project.revision,
        revisionHash: revision.hash, durability: saved.state.durability, created: saved.created };
    })());
  }
  saveStudyProcessReferenceLink(studyBindingSHA256: string, worksheetId: string, renderedProjectId: string, renderedProjectRevision: number): Promise<{ link: JsonRecord; projectId: string; revision: number; revisionHash: string; durability: 'memory' | 'indexeddb'; created: boolean }> {
    if (this.#disposed || !this.#r1) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before saving a documentary reference link.');
    const activeR1 = this.#r1;
    if (!isRenderedProjectCurrent(renderedProjectId, renderedProjectRevision, activeR1.state.project.id, activeR1.state.project.revision)) {
      throw new AutomationFault('REVISION_CONFLICT', 'The rendered project revision is stale or different. No save was started.');
    }
    return this.#track((async () => {
      const saved = await activeR1.saveStudyProcessReferenceLink(studyBindingSHA256, worksheetId, renderedProjectRevision);
      this.#syncProject();
      const revision = saved.state.project.revisions.at(-1)!;
      return { link: saved.link, projectId: saved.state.project.id, revision: saved.state.project.revision,
        revisionHash: revision.hash, durability: saved.state.durability, created: saved.created };
    })());
  }
  saveTransportSourceObservation(): Promise<{ record: JsonRecord; projectId: string; revision: number; revisionHash: string; durability: 'memory' | 'indexeddb'; created: boolean }> {
    if (this.#disposed || !this.#r1) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before saving a documentary source observation.');
    const expectedRevision = this.#r1.state.project.revision;
    return this.#track((async () => {
      const saved = await this.#r1!.saveTransportSourceObservation(expectedRevision);
      this.#syncProject();
      const revision = saved.state.project.revisions.at(-1)!;
      return { record: saved.record, projectId: saved.state.project.id, revision: saved.state.project.revision,
        revisionHash: revision.hash, durability: saved.state.durability, created: saved.created };
    })());
  }
  inspectDataViewerStructureImports(projectId: string, expectedRevision: number) {
    const active = this.#r1;
    if (this.#disposed || !active) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    const task = this.#evidenceTail.then(async () => {
      const current = () => !this.#disposed && this.#r1 === active && this.#snapshot.project?.id === projectId
        && this.#snapshot.project.revision === expectedRevision && active.state.project.id === projectId
        && active.state.project.revision === expectedRevision;
      if (!current()) throw new AutomationFault('REVISION_CONFLICT', 'Project changed before file-reference inspection.');
      const result = await inspectDataViewerStructureReferences(active.project.document.authoredRecords, sha256);
      if (!current()) throw new AutomationFault('REVISION_CONFLICT', 'Project changed during file-reference inspection.');
      return result;
    });
    this.#evidenceTail = task.then(() => undefined, () => undefined);
    return this.#track(task);
  }
  saveDataViewerStructureImport(rawText: string, projectId: string, expectedRevision: number) {
    const active = this.#r1;
    if (this.#disposed || !active) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before importing a file.');
    const task = this.#evidenceTail.then(async () => {
      const current = () => !this.#disposed && this.#r1 === active && this.#snapshot.project?.id === projectId
        && this.#snapshot.project.revision === expectedRevision && active.state.project.id === projectId
        && active.state.project.revision === expectedRevision;
      const check = () => {
        if (!current()) throw new AutomationFault('REVISION_CONFLICT', 'Project changed before file import.');
        if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before importing a file.');
      };
      check();
      const plan = await planDataViewerStructureReference(active.project.document.authoredRecords, projectId, expectedRevision,
        new Date().toISOString(), rawText, sha256);
      check();
      const appended = await active.project.appendAuthoredRecords(expectedRevision, plan.created ? [plan.record] : [])
        .finally(() => { if (!this.#disposed && this.#r1 === active) this.#syncProject(); });
      const revision = expectedRevision + (plan.created ? 1 : 0);
      if (this.#disposed || this.#r1 !== active || this.#snapshot.project?.id !== projectId || this.#snapshot.project.revision !== revision
        || active.state.project.id !== projectId || active.state.project.revision !== revision || appended.state.project.revision !== revision) {
        throw new AutomationFault('REVISION_CONFLICT', 'Project changed during file import; reopen before retrying.');
      }
      return { revision, created: plan.created, accepted: appended.accepted };
    });
    this.#evidenceTail = task.then(() => undefined, () => undefined);
    return this.#track(task);
  }
  inspectSnSeReference(reference: SnSeReference, projectId: string, expectedRevision: number): Promise<SnSeReferenceReadback> {
    const active = this.#r1;
    if (this.#disposed || !active) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before inspecting a source reference.');
    const task = this.#evidenceTail.then(async () => {
      const assertContext = () => {
        if (this.#disposed || this.#r1 !== active || this.#snapshot.project?.id !== projectId || active.state.project.id !== projectId
          || this.#snapshot.project.revision !== expectedRevision || active.state.project.revision !== expectedRevision) {
          throw new AutomationFault('REVISION_CONFLICT', 'Project changed before source-reference inspection.');
        }
        if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before inspecting a source reference.');
      };
      assertContext();
      const readback = await inspectSnSeReferenceSelections(active.project.document.authoredRecords, reference);
      assertContext();
      return readback;
    });
    this.#evidenceTail = task.then(() => undefined, () => undefined);
    return this.#track(task);
  }
  saveSnSeReference(reference: SnSeReference, projectId: string, expectedRevision: number): Promise<{
    readonly revision: number; readonly created: boolean; readonly accepted: 'durable' | 'unsaved-memory'; readonly readback: SnSeReferenceReadback;
  }> {
    const active = this.#r1;
    if (this.#disposed || !active) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before saving a source reference.');
    const task = this.#evidenceTail.then(async () => {
      const assertContext = () => {
        if (this.#disposed || this.#r1 !== active || this.#snapshot.project?.id !== projectId || active.state.project.id !== projectId
          || this.#snapshot.project.revision !== expectedRevision || active.state.project.revision !== expectedRevision) {
          throw new AutomationFault('REVISION_CONFLICT', 'Project changed before source-reference selection; no record was appended.');
        }
        if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before saving a source reference.');
      };
      assertContext();
      const plan = await planSnSeReferenceSelection(active.project.document.authoredRecords, reference);
      assertContext();
      if (plan.action === 'conflict') throw new AutomationFault('REVISION_CONFLICT', 'An altered or ambiguous source selection was preserved.');
      const appended = await active.project.appendAuthoredRecords(expectedRevision, plan.action === 'append' ? [plan.capture as unknown as JsonRecord] : [])
        .finally(() => { if (!this.#disposed && this.#r1 === active) this.#syncProject(); });
      if (this.#disposed || this.#r1 !== active || active.state.project.id !== projectId || appended.state.project.id !== projectId) {
        throw new AutomationFault('REVISION_CONFLICT', 'Project changed during selection; reopen the project before retrying.');
      }
      this.#syncProject();
      const readback = await inspectSnSeReferenceSelections(active.project.document.authoredRecords, reference);
      const revision = expectedRevision + (plan.action === 'append' ? 1 : 0);
      if (this.#disposed || this.#r1 !== active || this.#snapshot.project?.id !== projectId || this.#snapshot.project.revision !== revision
        || active.state.project.revision !== revision || appended.state.project.revision !== revision) {
        throw new AutomationFault('REVISION_CONFLICT', 'Project changed during selection; reopen the project before retrying.');
      }
      if (readback.status !== 'current') throw new AutomationFault('VALIDATION_FAILED', 'Saved source selection did not pass readback; saved records were preserved.');
      return { revision, created: plan.action === 'append', accepted: appended.accepted, readback };
    });
    this.#evidenceTail = task.then(() => undefined, () => undefined);
    return this.#track(task);
  }
  inspectTeBi2Te3SourceReferenceCapture(projectId: string, expectedRevision: number): Promise<TeBi2Te3CaptureReadback> {
    const active = this.#r1;
    if (this.#disposed || !active) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before inspecting a saved source reference.');
    const task = this.#evidenceTail.then(async () => {
      const assertContext = () => {
        if (this.#disposed || this.#r1 !== active || this.#snapshot.project?.id !== projectId || active.state.project.id !== projectId
          || this.#snapshot.project.revision !== expectedRevision || active.state.project.revision !== expectedRevision) {
          throw new AutomationFault('REVISION_CONFLICT', 'Project changed before source-reference inspection; reopen the card and retry.');
        }
        if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before inspecting a saved source reference.');
      };
      assertContext();
      const readback = await inspectTeBi2Te3SourceReferenceCaptures(active.project.document.authoredRecords);
      assertContext();
      return readback;
    });
    this.#evidenceTail = task.then(() => undefined, () => undefined);
    return this.#track(task);
  }
  saveTeBi2Te3SourceReferenceCapture(result: TeBi2Te3SourceReferenceResult, projectId: string, expectedRevision: number): Promise<{
    readonly projectId: string; readonly revision: number; readonly durability: 'memory' | 'indexeddb'; readonly created: boolean;
    readonly accepted: 'durable' | 'unsaved-memory'; readonly readback: TeBi2Te3CaptureReadback;
  }> {
    const active = this.#r1;
    if (this.#disposed || !active) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before saving a source reference.');
    const task = this.#evidenceTail.then(async () => {
      const assertContext = () => {
        if (this.#disposed || this.#r1 !== active || this.#snapshot.project?.id !== projectId || active.state.project.id !== projectId
          || this.#snapshot.project.revision !== expectedRevision || active.state.project.revision !== expectedRevision) {
          throw new AutomationFault('REVISION_CONFLICT', 'Project changed before source-reference capture; no record was appended.');
        }
        if (this.#snapshot.busy) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for the active run before saving a source reference.');
      };
      assertContext();
      const plan = await planTeBi2Te3SourceReferenceCapture(active.project.document.authoredRecords, result);
      assertContext();
      if (plan.action === 'already-present') {
        return { projectId, revision: active.state.project.revision, durability: active.state.durability,
          created: false, accepted: active.state.unsaved ? 'unsaved-memory' as const : 'durable' as const, readback: plan.readback };
      }
      if (plan.action !== 'append') throw new AutomationFault('REVISION_CONFLICT',
        'A source-reference capture already exists or needs review; its saved bytes were preserved.');
      assertContext();
      const appended = await active.project.appendAuthoredRecords(expectedRevision, [plan.capture as unknown as JsonRecord])
        .finally(() => {
          // The project session refreshes its state on a CAS conflict. Publish that
          // metadata only while this is still the active project.
          if (!this.#disposed && this.#r1 === active) this.#syncProject();
        });
      if (this.#disposed || this.#r1 !== active || active.state.project.id !== projectId || appended.state.project.id !== projectId) {
        throw new AutomationFault('REVISION_CONFLICT', 'Project context changed during source-reference capture; inspect the saved project before retrying.');
      }
      this.#syncProject();
      const after = await inspectTeBi2Te3SourceReferenceCaptures(active.project.document.authoredRecords);
      if (this.#disposed || this.#r1 !== active || this.#snapshot.project?.id !== projectId
        || active.state.project.id !== projectId || this.#snapshot.project.revision !== expectedRevision + 1
        || active.state.project.revision !== expectedRevision + 1 || appended.state.project.revision !== expectedRevision + 1) {
        throw new AutomationFault('REVISION_CONFLICT', 'Source-reference save completed, but the active project changed. Reopen the saved project to inspect it before retrying.');
      }
      if (active.state.project.revision !== expectedRevision + 1 || after.status !== 'current-inputs-result-unverified'
        || after.resultSHA256 !== plan.capture.resultSHA256) {
        throw new AutomationFault('VALIDATION_FAILED', 'Source-reference capture did not pass its project readback; saved records were preserved.');
      }
      return { projectId, revision: appended.state.project.revision, durability: appended.state.durability,
        created: true, accepted: appended.accepted, readback: after };
    });
    this.#evidenceTail = task.then(() => undefined, () => undefined);
    return this.#track(task);
  }
  async #ensureImports(): Promise<R1Imports> {
    if (this.#disposed || this.#editorAbort.signal.aborted) throw new AutomationFault('CANCELLED', 'Session is disposed.');
    const r1 = this.#r1;
    if (!r1) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    const records = JSON.stringify(r1.project.document.authoredRecords);
    if (this.#imports && this.#importsRecords === records) return this.#imports;
    this.#imports = undefined;
    if (this.#importsPending) return this.#importsPending;
    const pending = import('./r1-imports.ts').then(({ R1Imports }) => R1Imports.open(r1.environment, {
      state: () => r1.state, readArtifact: id => this.readArtifact(id),
      appendAuthoredRecords: (expected, additions) => r1.project.appendAuthoredRecords(expected, additions),
    }, this.#editorAbort.signal));
    this.#importsPending = pending;
    try { this.#imports = await pending; this.#importsRecords = records; return this.#imports; }
    finally { if (this.#importsPending === pending) this.#importsPending = undefined; }
  }
  #evidenceCall(work: (native: R1Imports) => Promise<unknown>): Promise<JsonRecord> {
    const task = this.#evidenceTail.then(async () => {
    try {
      const result = await work(await this.#ensureImports());
      if (this.#r1) this.#importsRecords = JSON.stringify(this.#r1.project.document.authoredRecords);
      return automationCopy(result) as JsonRecord;
    }
    catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : 'INTERNAL_ERROR';
      const field = error && typeof error === 'object' && 'field' in error ? error.field : undefined;
      if (code === 'REVISION_CONFLICT') { this.#imports = undefined; this.#importsRecords = undefined; }
      if (['VALIDATION_FAILED', 'RESOURCE_LIMIT', 'REVISION_CONFLICT', 'DEPENDENCY_UNAVAILABLE', 'CANCELLED', 'UNAVAILABLE', 'UNSUPPORTED_CAPABILITY'].includes(String(code))) {
        throw new AutomationFault(code as import('../../../packages/contracts/generated/dtos.js').ProtocolError['code'], 'Scientific evidence operation was rejected.',
          { fieldPath: typeof field === 'string' && /^[A-Za-z0-9_.]{1,100}$/.test(field) ? '/arguments/' + field.replaceAll('.', '/') : '/arguments' });
      }
      throw error;
    } finally { this.#syncProject(); }
    });
    this.#evidenceTail = task.then(() => undefined, () => undefined);
    return task;
  }
  #track<T>(task: Promise<T>): Promise<T> { this.#tasks.add(task); void task.then(() => this.#tasks.delete(task), () => this.#tasks.delete(task)); return task; }
  saveProject(): Promise<void> {
    if (this.#disposed || !this.#r1) throw new Error('An active native R1 project is required');
    const text = this.#snapshot.source, revision = this.#snapshot.revision, r1 = this.#r1,
      documentId = r1.project.document.source.documentId, input = this.#automation.input;
    return this.#track((async () => { await r1.save({ documentId, revision, source: text, hash: await sha256(text) }, input); this.#syncProject(); })());
  }
  exportProject(): Promise<string> {
    if (this.#disposed || !this.#r1) throw new Error('An active native R1 project is required'); const r1 = this.#r1;
    return this.#track((async () => { await this.#runTail; if (this.#disposed) throw new Error('Session disposed'); await this.saveProject(); return r1.project.export(); })());
  }
  async stageImport(request: StageImportRequest): Promise<StageImportResult> {
    return this.#requireResearchImportStaging().stageImport(request);
  }
  async writeImportChunk(request: WriteImportChunkRequest): Promise<WriteImportChunkResult> {
    return this.#requireResearchImportStaging().writeImportChunk(request);
  }
  importResearchPackage(request: ImportResearchPackageRequest): Promise<ImportResearchPackageResult> {
    const staging = this.#requireResearchImportStaging();
    const captured = automationCopy(request) as ImportResearchPackageRequest;
    return this.#track((async () => {
      await this.#runTail;
      if (this.#disposed) throw new AutomationFault('CANCELLED', 'Session is disposed.');
      return staging.importResearchPackage(captured);
    })());
  }
  readImportArchive(request: ReadImportArchiveRequest): Promise<ReadImportArchiveResult> {
    if (this.#disposed) throw new AutomationFault('CANCELLED', 'Session is disposed.');
    const r1 = this.#r1, archive = this.#archive;
    if (!r1 || !archive) throw new AutomationFault('UNAVAILABLE', 'Imported package archive is unavailable.');
    const captured = automationCopy(request) as ReadImportArchiveRequest;
    return this.#track((async () => {
      await this.#runTail;
      if (this.#disposed) throw new AutomationFault('CANCELLED', 'Session is disposed.');
      const project = r1.state.project;
      try {
        return await archive.readChunk({ activeProjectId: project.id, revisionHashes: project.revisions.map(row => row.hash),
          offsetUTF16: captured.offsetUTF16, limitUTF16: captured.limitUTF16,
          ...(captured.expectedSHA256 !== undefined ? { expectedSHA256: captured.expectedSHA256 } : {}) });
      } catch (error) {
        if (error instanceof ResearchPackageArchiveError) {
          const code = error.code === 'INTEGRITY_MISMATCH' ? 'VALIDATION_FAILED' : error.code;
          throw new AutomationFault(code, 'Imported package archive could not be read safely.');
        }
        throw new AutomationFault('UNAVAILABLE', 'Imported package archive could not be read safely.');
      }
    })());
  }
  readImportArtifactEvidence(request: ReadImportArtifactEvidenceRequest): Promise<ReadImportArtifactEvidenceResult> {
    if (this.#disposed) throw new AutomationFault('CANCELLED', 'Session is disposed.');
    const r1 = this.#r1, archive = this.#archive;
    if (!r1 || !archive) throw new AutomationFault('UNAVAILABLE', 'Imported package archive is unavailable.');
    const captured = automationCopy(request) as ReadImportArtifactEvidenceRequest;
    if (!validators.validateReadImportArtifactEvidenceRequest(captured))
      throw new AutomationFault('VALIDATION_FAILED', 'Artifact inspection requires a valid selector and archive hash.');
    return this.#track((async () => {
      await this.#runTail;
      if (this.#disposed) throw new AutomationFault('CANCELLED', 'Session is disposed.');
      const project = r1.state.project;
      try {
        const text = await archive.readVerifiedText({ activeProjectId: project.id, revisionHashes: project.revisions.map(row => row.hash) });
        const hash = await r1.environment.services.hashText(text);
        if (hash !== captured.expectedSHA256) throw new AutomationFault('REVISION_CONFLICT', 'Imported archive identity changed.');
        const inspected = await inspectProjectResearchPackageArtifacts(text, r1.project.store.services, value => r1.environment.services.hashText(value));
        const evidence = inspected.artifacts.retained.find(item => item.runId === captured.artifact.runId
          && item.summary.id === captured.artifact.artifactId);
        if (!evidence) throw new AutomationFault('UNAVAILABLE', 'The requested artifact payload was not included.');
        const current = r1.state.project;
        if (this.#disposed || current.id !== project.id || current.revisions.at(-1)?.hash !== project.revisions.at(-1)?.hash)
          throw new AutomationFault('REVISION_CONFLICT', 'Active project changed during archive inspection.');
        const body = JSON.stringify(evidence), offset = captured.offsetUTF16;
        if (offset > body.length || offset > 0 && /[\uDC00-\uDFFF]/.test(body.charAt(offset)))
          throw new AutomationFault('VALIDATION_FAILED', 'Invalid evidence offset.');
        let end = Math.min(body.length, offset + captured.limitUTF16);
        if (end < body.length && end > offset && /[\uD800-\uDBFF]/.test(body.charAt(end - 1))) end--;
        if (end === offset && end < body.length) throw new AutomationFault('VALIDATION_FAILED', 'Invalid evidence chunk boundary.');
        return { projectId: project.id, packageId: inspected.manifest.packageId, sha256: hash,
          bytes: new TextEncoder().encode(text).length, totalUTF16: body.length, offsetUTF16: offset,
          nextOffsetUTF16: end, text: body.slice(offset, end), complete: end === body.length,
          trust: 'inert-user-data' as const, artifact: captured.artifact };
      } catch (error) {
        if (error instanceof AutomationFault) throw error;
        if (error instanceof ResearchPackageError)
          throw new AutomationFault(error.code === 'RESOURCE_LIMIT' ? 'RESOURCE_LIMIT' : 'VALIDATION_FAILED', 'Imported package evidence could not be verified.');
        if (error instanceof ResearchPackageArchiveError) {
          const code = error.code === 'INTEGRITY_MISMATCH' ? 'VALIDATION_FAILED' : error.code;
          throw new AutomationFault(code, 'Imported package archive could not be read safely.');
        }
        throw new AutomationFault('UNAVAILABLE', 'Imported package archive could not be read safely.');
      }
    })());
  }
  #requireResearchImportStaging(): ResearchImportStaging {
    if (this.#disposed) throw new AutomationFault('CANCELLED', 'Session is disposed.');
    if (!this.#r1 || !this.#researchImportStaging) throw new AutomationFault('UNAVAILABLE', 'An active R1 project is required.');
    return this.#researchImportStaging;
  }
  async #stageResearchPackageExport(): Promise<ArtifactSummary> {
    const r1 = this.#r1;
    if (this.#disposed) throw new AutomationFault('CANCELLED', 'Session is disposed.');
    if (!r1) throw new AutomationFault('UNAVAILABLE', 'An active R1 project is required.');
    if (this.#exports.size + this.#exportPending >= automationLimits.stagedExports) throw new AutomationFault('RESOURCE_LIMIT', 'Staged export capacity reached; prior exports are retained.');
    this.#exportPending++;
    try {
      await this.#runTail;
      if (this.#disposed) throw new AutomationFault('CANCELLED', 'Session is disposed.');
      await this.saveProject();
      const signal = this.#editorAbort.signal;
      const project = r1.state.project, archive = this.#archive;
      const readArchive = archive ? () => archive.readVerifiedText({ activeProjectId: project.id,
        revisionHashes: project.revisions.map(row => row.hash) }) : undefined;
      const synthetic = await r1.environment.captureSyntheticPack(r1.project.document.packs, signal, readArchive);
      if (this.#disposed || this.#r1 !== r1 || signal.aborted) throw new AutomationFault('CANCELLED', 'Session is disposed or changed.');
      const captureBudget = { artifactBytes: 0, eventBytes: 0 };
      const packaged = await createProjectResearchPackage(r1.project.store, r1.state.project.id, {
        packageId: 'research-package:' + crypto.randomUUID(), createdAt: new Date(Date.now()).toISOString(),
        producer: { id: 'crystal-developer', version: r1.identity.sourceCommit }, runtime: null, dependencyInventory: 'unknown'
      }, text => r1.environment.services.hashText(text), run => this.#captureRetainedRun(run, captureBudget),
      synthetic.status === 'included' ? [synthetic.bundle] : []);
      const bytes = new TextEncoder().encode(packaged.text).length;
      if (bytes > automationLimits.stagedExportBytes) throw new AutomationFault('RESOURCE_LIMIT', 'Research package exceeds the bounded staged-export size.');
      let value: unknown;
      try { value = JSON.parse(packaged.text); } catch { throw new AutomationFault('VALIDATION_FAILED', 'Generated research package is invalid.'); }
      if (!validators.validateJsonValue(value)) throw new AutomationFault('VALIDATION_FAILED', 'Generated research package is invalid.');
      const sourceEntry = packaged.manifest.entries.find(entry => entry.id === 'entry:source-snapshot' && entry.kind === 'source'
        && entry.availability === 'included');
      if (!sourceEntry || typeof sourceEntry.data !== 'string') throw new AutomationFault('VALIDATION_FAILED', 'Research package lacks its exact source snapshot.');
      const source: unknown = JSON.parse(sourceEntry.data);
      if (!validators.validateSourceSnapshot(source)) throw new AutomationFault('VALIDATION_FAILED', 'Research package lacks its exact source snapshot.');
      const staged = this.#store.openRun({ runId: 'export:' + crypto.randomUUID(), source,
        provenance: { origin: 'user_input', extraction: 'direct_record', review: 'validated_schema', phaseMatch: 'unresolved',
          sources: [], methodId: 'project:research-package-export', methodVersion: '1.0.0', inputIds: [source.documentId],
          limitations: ['Inert research package; imported source is never executed.', 'Only hash-verified retained artifacts and bounded live event pages may be included; missing or over-budget evidence remains unavailable.', 'Runtime body and rights are not included or assessed.', 'Dependency inventory is unknown; scientific qualification is not assessed.',
            ...(synthetic.status === 'unavailable' ? ['The synthetic pack payload could not be verified and remains unavailable.'] : [])] },
        signal: this.#editorAbort.signal });
      let finished = false;
      try {
        const artifact = await staged.commit({ kind: 'project', name: 'research-package.json', value: value as JsonValue });
        await staged.finish('succeeded'); finished = true;
        this.#inspectable.add(artifact.id);
        const metadata = this.#store.inspect(await this.#store.select(artifact.id));
        this.#exports.set(artifact.runId, metadata.summary);
        return metadata.summary;
      } finally { if (!finished) await staged.finish('failed').catch(() => {}); }
    } finally { this.#exportPending--; }
  }
  async #stageProjectExport(): Promise<ArtifactSummary> {
    if (!this.#r1) throw new AutomationFault('UNAVAILABLE', 'An active R1 project is required.');
    if (this.#exports.size + this.#exportPending >= automationLimits.stagedExports) throw new AutomationFault('RESOURCE_LIMIT', 'Staged export capacity reached; prior exports are retained.');
    this.#exportPending++;
    try {
      const text = await this.exportProject();
      if (new TextEncoder().encode(text).length > automationLimits.stagedExportBytes) {
        throw new AutomationFault('RESOURCE_LIMIT', 'Project exceeds the staged in-page export bound.');
      }
      const portable: unknown = JSON.parse(text);
      if (!validators.validateJsonRecord(portable) || !Array.isArray(portable.revisions)) throw new AutomationFault('VALIDATION_FAILED', 'Native project export lacks revisions.');
      const latest = portable.revisions.at(-1);
      if (!latest || typeof latest !== 'object' || Array.isArray(latest) || !latest.document
        || typeof latest.document !== 'object' || Array.isArray(latest.document)
        || !validators.validateSourceSnapshot(latest.document.source)) throw new AutomationFault('VALIDATION_FAILED', 'Native project export lacks its exact source snapshot.');
      const source = latest.document.source;
      // ArtifactStore canonicalizes object keys. Keep the exact portable JSON
      // inside a string so its existing ordered revision/run/input hashes survive.
      const transfer = { format: 'crystal-project-text', version: 1, encoding: 'utf-8', text,
        sha256: await sha256(text), bytes: new TextEncoder().encode(text).length };
      const staged = this.#store.openRun({ runId: 'export:' + crypto.randomUUID(), source,
        provenance: { origin: 'user_input', extraction: 'direct_record', review: 'validated_schema', phaseMatch: 'unresolved',
          sources: [], methodId: 'project:portable-export', methodVersion: '1.0.0', inputIds: [source.documentId],
          limitations: ['Inert portable project snapshot; export does not execute imported source.'] },
        signal: this.#editorAbort.signal });
      const artifact = await staged.commit({ kind: 'project', name: 'project.json', value: transfer });
      await staged.finish('succeeded');
      // Authorization begins only after this native staging operation committed.
      this.#inspectable.add(artifact.id);
      const metadata = this.#store.inspect(await this.#store.select(artifact.id));
      this.#exports.set(artifact.runId, metadata.summary);
      return metadata.summary;
    } finally { this.#exportPending--; }
  }
  async #stageResultExport(request: import('../../../packages/contracts/generated/dtos.js').ExportResultRequest): Promise<ArtifactSummary> {
    const r1 = this.#r1;
    if (!r1) throw new AutomationFault('UNAVAILABLE', 'An active native R1 project is required.');
    if (this.#exports.size + this.#exportPending >= automationLimits.stagedExports) throw new AutomationFault('RESOURCE_LIMIT', 'Staged export capacity reached; prior exports are retained.');
    this.#exportPending++;
    try {
      // Finalization must complete before the immutable saved run becomes exportable.
      await this.#runTail;
      if (this.#disposed) throw new AutomationFault('CANCELLED', 'Session is disposed.');
      const run = r1.state.project.runs.find(run => run.runId === request.runId);
      if (!run) throw new AutomationFault('RUN_NOT_FOUND', 'The run is not saved in the active project.');
      const { prepareResultExport } = await import('./result-export.ts');
      let events: JsonRecord = { state: 'unavailable', scope: 'historical-saved-run', reason: 'The prior live session event ring was not persisted; saved diagnostics remain in the run manifest.' };
      if (this.#automation.ledger.has(run.runId)) {
        const first = this.#automation.ledger.readEvents({ runId: run.runId, after: 0, limit: automationLimits.eventsPerRun });
        const pages = [first];
        if (first.truncated === true && typeof first.nextAfter === 'number') pages.push(this.#automation.ledger.readEvents({ runId: run.runId, after: first.nextAfter, limit: automationLimits.eventsPerRun }));
        events = { state: 'available', scope: 'retained-live-session-ring', history: 'Earlier events may be absent; gap and cursor metadata remain explicit.', pages };
      }
      const prepared = await prepareResultExport(request, { store: this.#store, run, identity: r1.identity, hash: sha256, events, signal: this.#editorAbort.signal });
      const staged = this.#store.openRun({ runId: 'export:' + crypto.randomUUID(), source: prepared.source,
        provenance: { origin: 'user_input', extraction: 'direct_record', review: 'validated_schema', phaseMatch: 'unresolved',
          sources: [], methodId: 'results:portable-export', methodVersion: '1.0.0', inputIds: [run.runId],
          limitations: ['Inert saved result transport. CSV is presentation; original JSON remains authoritative.'] }, signal: this.#editorAbort.signal });
      const artifact = await staged.commit({ kind: 'json', name: prepared.name, value: prepared.value });
      await staged.finish('succeeded');
      this.#inspectable.add(artifact.id);
      const metadata = this.#store.inspect(await this.#store.select(artifact.id));
      this.#exports.set(artifact.runId, metadata.summary);
      return metadata.summary;
    } finally { this.#exportPending--; }
  }
  async #captureRetainedRun(run: Readonly<ProjectRun>, budget: { artifactBytes: number; eventBytes: number }): Promise<RetainedRunCapture> {
    const captureBytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length;
    const artifacts: RetainedRunCapture['artifacts'][number][] = [];
    for (const summary of run.artifacts) {
      const unavailable = (reason: 'not-retained' | 'not-accessible' | 'unsupported-format' | 'redacted') =>
        ({ artifactId: summary.id, status: 'unavailable' as const, reason });
      if (summary.runId !== run.runId) { artifacts.push(unavailable('not-accessible')); continue; }
      try {
        const selection = await this.#store.select(summary.id);
        const record = this.#store.selected(selection), payload = record.payload;
        if (record.summary.runId !== run.runId || canonicalJson(record.summary) !== canonicalJson(summary)
          || canonicalJson(payload.source) !== canonicalJson(run.source)) {
          artifacts.push(unavailable('not-accessible')); continue;
        }
        if (payload.format !== 'json' && payload.format !== 'table') { artifacts.push(unavailable('unsupported-format')); continue; }
        const retained = { artifactId: summary.id, status: 'retained' as const, summary: record.summary,
          source: payload.source, format: payload.format, kind: payload.kind, rowType: payload.rowType,
          provenance: payload.provenance, value: payload.value, durability: this.#store.durability };
        const bytes = captureBytes(retained);
        if (bytes > 524_288 - budget.artifactBytes) { artifacts.push(unavailable('not-retained')); continue; }
        budget.artifactBytes += bytes;
        artifacts.push(retained);
      } catch {
        artifacts.push(unavailable('not-accessible'));
      }
    }

    let events: RetainedRunCapture['events'] = { status: 'unavailable', reason: 'not-retained' };
    if (this.#automation.ledger.has(run.runId)) {
      const pages: JsonValue[] = [];
      let after = 0, pageCount = 0;
      try {
        for (;;) {
          const page = this.#automation.ledger.readEvents({ runId: run.runId, after, limit: automationLimits.eventsPerRun });
          pages.push(page as JsonValue); pageCount++;
          const nextAfter = page.nextAfter;
          if (page.truncated !== true || typeof nextAfter !== 'number' || nextAfter <= after || pageCount >= 4) break;
          after = nextAfter;
        }
        const value: JsonValue = { scope: 'retained-live-session-ring', history: 'Earlier events may be absent; gap and cursor metadata remain explicit.', pages };
        const bytes = captureBytes(value);
        const retainedEventBytes = budget.eventBytes + bytes;
        if (bytes <= 524_288 && retainedEventBytes <= 524_288) {
          budget.eventBytes = retainedEventBytes;
          events = { status: 'retained', value };
        } else events = { status: 'unavailable', reason: 'capture-budget' };
      } catch {
        events = { status: 'unavailable', reason: 'not-accessible' };
      }
    }
    return { runId: run.runId, events, artifacts };
  }
  subscribe(listener: (snapshot: WorkbenchSnapshot) => void): () => void {
    this.#listeners.add(listener); listener(this.#snapshot); return () => this.#listeners.delete(listener);
  }
  #update(change: Partial<WorkbenchSnapshot>): void {
    if (this.#disposed) return;
    this.#snapshot = Object.freeze({ ...this.#snapshot, ...change });
    for (const listener of this.#listeners) {
      try { listener(this.#snapshot); } catch { /* UI observers cannot roll back committed state or start duplicate runs. */ }
    }
  }
  setSource(source: string): void {
    if (this.#disposed) throw new Error('Session disposed');
    if (typeof source !== 'string' || new TextEncoder().encode(source).length > 262144) throw new RangeError('Source exceeds256 KiB');
    if (source !== this.#snapshot.source && this.#snapshot.revision >= Number.MAX_SAFE_INTEGER) throw new AutomationFault('RESOURCE_LIMIT', 'Source revision capacity reached.');
    if (this.#compiler && !this.#compiler.disposed && this.#compiler.getSource() !== source) this.#compiler.setEditorSource(source);
    if (source !== this.#snapshot.source) this.#update({ source, revision: this.#snapshot.revision + 1 });
  }
  async bindEditor(container: HTMLElement, onSourceChange?: (source: string) => void): Promise<void> {
    this.#container = container;
    if (onSourceChange) this.subscribe(snapshot => onSourceChange(snapshot.source));
    await this.#ensureCompiler(this.#editorAbort.signal); this.#update({ ready: true });
  }
  async #ensureCompiler(signal: AbortSignal): Promise<CompilerService> {
    if (this.#disposed || signal.aborted) throw Object.assign(new Error('Compiler startup cancelled'), { code: 'COMPILER_CANCELLED' });
    if (this.#compiler && !this.#compiler.disposed) return this.#compiler;
    if (this.#compilerPending) {
      const cancel = () => this.#compilerStartup?.abort(); signal.addEventListener('abort', cancel, { once: true });
      try { return await this.#compilerPending; } finally { signal.removeEventListener('abort', cancel); }
    }
    const startup = new AbortController(), cancel = () => startup.abort(); this.#compilerStartup = startup;
    signal.addEventListener('abort', cancel, { once: true });
    const pending = (async () => {
      const options = { sdkDeclarations, initialSource: this.#snapshot.source, signal: startup.signal,
        onSourceChange: (source: string) => this.setSource(source) };
      if (this.#snapshot.mode === 'monaco') {
        if (!this.#container) throw new Error('Rich editor requires a mounted container');
        const { createMonacoCompilerService } = await import('../../../packages/compiler/src/monaco-adapter.ts');
        return createMonacoCompilerService({ ...options, container: this.#container });
      }
      const { createStandaloneCompilerService } = await import('../../../packages/compiler/src/standalone-adapter.ts');
      return createStandaloneCompilerService({ ...options,
        ...(this.#snapshot.mode === 'standalone' && this.#container ? { container: this.#container } : {}) });
    })();
    this.#compilerPending = pending;
    try {
      const compiler = await pending;
      if (this.#disposed) { compiler.dispose(); throw new Error('Session disposed'); }
      // The fallback document can change while this adapter imports/starts.
      // Its captured initialSource must not replace the current document.
      if (compiler.getSource() !== this.#snapshot.source) compiler.setEditorSource(this.#snapshot.source);
      return this.#compiler = compiler;
    }
    finally { signal.removeEventListener('abort', cancel); if (this.#compilerStartup === startup) this.#compilerStartup = undefined; if (this.#compilerPending === pending) this.#compilerPending = undefined; }
  }
  run(options: { budget?: Partial<RunBudget> } = {}): Promise<void> {
    if (this.#disposed) throw new Error('Session disposed');
    return this.#track(this.#automation.runUI(this.#snapshot.mode === 'headless' ? 'headless' : 'visual', options.budget));
  }
  #startCaptured(submission: AutomationSubmission): Promise<void> {
    const { runId } = submission, previous = this.#runTail;
    if (this.#snapshot.runId === runId) this.#update({ runInputRevision: submission.input.revision, runInputHash: submission.input.hash });
    const task = (async () => {
      await this.#controller.stop(); await previous;
      if (this.#disposed || this.#preparing !== runId || this.#automation.ledger.cancelled(runId)) {
        this.#automation.fail(runId, 'CANCELLED', 'Queued submission was cancelled or superseded.'); return;
      }
      try { await this.#runCaptured(submission); }
      catch (failure) {
        await this.#r1?.project.discardCapture(runId);
        this.#automation.fail(runId, 'INTERNAL_ERROR', 'Run preparation or persistence failed.');
        if (this.#snapshot.runId === runId) this.#update({ busy: false, state: 'failed', error: failure instanceof Error ? failure.message : 'Run preparation/persistence failed' });
      } finally { if (this.#preparing === runId) this.#preparing = undefined; }
    })();
    this.#runTail = task; return this.#track(task);
  }
  async #runCaptured(submission: AutomationSubmission): Promise<void> {
    const { runId, source, input, budget, mode } = submission;
    if (this.#disposed || this.#preparing !== runId || this.#snapshot.runId !== runId) return;
    if (this.#r1) {
      await this.#r1.capture(runId, source, input); this.#syncProject();
      if (this.#disposed || this.#preparing !== runId || this.#snapshot.runId !== runId) {
        await this.#r1.project.discardCapture(runId); this.#automation.fail(runId, 'CANCELLED', 'Queued capture was cancelled or superseded.'); return;
      }
    }
    this.#preparing = undefined;
    this.#update({ sourceHash: source.hash });
    let handle: RunHandle;
    try { handle = this.#controller.submit({ runId, mode, source, input, budget, seed: 1 }); }
    catch (failure) {
      await this.#r1?.project.discardCapture(runId);
      this.#automation.fail(runId, 'VALIDATION_FAILED', 'The immutable run submission was rejected.');
      this.#update({ busy: false, state: 'failed', error: failure instanceof Error ? failure.message : 'Invalid run submission' }); return;
    }
    const result = await handle.completion;
    for (const artifact of result.artifacts) this.#inspectable.add(artifact.id);
    const native = this.#native.get(runId);
    let projectError: string | undefined;
    if (this.#r1) {
      try { await this.#r1.finalize(result, native && 'manifestData' in native ? native : undefined); this.#syncProject(); }
      catch (failure) { projectError = failure instanceof Error ? failure.message : 'Immutable run persistence failed'; await this.#r1.project.discardCapture(runId); }
    }
    this.#native.delete(runId);
    if (this.#snapshot.runId === runId && !this.#disposed) this.#latestResult = result;
    this.#automation.complete(result);
    if (this.#snapshot.runId !== runId || this.#disposed) return;
    const diagnostics: WorkbenchDiagnostic[] = result.compilation?.diagnostics.map(diagnostic => ({
      code: diagnostic.code, category: diagnostic.category, message: diagnostic.message, severity: diagnostic.severity,
      line: diagnostic.start?.line, column: diagnostic.start?.column,
    })) ?? [];
    let runtimeError = result.runtime?.error;
    if (result.failure && (result.failure.code === 'TIMED_OUT' || result.failure.code === 'CANCELLED')) {
      // The controller may cancel its Worker while enforcing a host deadline.
      // Cleanup's CANCELLED result must not replace the actual timeout reason.
      runtimeError = { ...runtimeError, code: result.failure.code, message: result.failure.message,
        category: result.failure.code === 'TIMED_OUT' ? 'resource' : 'runtime' };
    }
    if (runtimeError && result.compilation) {
      // Source-map support is needed only for an actual runtime diagnostic.
      const { mapRuntimeDiagnostic } = await import('../../../packages/compiler/src/runtime-diagnostics.ts');
      const mapped = mapRuntimeDiagnostic(runtimeError, source, result.compilation);
      diagnostics.push({ ...mapped, line: mapped.location?.line, column: mapped.location?.column });
    } else if (result.failure) diagnostics.push({ code: result.failure.code, message: result.failure.message, severity: 'error' });
    for (const outcome of result.runtime?.bridge?.outcomes ?? []) {
      if (!outcome.error || diagnostics.length >= 256) continue;
      diagnostics.push({ code: outcome.error.code, severity: 'warning',
        category: outcome.error.code === 'RESOURCE_LIMIT' ? 'resource' : 'runtime',
        message: ('Capability ' + outcome.method + ': ' + outcome.error.message).slice(0, 4096) });
    }
    if (projectError) diagnostics.push({ code: 'PROJECT_FINALIZATION_FAILED', severity: 'error', category: 'persistence', message: projectError });
    this.#update({ busy: false, state: result.state, artifacts: result.artifacts, views: native?.views() ?? [], logs: native?.logs() ?? [],
      diagnostics, error: projectError, ready: this.#snapshot.mode === 'headless' });
    if (this.#container && !this.#disposed) {
      try { await this.#ensureCompiler(this.#editorAbort.signal); this.#update({ ready: true }); }
      catch (failure) { this.#update({ error: failure instanceof Error ? failure.message : 'Editor restart failed', ready: false }); }
    }
  }
  async stop(): Promise<void> {
    const preparing = this.#preparing; this.#preparing = undefined;
    const tasks = [...this.#tasks];
    await this.#controller.stop();
    await Promise.allSettled(tasks);
    if (preparing && this.#snapshot.runId === preparing) this.#update({ busy: false, state: 'cancelled' });
  }
  async readArtifact(id: string): Promise<{ summary: ArtifactSummary; value: JsonValue; source: SourceSnapshot }> {
    const selection = await this.#store.select(id), metadata = this.#store.inspect(selection);
    const page = this.#store.read(selection, { offset: 0, limit: 1000 });
    if (page.truncated) throw new Error('Artifact exceeds this bounded inspection page');
    return { summary: metadata.summary, source: metadata.source,
      value: metadata.format === 'table' ? page.rows : page.rows[0]?.value ?? null };
  }
  readArtifactPage(id: string, options: { offset: number; limit: number; expectedHash?: string; expectedCount?: number }) {
    if (this.#disposed) throw new Error('Session disposed');
    const request = { ...options };
    return this.#track((async () => {
      const selection = await this.#store.select(id), metadata = this.#store.inspect(selection);
      if (request.expectedHash !== undefined && request.expectedHash !== metadata.summary.hash) throw new Error('Pinned table artifact hash mismatch');
      const page = this.#store.read(selection, { offset: request.offset, limit: request.limit });
      if (request.expectedCount !== undefined && request.expectedCount !== page.total) throw new Error('Pinned table artifact row count mismatch');
      return { summary: metadata.summary, source: metadata.source, rowType: metadata.rowType, format: metadata.format, ...page };
    })());
  }
  dispose(): Promise<void> {
    if (this.#disposeTask) return this.#disposeTask;
    const campaignShutdown = this.#acquiredCampaignOwner.dispose();
    this.#disposed = true; this.#preparing = undefined; this.#editorAbort.abort(); this.#researchImportStaging?.close();
    return this.#disposeTask = (async () => {
      await campaignShutdown;
      await this.#controller.dispose();
      while (this.#tasks.size) await Promise.allSettled([...this.#tasks]);
      await this.#compilerPending?.catch(() => {});
      await this.#importsPending?.catch(() => {});
      await this.#imports?.settled();
      await this.#archive?.close().catch(() => {});
      this.#compiler?.dispose(); this.#listeners.clear();
      try { await this.#r1?.close(); } finally { if (this.#backend instanceof IndexedDbArtifactBackend) await this.#backend.close().catch(() => {}); }
    })();
  }
}
