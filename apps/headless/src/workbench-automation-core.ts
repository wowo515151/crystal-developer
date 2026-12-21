import type * as DTO from '../../../packages/contracts/generated/dtos.js';
import type * as ContractValidators from '../../../packages/contracts/generated/validators.mjs';
import { isContractResourceLimit } from '../../../packages/contracts/src/validation-fault.ts';
import type { ResearchCompilationResult } from '../../../packages/compiler/src/research-policy.ts';
import type { ControlledRunResult } from '../../../packages/runner/src/run-controller.ts';
import { AutomationFault, automationCopy, type AutomationMethod } from './automation-common.ts';
import { createAutomationLedger } from './automation-ledger-core.ts';
import { hostMethods, limits, retention, profileVersion } from './automation-profile.mjs';

export interface AutomationSubmission {
  readonly runId: string;
  readonly source: DTO.SourceSnapshot;
  readonly input: DTO.InputSnapshot;
  readonly budget: DTO.RunBudget;
  readonly mode: 'visual' | 'headless';
}
export interface AutomationHooks {
  readonly enabled: boolean;
  readonly identity: {
    readonly releaseId: string; readonly sourceCommit: string; readonly sdkVersion: string; readonly runtimeVersion: string;
    readonly compilerVersion: string; readonly bindings: readonly DTO.Binding[];
    readonly registry: DTO.JsonRecord;
  };
  source(): Pick<DTO.SourceSnapshot, 'documentId' | 'revision' | 'source'>;
  replaceSource(expected: number, source: string): void;
  inputChanged(input: DTO.InputSnapshot): void;
  validateInputs(inputs: DTO.JsonRecord): void;
  hash(text: string): Promise<string>;
  reserve(runId: string): void;
  preparationRejected(runId: string): void;
  start(submission: AutomationSubmission): Promise<void>;
  cancel(runId: string): Promise<void>;
  compile(source: DTO.SourceSnapshot): Promise<ResearchCompilationResult>;
  readArtifact(request: DTO.ReadArtifactRequest): Promise<DTO.ArtifactPage>;
  artifacts(runId: string): readonly DTO.ArtifactSummary[];
  exportProject(): Promise<DTO.ArtifactSummary>;
  readSharedMaterialStudy?(request: DTO.SharedStudyReadRequest): Promise<DTO.JsonRecord>;
  readSharedStudyConditionalCost?(request: DTO.SharedStudyCostReadRequest): Promise<DTO.JsonRecord>;
  compareNistSeebeckReference?(request: DTO.NistSeebeckComparisonReadRequest): Promise<DTO.JsonRecord>;
  readLiuDetectorResponse?(request: DTO.LiuDetectorResponseReadRequest): Promise<DTO.JsonRecord>;
  startAcquiredChainACampaignSession?(request: import('../../../packages/chains/src/chain-acquired-campaign-sdk-service.ts').AcquiredCampaignRequest, signal?: AbortSignal): Promise<DTO.JsonRecord>;
  resumeAcquiredChainACampaignSession?(request: { reference: import('../../../packages/chains/src/chain-acquired-campaign-session.ts').AcquiredCampaignReference }, signal?: AbortSignal): Promise<DTO.JsonRecord>;
  getAcquiredChainACampaignSession?(request: Record<string, never>): Promise<DTO.JsonRecord>;
  closeAcquiredChainACampaignSession?(request: Record<string, never>): Promise<DTO.JsonRecord>;
  runAcquiredChainACampaign?(request: import('../../../packages/chains/src/chain-acquired-campaign-sdk-service.ts').AcquiredCampaignRequest, signal?: AbortSignal): Promise<DTO.JsonRecord>;
  inspectAcquiredChainACampaignProject?(request: { project: string }, signal?: AbortSignal): Promise<DTO.JsonRecord>;
  runPublicChainE?(request: import('../../../packages/chains/src/chain-e-public-sdk-service.ts').PublicChainERequest): Promise<DTO.JsonRecord>;
  inspectPublicChainEProject?(request: { project: string }): Promise<DTO.JsonRecord>;
  runChainE?(request: DTO.ChainEFixtureRequest): Promise<DTO.JsonRecord>;
  inspectChainEProject?(request: DTO.ChainEProjectInspectRequest): Promise<DTO.JsonRecord>;
  runChainAGraph?(request: import('../../../packages/chains/src/chain-a-graph-service.ts').ChainAGraphRequest, signal?: AbortSignal): Promise<DTO.JsonRecord>;
  inspectChainAGraphProject?(request: import('../../../packages/chains/src/chain-a-graph-service.ts').ChainAGraphProjectInspectRequest): Promise<DTO.JsonRecord>;
  runSyntheticCeramic?(request: import('../../../packages/chains/src/chain-ceramic-service.ts').SyntheticCeramicRequest): Promise<DTO.JsonRecord>;
  runSyntheticThermal?(request: import('../../../packages/chains/src/chain-thermal-service.ts').SyntheticThermalRequest): Promise<DTO.JsonRecord>;
  runSyntheticZT?(request: import('../../../packages/chains/src/chain-zt-service.ts').SyntheticZTRequest): Promise<DTO.JsonRecord>;
  runSyntheticSLME?(request: import('../../../packages/chains/src/chain-slme-service.ts').SyntheticSLMERequest): Promise<DTO.JsonRecord>;
  inspectSyntheticCeramicProject?(request: import('../../../packages/chains/src/chain-ceramic-service.ts').SyntheticCeramicProjectInspectRequest): Promise<DTO.JsonRecord>;
  inspectSyntheticThermalProject?(request: import('../../../packages/chains/src/chain-thermal-service.ts').SyntheticThermalProjectInspectRequest): Promise<DTO.JsonRecord>;
  inspectSyntheticZTProject?(request: import('../../../packages/chains/src/chain-zt-service.ts').SyntheticZTProjectInspectRequest): Promise<DTO.JsonRecord>;
  inspectSyntheticSLMEProject?(request: import('../../../packages/chains/src/chain-slme-service.ts').SyntheticSLMEProjectInspectRequest): Promise<DTO.JsonRecord>;
  runChainA?(request: DTO.ChainARequest): Promise<DTO.JsonRecord>;
  inspectChainAProject?(request: DTO.ChainAProjectInspectRequest): Promise<DTO.JsonRecord>;
  runAcquiredChainD?(request: import('../../../packages/chains/src/chain-comparison-sdk-service.ts').AcquiredChainDRequest): Promise<DTO.JsonRecord>;
  inspectAcquiredChainDProject?(request: { project: string }): Promise<DTO.JsonRecord>;
  compareChainF?(request: import('../../../packages/chains/src/chain-f-comparison.ts').ChainFComparisonRequest): Promise<DTO.JsonRecord>;
  inspectChainFComparison?(request: { project: string }): Promise<DTO.JsonRecord>;
  runChainF?(request: DTO.ChainFRequest): Promise<DTO.JsonRecord>;
  inspectChainFProject?(request: DTO.ChainFProjectInspectRequest): Promise<DTO.JsonRecord>;
  runChainD?(request: DTO.ChainDFixtureRequest): Promise<DTO.JsonRecord>;
  inspectChainDProject?(request: DTO.ChainDProjectInspectRequest): Promise<DTO.JsonRecord>;
  importProject(data: DTO.JsonRecord): Promise<DTO.JsonRecord>;
  exportResearchPackage?(): Promise<DTO.ArtifactSummary>;
  stageImport?(request: DTO.StageImportRequest): Promise<DTO.StageImportResult>;
  writeImportChunk?(request: DTO.WriteImportChunkRequest): Promise<DTO.WriteImportChunkResult>;
  importResearchPackage?(request: DTO.ImportResearchPackageRequest): Promise<DTO.ImportResearchPackageResult>;
  readImportArchive?(request: DTO.ReadImportArchiveRequest): Promise<DTO.ReadImportArchiveResult>;
  readImportArtifactEvidence?(request: DTO.ReadImportArtifactEvidenceRequest): Promise<DTO.ReadImportArtifactEvidenceResult>;
  registerHypothesis?(request: DTO.RegisterHypothesisRequest): Promise<DTO.JsonRecord>;
  importScientificRecord?(request: DTO.ImportScientificRecordRequest): Promise<DTO.JsonRecord>;
  listImportedEvidence?(request: DTO.ListImportedEvidenceRequest): Promise<DTO.JsonRecord>;
  compareExperiment?(request: DTO.CompareExperimentRequest): Promise<DTO.JsonRecord>;
  exportResult?(request: DTO.ExportResultRequest): Promise<DTO.ArtifactSummary>;
}
export function createWorkbenchAutomation(validators: typeof ContractValidators, defaultRunBudget: Readonly<DTO.RunBudget>) {
const AutomationLedger = createAutomationLedger(validators);
function checked<T>(test: (value: unknown) => value is T, value: unknown): T {
  if (!test(value)) {
    if (isContractResourceLimit(test)) throw new AutomationFault('RESOURCE_LIMIT', 'Native contract validation exceeded its work or wire budget.');
    throw new AutomationFault('VALIDATION_FAILED', 'Request failed its generated host contract.');
  }
  return value;
}
class WorkbenchAutomation {
  readonly ledger = new AutomationLedger();
  #hooks: AutomationHooks;
  #input: DTO.InputSnapshot;
  #registryHash: Promise<string>;
  #identity: AutomationHooks['identity'];
  #completion = new Map<string, Promise<void>>();
  #validation = false;
  constructor(hooks: AutomationHooks, input: DTO.InputSnapshot) {
    this.#hooks = hooks;
    this.#identity = automationCopy(hooks.identity);
    this.#input = automationCopy(input, limits.inputBytes);
    this.#registryHash = hooks.hash(JSON.stringify(this.#identity.registry));
  }
  get input(): DTO.InputSnapshot { return automationCopy(this.#input, limits.inputBytes); }
  async source(): Promise<DTO.SourceSnapshot> {
    const source = { ...this.#hooks.source() };
    return { ...source, hash: await this.#hooks.hash(source.source) };
  }
  #revisions(sourceRevision: number, inputRevision: number): void {
    const source = this.#hooks.source();
    if (source.revision !== sourceRevision || this.#input.revision !== inputRevision) {
      throw new AutomationFault('REVISION_CONFLICT', 'Expected revisions do not identify the current document and inputs.',
        { sourceRevision: source.revision, inputRevision: this.#input.revision });
    }
  }
  async #setSource(request: DTO.SetSourceRequest): Promise<DTO.SourceSnapshot> {
    if (request.expectedRevision !== this.#hooks.source().revision) this.#revisions(request.expectedRevision, this.#input.revision);
    if (new TextEncoder().encode(request.source).length > limits.sourceBytes) throw new AutomationFault('RESOURCE_LIMIT', 'Source exceeds the supported byte bound.');
    const hash = await this.#hooks.hash(request.source);
    this.#hooks.replaceSource(request.expectedRevision, request.source);
    return { ...this.#hooks.source(), hash };
  }
  async #setInputs(request: DTO.SetInputsRequest): Promise<DTO.InputSnapshot> {
    const before = this.#input;
    if (request.expectedRevision !== before.revision) this.#revisions(this.#hooks.source().revision, request.expectedRevision);
    const inputs = automationCopy(request.inputs, limits.inputBytes);
    this.#hooks.validateInputs(inputs);
    const hash = await this.#hooks.hash(JSON.stringify(inputs));
    if (this.#input !== before) this.#revisions(this.#hooks.source().revision, request.expectedRevision);
    if (before.revision >= Number.MAX_SAFE_INTEGER) throw new AutomationFault('RESOURCE_LIMIT', 'Input revision capacity reached.');
    const next = { ...before, revision: before.revision + 1, inputs, hash };
    if (!validators.validateInputSnapshot(next)) throw new AutomationFault('VALIDATION_FAILED', 'Replacement input snapshot failed its generated contract.');
    this.#input = automationCopy(next, limits.inputBytes);
    this.#hooks.inputChanged(this.input);
    return this.input;
  }
  #signature(request: DTO.SubmitRunRequest, budget: DTO.RunBudget): string {
    return JSON.stringify({ sourceRevision: request.sourceRevision, inputRevision: request.inputRevision,
      mode: request.mode, campaignId: request.campaignId ?? null, budget, identity: this.#identity });
  }
  submit(request: DTO.SubmitRunRequest, budgetOverrides: Partial<DTO.RunBudget> = {}): Promise<DTO.RunRecord> {
    const budget = { ...defaultRunBudget, artifactBytes: 8388608, ...budgetOverrides };
    checked(validators.validateRunBudget, budget);
    const signature = this.#signature(request, budget);
    const duplicate = this.ledger.lookup(request.idempotencyKey, signature);
    if (duplicate) {
      const current = { ...this.#hooks.source() }, input = this.input;
      return duplicate.then(async original => {
        if (current.revision === request.sourceRevision && await this.#hooks.hash(current.source) !== original.sourceHash
          || input.revision === request.inputRevision && input.hash !== original.inputHash) {
          throw new AutomationFault('IDEMPOTENCY_CONFLICT', 'The original revision now has contradictory snapshot hashes.');
        }
        return this.ledger.get(original.runId);
      });
    }
    if (request.campaignId !== undefined) throw new AutomationFault('UNAVAILABLE', 'Campaign submission is unavailable in R1.');
    if (this.#validation) throw new AutomationFault('RESOURCE_LIMIT', 'Wait for exact-snapshot validation to finish before submitting.');
    this.#revisions(request.sourceRevision, request.inputRevision);
    const captured = { ...this.#hooks.source() }, input = this.input;
    this.#hooks.validateInputs(input.inputs);
    const runId = 'run:' + crypto.randomUUID();
    const pending = this.ledger.reserve(request.idempotencyKey, signature, async () => {
      const [sourceHash, registryHash] = await Promise.all([this.#hooks.hash(captured.source), this.#registryHash]);
      const source = { ...captured, hash: sourceHash };
      const record: DTO.RunRecord = { runId, state: 'queued', mode: request.mode,
        sourceRevision: source.revision, sourceHash, inputRevision: input.revision, inputHash: input.hash,
        releaseId: this.#identity.releaseId, registryHash, sdkVersion: this.#identity.sdkVersion,
        compilerVersion: this.#identity.compilerVersion, runtimeVersion: this.#identity.runtimeVersion,
        bindings: [...this.#identity.bindings], budget, artifacts: [], diagnostics: [] };
      return { record, start: () => {
        const completion = this.#hooks.start({ runId, source, input, budget, mode: request.mode }).catch(() => {
          this.fail(runId, 'INTERNAL_ERROR', 'Run preparation or persistence failed.');
        });
        this.#completion.set(runId, completion);
      } };
    });
    this.#hooks.reserve(runId);
    return pending.catch(error => {
      // Metadata preparation runs before start(). A failed hash/registry/copy
      // must settle the reservation UI without clearing a newer submission.
      this.#hooks.preparationRejected(runId);
      throw error;
    });
  }
  async runUI(mode: 'visual' | 'headless', budget: Partial<DTO.RunBudget> = {}): Promise<void> {
    const record = await this.submit({ sourceRevision: this.#hooks.source().revision, inputRevision: this.#input.revision,
      idempotencyKey: 'ui:' + crypto.randomUUID(), mode }, budget);
    await this.#completion.get(record.runId);
  }
  event(event: DTO.RunEvent): void { this.ledger.event(event); }
  fail(runId: string, code: DTO.ProtocolError['code'], message: string): void {
    if (!this.ledger.has(runId)) return;
    this.ledger.update(runId, { state: code === 'CANCELLED' ? 'cancelled' : 'failed',
      terminalReason: { code, message, diagnostics: [] } });
  }
  complete(result: ControlledRunResult): void {
    const captured = this.ledger.get(result.run.runId);
    if (captured.sourceHash !== result.run.source.hash || captured.sourceRevision !== result.run.source.revision
      || captured.inputHash !== result.run.input.hash || captured.inputRevision !== result.run.input.revision
      || captured.mode !== result.run.mode) throw new AutomationFault('VALIDATION_FAILED', 'Controller completion differs from the frozen submission.');
    const error = result.state === 'succeeded' ? null : {
      code: result.state === 'cancelled' ? 'CANCELLED' : result.state === 'timed_out' ? 'TIMED_OUT' : 'RUNTIME_ERROR',
      message: 'The retained run ended in state ' + result.state + '.', diagnostics: [],
    };
    this.ledger.update(result.run.runId, { state: result.state, artifacts: [...result.artifacts],
      diagnostics: result.diagnostics.filter(validators.validateDiagnostic).slice(0, 256),
      terminalReason: error === null ? null : checked(validators.validateProtocolError, error) });
  }
  async #validate(request: DTO.ValidateRequest): Promise<DTO.JsonRecord> {
    if (this.#validation) throw new AutomationFault('RESOURCE_LIMIT', 'An exact-snapshot validation is already active.');
    this.#revisions(request.sourceRevision, request.inputRevision);
    const captured = { ...this.#hooks.source() }, input = this.input;
    this.#validation = true;
    try {
      this.#hooks.validateInputs(input.inputs);
      const source = { ...captured, hash: await this.#hooks.hash(captured.source) };
      const result = await this.#hooks.compile(source);
      return automationCopy({ accepted: result.accepted, sourceRevision: source.revision, sourceHash: source.hash,
        inputRevision: input.revision, inputHash: input.hash, compilerVersion: result.compilerVersion,
        diagnostics: result.diagnostics.map(item => ({ code: typeof item.code === 'number' ? 'TS_' + item.code : item.code,
          severity: item.severity, message: item.message.slice(0, 4096), evidenceIds: [],
          ...(item.start ? { line: item.start.line, column: item.start.column } : {}) })),
        stale: this.#hooks.source().revision !== source.revision || this.#input.revision !== input.revision,
        executed: false });
    } finally { this.#validation = false; }
  }
  async dispatch(method: AutomationMethod, raw: DTO.JsonRecord, signal?: AbortSignal): Promise<unknown> {
    if (!this.#hooks.enabled) throw new AutomationFault('UNAVAILABLE', 'The R1 in-page automation profile is unavailable.');
    if (signal && !['startAcquiredChainACampaignSession','resumeAcquiredChainACampaignSession','runChainAGraph','runAcquiredChainACampaign','inspectAcquiredChainACampaignProject'].includes(method)) throw new AutomationFault('UNAVAILABLE', 'Host cancellation is not available for this operation.');
    switch (method) {
      case 'getCapabilities': return automationCopy({ protocolVersion: 1, profileVersion, methods: hostMethods,
        identity: this.#identity, registryHash: await this.#registryHash, limits, retention, samePageOnly: true, r2: 'unavailable' });
      case 'getApiReference': {
        const request = checked(validators.validateGetApiReferenceRequest, raw);
        const methods = this.#identity.registry.methods;
        return automationCopy({ protocolVersion: 1, section: request.section ?? 'host', profileVersion, limits, retention,
          methods: Array.isArray(methods) ? methods.filter(value => value && typeof value === 'object' && !Array.isArray(value)
            && value.surface === 'host' && (request.section === undefined || request.section === 'host' || value.name === request.section)) : [] });
      }
      case 'getSource': return this.source();
      case 'setSource': return this.#setSource(checked(validators.validateSetSourceRequest, raw));
      case 'getInputs': return this.input;
      case 'setInputs': return this.#setInputs(checked(validators.validateSetInputsRequest, raw));
      case 'validate': return this.#validate(checked(validators.validateValidateRequest, raw));
      case 'submitRun': return this.submit(checked(validators.validateSubmitRunRequest, raw));
      case 'getRun': return this.ledger.get(checked(validators.validateGetRunRequest, raw).runId);
      case 'cancelRun': {
        const request = checked(validators.validateCancelRunRequest, raw);
        if (this.ledger.requestCancel(request.runId)) await this.#hooks.cancel(request.runId);
        return this.ledger.get(request.runId);
      }
      case 'readEvents': return this.ledger.readEvents(checked(validators.validateReadEventsRequest, raw));
      case 'listArtifacts': {
        const request = checked(validators.validateListArtifactsRequest, raw);
        return { runId: request.runId, artifacts: this.#hooks.artifacts(request.runId) };
      }
      case 'readArtifact': return this.#hooks.readArtifact(checked(validators.validateReadArtifactRequest, raw));
      case 'exportProject': return this.#hooks.exportProject();
      case 'readSharedMaterialStudy': {
        const request = checked(validators.validateSharedStudyReadRequest, raw);
        if (!this.#hooks.readSharedMaterialStudy) throw new AutomationFault('UNAVAILABLE', 'Native study reader is unavailable.');
        return this.#hooks.readSharedMaterialStudy(request);
      }
      case 'readSharedStudyConditionalCost': {
        const request = checked(validators.validateSharedStudyCostReadRequest, raw);
        if (!this.#hooks.readSharedStudyConditionalCost) throw new AutomationFault('UNAVAILABLE', 'Native conditional cost reader is unavailable.');
        return this.#hooks.readSharedStudyConditionalCost(request);
      }
      case 'readLiuDetectorResponse': {
        const request = checked(validators.validateLiuDetectorResponseReadRequest, raw);
        if (!this.#hooks.readLiuDetectorResponse) throw new AutomationFault('UNAVAILABLE', 'Native response reader is unavailable.');
        return this.#hooks.readLiuDetectorResponse(request);
      }
      case 'startAcquiredChainACampaignSession': {
        const request = checked(validators.validateAcquiredChainACampaignRequest, raw);
        if (!this.#hooks.startAcquiredChainACampaignSession) throw new AutomationFault('UNAVAILABLE', 'Native campaign owner unavailable.');
        return this.#hooks.startAcquiredChainACampaignSession(request, signal);
      }
      case 'resumeAcquiredChainACampaignSession': {
        const request = checked(validators.validateAcquiredChainACampaignSessionActionRequest, raw);
        if (!this.#hooks.resumeAcquiredChainACampaignSession) throw new AutomationFault('UNAVAILABLE', 'Native campaign owner unavailable.');
        return this.#hooks.resumeAcquiredChainACampaignSession(request, signal);
      }
      case 'getAcquiredChainACampaignSession': {
        const request = checked(validators.validateAcquiredChainACampaignSessionStatusRequest, raw);
        if (!this.#hooks.getAcquiredChainACampaignSession) throw new AutomationFault('UNAVAILABLE', 'Native campaign owner unavailable.');
        return this.#hooks.getAcquiredChainACampaignSession(request);
      }
      case 'closeAcquiredChainACampaignSession': {
        const request = checked(validators.validateAcquiredChainACampaignSessionStatusRequest, raw);
        if (!this.#hooks.closeAcquiredChainACampaignSession) throw new AutomationFault('UNAVAILABLE', 'Native campaign owner unavailable.');
        return this.#hooks.closeAcquiredChainACampaignSession(request);
      }
      case 'runAcquiredChainACampaign': {
        const request = checked(validators.validateAcquiredChainACampaignRequest, raw);
        if (!this.#hooks.runAcquiredChainACampaign) throw new AutomationFault('UNAVAILABLE', 'Acquired campaign unavailable.');
        return this.#hooks.runAcquiredChainACampaign(request, signal);
      }
      case 'inspectAcquiredChainACampaignProject': {
        const request = checked(validators.validateAcquiredChainACampaignProjectInspectRequest, raw);
        if (!this.#hooks.inspectAcquiredChainACampaignProject) throw new AutomationFault('UNAVAILABLE', 'Acquired campaign inspection unavailable.');
        return this.#hooks.inspectAcquiredChainACampaignProject(request, signal);
      }
      case 'runPublicChainE': {
        const request = checked(validators.validatePublicChainERequest, raw);
        if (!this.#hooks.runPublicChainE) throw new AutomationFault('UNAVAILABLE', 'Public-shaped Chain E is unavailable.');
        return this.#hooks.runPublicChainE(request);
      }
      case 'inspectPublicChainEProject': {
        const request = checked(validators.validatePublicChainEProjectInspectRequest, raw);
        if (!this.#hooks.inspectPublicChainEProject) throw new AutomationFault('UNAVAILABLE', 'Public-shaped Chain E inspection is unavailable.');
        return this.#hooks.inspectPublicChainEProject(request);
      }
      case 'runChainE': {
        const request = checked(validators.validateChainEFixtureRequest, raw);
        if (!this.#hooks.runChainE) throw new AutomationFault('UNAVAILABLE', 'Native Chain E execution is unavailable.');
        return this.#hooks.runChainE(request);
      }
      case 'inspectChainEProject': {
        const request = checked(validators.validateChainEProjectInspectRequest, raw);
        if (!this.#hooks.inspectChainEProject) throw new AutomationFault('UNAVAILABLE', 'Native Chain E inspection is unavailable.');
        return this.#hooks.inspectChainEProject(request);
      }
      case 'runChainAGraph': {
        const request = checked(validators.validateChainAGraphRequest, raw);
        if (!this.#hooks.runChainAGraph) throw new AutomationFault('UNAVAILABLE', 'Native typed Chain A graph execution is unavailable.');
        return this.#hooks.runChainAGraph(request, signal);
      }
      case 'inspectChainAGraphProject': {
        const request = checked(validators.validateChainAGraphProjectInspectRequest, raw);
        if (!this.#hooks.inspectChainAGraphProject) throw new AutomationFault('UNAVAILABLE', 'Native typed Chain A graph inspection is unavailable.');
        return this.#hooks.inspectChainAGraphProject(request);
      }
      case 'runSyntheticCeramic': {
        const request = checked(validators.validateSyntheticCeramicRequest, raw);
        if (!this.#hooks.runSyntheticCeramic) throw new AutomationFault('UNAVAILABLE', 'Native synthetic ceramic execution is unavailable.');
        return this.#hooks.runSyntheticCeramic(request);
      }
      case 'runSyntheticThermal': {
        const request = checked(validators.validateSyntheticThermalRequest, raw);
        if (!this.#hooks.runSyntheticThermal) throw new AutomationFault('UNAVAILABLE', 'Native synthetic thermal execution is unavailable.');
        return this.#hooks.runSyntheticThermal(request);
      }
      case 'runSyntheticZT': {
        const request = checked(validators.validateSyntheticZTRequest, raw);
        if (!this.#hooks.runSyntheticZT) throw new AutomationFault('UNAVAILABLE', 'Native synthetic ZT execution is unavailable.');
        return this.#hooks.runSyntheticZT(request);
      }
      case 'runSyntheticSLME': {
        const request = checked(validators.validateSyntheticSLMERequest, raw);
        if (!this.#hooks.runSyntheticSLME) throw new AutomationFault('UNAVAILABLE', 'Native synthetic SLME execution is unavailable.');
        return this.#hooks.runSyntheticSLME(request);
      }
      case 'inspectSyntheticCeramicProject': {
        const request = checked(validators.validateSyntheticCeramicProjectInspectRequest, raw);
        if (!this.#hooks.inspectSyntheticCeramicProject) throw new AutomationFault('UNAVAILABLE', 'Native synthetic ceramic inspection is unavailable.');
        return this.#hooks.inspectSyntheticCeramicProject(request);
      }
      case 'inspectSyntheticThermalProject': {
        const request = checked(validators.validateSyntheticThermalProjectInspectRequest, raw);
        if (!this.#hooks.inspectSyntheticThermalProject) throw new AutomationFault('UNAVAILABLE', 'Native synthetic thermal inspection is unavailable.');
        return this.#hooks.inspectSyntheticThermalProject(request);
      }
      case 'inspectSyntheticZTProject': {
        const request = checked(validators.validateSyntheticZTProjectInspectRequest, raw);
        if (!this.#hooks.inspectSyntheticZTProject) throw new AutomationFault('UNAVAILABLE', 'Native synthetic ZT inspection is unavailable.');
        return this.#hooks.inspectSyntheticZTProject(request);
      }
      case 'inspectSyntheticSLMEProject': {
        const request = checked(validators.validateSyntheticSLMEProjectInspectRequest, raw);
        if (!this.#hooks.inspectSyntheticSLMEProject) throw new AutomationFault('UNAVAILABLE', 'Native synthetic SLME inspection is unavailable.');
        return this.#hooks.inspectSyntheticSLMEProject(request);
      }
      case 'runChainA': {
        const request = checked(validators.validateChainARequest, raw);
        if (!this.#hooks.runChainA) throw new AutomationFault('UNAVAILABLE', 'Native Chain A execution is unavailable.');
        return this.#hooks.runChainA(request);
      }
      case 'inspectChainAProject': {
        const request = checked(validators.validateChainAProjectInspectRequest, raw);
        if (!this.#hooks.inspectChainAProject) throw new AutomationFault('UNAVAILABLE', 'Native Chain A inspection is unavailable.');
        return this.#hooks.inspectChainAProject(request);
      }
      case 'runAcquiredChainD': {
        const request = checked(validators.validateAcquiredChainDRequest, raw);
        if (!this.#hooks.runAcquiredChainD) throw new AutomationFault('UNAVAILABLE', 'Native comparison operation is unavailable.');
        return this.#hooks.runAcquiredChainD(request);
      }
      case 'inspectAcquiredChainDProject': {
        const request = checked(validators.validateAcquiredChainDProjectInspectRequest, raw);
        if (!this.#hooks.inspectAcquiredChainDProject) throw new AutomationFault('UNAVAILABLE', 'Native comparison operation is unavailable.');
        return this.#hooks.inspectAcquiredChainDProject(request);
      }
      case 'compareChainF': {
        const request = checked(validators.validateChainFComparisonRequest, raw);
        if (!this.#hooks.compareChainF) throw new AutomationFault('UNAVAILABLE', 'Native comparison operation is unavailable.');
        return this.#hooks.compareChainF(request);
      }
      case 'inspectChainFComparison': {
        const request = checked(validators.validateChainFComparisonInspectRequest, raw);
        if (!this.#hooks.inspectChainFComparison) throw new AutomationFault('UNAVAILABLE', 'Native comparison operation is unavailable.');
        return this.#hooks.inspectChainFComparison(request);
      }
      case 'runChainF': {
        const request = checked(validators.validateChainFRequest, raw);
        if (!this.#hooks.runChainF) throw new AutomationFault('UNAVAILABLE', 'Native Chain F execution is unavailable.');
        return this.#hooks.runChainF(request);
      }
      case 'inspectChainFProject': {
        const request = checked(validators.validateChainFProjectInspectRequest, raw);
        if (!this.#hooks.inspectChainFProject) throw new AutomationFault('UNAVAILABLE', 'Native Chain F inspection is unavailable.');
        return this.#hooks.inspectChainFProject(request);
      }
      case 'runChainD': {
        const request = checked(validators.validateChainDFixtureRequest, raw);
        if (!this.#hooks.runChainD) throw new AutomationFault('UNAVAILABLE', 'Native Chain D execution is unavailable.');
        return this.#hooks.runChainD(request);
      }
      case 'inspectChainDProject': {
        const request = checked(validators.validateChainDProjectInspectRequest, raw);
        if (!this.#hooks.inspectChainDProject) throw new AutomationFault('UNAVAILABLE', 'Native Chain D inspection is unavailable.');
        return this.#hooks.inspectChainDProject(request);
      }
      case 'compareNistSeebeckReference': {
        const request = checked(validators.validateNistSeebeckComparisonReadRequest, raw);
        if (!this.#hooks.compareNistSeebeckReference) throw new AutomationFault('UNAVAILABLE', 'Native NIST comparison reader is unavailable.');
        return this.#hooks.compareNistSeebeckReference(request);
      }
      case 'importProject': return this.#hooks.importProject(checked(validators.validateImportProjectRequest, raw).data);
      case 'exportResearchPackage': {
        checked(validators.validateExportProjectRequest, raw);
        if (!this.#hooks.exportResearchPackage) throw new AutomationFault('UNAVAILABLE', 'Native research-package export is unavailable.');
        return this.#hooks.exportResearchPackage();
      }
      case 'stageImport': {
        const request = checked(validators.validateStageImportRequest, raw);
        if (!this.#hooks.stageImport) throw new AutomationFault('UNAVAILABLE', 'Native research-package import staging is unavailable.');
        return this.#hooks.stageImport(request);
      }
      case 'writeImportChunk': {
        const request = checked(validators.validateWriteImportChunkRequest, raw);
        if (!this.#hooks.writeImportChunk) throw new AutomationFault('UNAVAILABLE', 'Native research-package import staging is unavailable.');
        return this.#hooks.writeImportChunk(request);
      }
      case 'importResearchPackage': {
        const request = checked(validators.validateImportResearchPackageRequest, raw);
        if (!this.#hooks.importResearchPackage) throw new AutomationFault('UNAVAILABLE', 'Native research-package import is unavailable.');
        return this.#hooks.importResearchPackage(request);
      }
      case 'readImportArchive': {
        const request = checked(validators.validateReadImportArchiveRequest, raw);
        if (!this.#hooks.readImportArchive) throw new AutomationFault('UNAVAILABLE', 'Imported package archive is unavailable.');
        return this.#hooks.readImportArchive(request);
      }
      case 'readImportArtifactEvidence': {
        const request = checked(validators.validateReadImportArtifactEvidenceRequest, raw);
        if (!this.#hooks.readImportArtifactEvidence) throw new AutomationFault('UNAVAILABLE', 'Imported artifact evidence is unavailable.');
        return this.#hooks.readImportArtifactEvidence(request);
      }
      case 'registerHypothesis': {
        const request = checked(validators.validateRegisterHypothesisRequest, raw);
        if (!this.#hooks.registerHypothesis) throw new AutomationFault('UNAVAILABLE', 'Native evidence adapter is unavailable.');
        return this.#hooks.registerHypothesis(request);
      }
      case 'importScientificRecord': {
        const request = checked(validators.validateImportScientificRecordRequest, raw);
        if (!this.#hooks.importScientificRecord) throw new AutomationFault('UNAVAILABLE', 'Native evidence adapter is unavailable.');
        return this.#hooks.importScientificRecord(request);
      }
      case 'listImportedEvidence': {
        const request = checked(validators.validateListImportedEvidenceRequest, raw);
        if (!this.#hooks.listImportedEvidence) throw new AutomationFault('UNAVAILABLE', 'Native evidence adapter is unavailable.');
        return this.#hooks.listImportedEvidence(request);
      }
      case 'compareExperiment': {
        const request = checked(validators.validateCompareExperimentRequest, raw);
        if (!this.#hooks.compareExperiment) throw new AutomationFault('UNAVAILABLE', 'Native evidence adapter is unavailable.');
        return this.#hooks.compareExperiment(request);
      }
      case 'exportResult': {
        const request = checked(validators.validateExportResultRequest, raw);
        if (!this.#hooks.exportResult) throw new AutomationFault('UNAVAILABLE', 'Native result export adapter is unavailable.');
        return this.#hooks.exportResult(request);
      }
      default: throw new AutomationFault('UNAVAILABLE', 'R2 automation operations are unavailable.');
    }
  }
}
  return WorkbenchAutomation;
}
