import type { ArtifactSummary, JsonRecord, JsonValue, Phase, RouteRow, SourceSnapshot, Specimen, Structure } from '../../../packages/contracts/generated/dtos.js';
import type { ProjectRun, ProjectState } from '../../../packages/projects/src/store.ts';
import { ScientificImportLedger } from '../../../packages/imports/src/ledger.ts';
import { canonical, copy, fail, freeze, hash, id, inspect, object, parseJSON, text } from '../../../packages/imports/src/json.ts';
import type { ExperimentalResult, HypothesisRegistration, ImportedEvidence, ImportPersistenceAcceptance, ImportReceipt, ImportResolver, RegisteredHypothesis } from '../../../packages/imports/src/types.ts';
import type { ImportServices } from '../../../packages/imports/src/services.ts';
import { catalogueSnapshot, type CatalogueAlias, type NativeCatalogue } from '../../../packages/data/src/catalogue.ts';
import { buildProducerIndex } from '../../../packages/planner/src/index.ts';
import { assessPropertyApplicability, scalarPropertyValue } from '../../../packages/core/src/properties.ts';
import { snapshotContext } from '../../../packages/imports/src/hypothesis.ts';
import type { MaterialFlowContext, MaterialFlowScenario } from '../../../packages/core/src/material-flow.ts';
import * as validators from '../../../packages/contracts/generated/validators.mjs';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { prepareNistMeasurement, verifyNistMeasurement, compareNistMeasurement } from '../../../packages/imports/src/nist-seebeck-comparison.ts';
import type { BrowserR1Environment } from './r1-bootstrap.ts';
export const r1ImportLimits = Object.freeze({ textBytes: 524288, responseBytes: 262144, pageRows: 20, comparisons: 256, comparisonInputBytes: 262144, comparisonCopyBytes: 1048576 });
export interface R1ImportProjectHooks {
  state(): ProjectState;
  readArtifact(id: string): Promise<{ summary: ArtifactSummary; source: SourceSnapshot; value: JsonValue }>;
  /** Native serialized CAS merge of authoredRecords ONLY. Even an empty addition checks the revision. */
  appendAuthoredRecords(expectedRevision: number, additions: readonly JsonRecord[]): Promise<{ state: ProjectState; accepted: ImportPersistenceAcceptance }>;
}
export interface ImportProjectMetadata { readonly projectId: string; readonly revision: number; readonly durability: 'memory' | 'indexeddb'; readonly unsaved: boolean; readonly warning?: string }
interface StoredHypothesis { schema: 1; recordType: 'scientific-import-hypothesis'; projectId: string; registration: HypothesisRegistration; ref: RegisteredHypothesis['ref'] }
interface StoredImport { schema: 1; recordType: 'scientific-import-record'; projectId: string; source: { text: string; hash: string; bytes: number }; entry: ImportedEvidence; receipt: ImportReceipt }
function wireRecord(value: unknown): JsonRecord { inspect(value); return JSON.parse(JSON.stringify(value)) as JsonRecord; }
function byteLength(value: string, max: number): number {
  if (typeof value !== 'string') fail('surface.text'); if (value.length > max) fail('surface.text', 'RESOURCE_LIMIT'); let bytes = 0;
  for (let i = 0; i < value.length; i++) { const code = value.charCodeAt(i); if (code < 128) bytes++; else if (code < 2048) bytes += 2; else if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length && value.charCodeAt(i + 1) >= 0xdc00 && value.charCodeAt(i + 1) <= 0xdfff) { bytes += 4; i++; } else bytes += 3; if (bytes > max) fail('surface.text', 'RESOURCE_LIMIT'); } return bytes;
}
function stateMetadata(state: ProjectState): ImportProjectMetadata { return { projectId: state.project.id, revision: state.project.revision, durability: state.durability, unsaved: state.unsaved, ...(state.warning ? { warning: state.warning } : {}) }; }
function document(state: ProjectState) { const revision = state.project.revisions.at(-1); if (!revision) fail('project.revisions'); return revision.document; }
function ownCode(error: unknown): string { const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined; return typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? code : 'VALIDATION_FAILED'; }
/** Native project adapter. No method grants imported science, handles or executable authority. */
export class R1Imports {
  #environment: BrowserR1Environment; #hooks: R1ImportProjectHooks; #signal: AbortSignal; #projectId: string; #ledger!: ScientificImportLedger;
  #clock?: string; #queue: Promise<unknown> = Promise.resolve(); #catalogues = new Map<string, Promise<NativeCatalogue>>();
  #stored = new Map<string, StoredImport>(); #hypotheses = new Map<string, RegisteredHypothesis>(); #registrations = new Map<string, StoredHypothesis>();
  #historical = new Map<string, string>(); #unavailable = new Map<string, string>();
  private constructor(environment: BrowserR1Environment, hooks: R1ImportProjectHooks, signal: AbortSignal) { this.#environment = environment; this.#hooks = hooks; this.#signal = signal; this.#projectId = hooks.state().project.id; }
  static async open(environment: BrowserR1Environment, hooks: R1ImportProjectHooks, signal: AbortSignal): Promise<R1Imports> { const native = new R1Imports(environment, hooks, signal); await native.#restore(); native.#active(); return native; }
  /** The owner aborts the lifecycle signal, then awaits this before closing project storage. */
  async settled(): Promise<void> { await this.#queue; }
  #serial<T>(work: () => Promise<T>): Promise<T> { const next = this.#queue.then(work); this.#queue = next.then(() => undefined, () => undefined); return next; }
  #active(): void { if (this.#signal.aborted) fail('session', 'DEPENDENCY_UNAVAILABLE'); if (this.#hooks.state().project.id !== this.#projectId) fail('project.identity', 'REVISION_CONFLICT'); }
  #storedAcceptance(state: ProjectState): ImportPersistenceAcceptance { if (state.durability === 'indexeddb' && !state.unsaved) return 'durable'; if (state.durability === 'memory' && state.unsaved && typeof state.warning === 'string' && state.warning.length > 0) return 'unsaved-memory'; fail('restore.persistenceAcceptance'); }
  #revision(expected: number): ProjectState { this.#active(); const state = this.#hooks.state(); if (!Number.isSafeInteger(expected) || expected < 1 || state.project.revision !== expected) fail('project.revision', 'REVISION_CONFLICT'); return state; }
  #services(): ImportServices { const services = this.#environment.services; return { contracts: { ...validators, elements: services.contracts.elements }, createRational: services.createRational, economics: services.createEconomics(), hash: services.hashText, timestamp: () => this.#clock ?? new Date().toISOString() }; }
  async #catalogue(packId: string, version: string, manifestHash: string): Promise<NativeCatalogue> {
    const pin = this.#environment.packs.find(pack => pack.id === packId && pack.version === version && pack.manifestSHA256 === manifestHash); if (!pin) fail('pack.exactVersion', 'DEPENDENCY_UNAVAILABLE');
    const alias: CatalogueAlias = packId === 'crystal:synthetic:curated-v1' ? 'tutorial-solid-state@1' : packId === 'crystal:real:curated-v1' ? 'jarvis-curated@1' : fail('pack.alias', 'DEPENDENCY_UNAVAILABLE');
    const key = canonical(pin); let pending = this.#catalogues.get(key);
    if (!pending) { pending = this.#environment.services.catalogues.open(alias, { signal: this.#signal }).then(catalogue => { const actual = catalogueSnapshot(catalogue); if (actual.coverage.state !== 'complete-needed-kinds' || actual.manifest.id !== pin.id || actual.manifest.version !== pin.version || actual.coverage.manifestSHA256 !== pin.manifestSHA256) fail('pack.integrity', 'DEPENDENCY_UNAVAILABLE'); return catalogue; }); this.#catalogues.set(key, pending); }
    return pending;
  }
  async #forRoute(run: ProjectRun, route: RouteRow): Promise<NativeCatalogue> {
    for (const pin of run.packs) { const expected = await this.#environment.services.hashText(canonical({ id: pin.id, version: pin.version, manifestSHA256: pin.manifestSHA256 })); if (expected === route.catalogHash) return this.#catalogue(pin.id, pin.version, pin.manifestSHA256); }
    fail('route.catalogue', 'DEPENDENCY_UNAVAILABLE');
  }
  #resolver(): ImportResolver {
    const graphs = new Map<string, MaterialFlowScenario>();
    return {
      readRun: async runId => { this.#active(); const run = this.#hooks.state().project.runs.find(run => run.runId === runId); if (!run) fail('run.currentProject', 'DEPENDENCY_UNAVAILABLE'); return run; },
      readArtifact: async artifactId => { this.#active(); const artifact = await this.#hooks.readArtifact(artifactId); if (artifact.value && typeof artifact.value === 'object' && !Array.isArray(artifact.value) && artifact.value.kind === 'routes' && validators.validateRouteRow(artifact.value.route)) graphs.set(artifact.value.route.id, artifact.value.graph as unknown as MaterialFlowScenario); return artifact; },
      resolveContext: async (run, route) => {
        const catalogue = await this.#forRoute(run, route), snapshot = catalogueSnapshot(catalogue), source = graphs.get(route.id), specimen = route.specimenId && snapshot.tables.specimens.get(route.specimenId);
        if (!source || !specimen || specimen.phaseId !== route.phaseId || canonical(specimen.processingHistoryIds) !== canonical(route.recipeIds)) fail('route.specimenHistory', 'DEPENDENCY_UNAVAILABLE');
        const candidates = catalogue.studies().filter(study => study.phaseId === route.phaseId && study.specimenId === specimen.id && canonical(study.binding.processingHistoryIds) === canonical(specimen.processingHistoryIds) && route.producerIds.every(id => study.binding.allowedProducerIds.includes(id)));
        const contexts: MaterialFlowContext[] = [];
        for (const study of candidates) {
          const context = snapshotContext({ equipment: study.context.equipment, molarMasses: study.context.molarMasses ?? [], reactionRecords: new Map(study.context.reactionRecords) });
          const index = buildProducerIndex(study.catalogue, this.#environment.services.contracts, this.#environment.services.createRational, context), used = new Set<string>();
          if (source.operations.every(operation => { const matches = index.producers.filter(producer => route.producerIds.includes(producer.id) && canonical(producer.recipe) === canonical(operation.recipe) && canonical(producer.reaction ?? null) === canonical(operation.reaction ?? null)); if (matches.length !== 1) return false; used.add(matches[0].id); return true; }) && route.producerIds.every(id => used.has(id))) contexts.push(context);
        }
        if (contexts.length !== 1) fail('route.nativeProducerContext', 'DEPENDENCY_UNAVAILABLE'); return contexts[0];
      },
      resolvePredictions: async (run, route, evaluation) => {
        if (!evaluation) return []; const snapshot = catalogueSnapshot(await this.#forRoute(run, route));
        return evaluation.properties.observationIds.map(id => {
          const record = snapshot.tables.properties.get(id); if (!record) fail('prediction.fullRecord', 'DEPENDENCY_UNAVAILABLE');
          const subject = route.specimenId ? { kind: 'specimen', id: route.specimenId } : route.structureId ? { kind: 'structure', id: route.structureId } : { kind: 'phase', id: route.phaseId };
          if (record.subject.kind !== subject.kind || record.subject.id !== subject.id) fail('prediction.subject');
          if (record.propertyId === 'zt') { const match = assessPropertyApplicability(record, { subject: record.subject, propertyId: 'zt', unit: record.unit, conditions: evaluation.properties.conditions }, this.#environment.services.contracts), scalar = scalarPropertyValue(record, this.#environment.services.contracts); if (match.status !== 'applicable' || evaluation.properties.zt.status === 'known' && (scalar.status !== 'known' || scalar.value !== evaluation.properties.zt.value)) fail('prediction.retainedSummary'); }
          return record;
        });
      },
    };
  }
  async #commit(expected: number, additions: readonly JsonRecord[]): Promise<ImportPersistenceAcceptance> {
    const before = this.#revision(expected), response = await this.#hooks.appendAuthoredRecords(expected, additions), after = response.state;
    if (after.project.id !== this.#projectId || after.project.revision !== expected + (additions.length ? 1 : 0)) fail('persistence.revision');
    const old = document(before), next = document(after), { authoredRecords: _a, ...unchanged } = old, { authoredRecords: _b, ...actual } = next;
    if (canonical(unchanged) !== canonical(actual) || canonical(next.authoredRecords) !== canonical([...old.authoredRecords, ...additions]) || canonical(before.project.runs) !== canonical(after.project.runs)) fail('persistence.snapshot');
    if (response.accepted === 'durable' && after.durability === 'indexeddb' && !after.unsaved) return 'durable';
    if (response.accepted === 'unsaved-memory' && after.durability === 'memory' && after.unsaved && typeof after.warning === 'string' && after.warning.length > 0) return 'unsaved-memory';
    fail('persistence.acceptance');
  }
  async #restore(): Promise<void> {
    this.#active(); const state = this.#hooks.state();
    const phases: Phase[] = [], specimens: Specimen[] = [], structures: Structure[] = [];
    for (const pin of document(state).packs) {
      try { const snapshot = catalogueSnapshot(await this.#catalogue(pin.id, pin.version, pin.manifestSHA256)); phases.push(...snapshot.tables.phases.values()); specimens.push(...snapshot.tables.specimens.values()); structures.push(...snapshot.tables.structures.values()); }
      catch (error) { this.#unavailable.set('pack:' + pin.id + '@' + pin.version, ownCode(error)); }
    }
    this.#ledger = new ScientificImportLedger(this.#services(), { phases, specimens, structures });
    const rows = document(state).authoredRecords.filter(row => row.recordType === 'scientific-import-hypothesis' || row.recordType === 'scientific-import-record');
    for (const row of rows.filter(row => row.recordType === 'scientific-import-hypothesis')) {
      try { object(row, ['schema', 'recordType', 'projectId', 'registration', 'ref']); if (row.schema !== 1 || row.projectId !== this.#projectId) fail('restore.project'); const stored = row as unknown as StoredHypothesis, hypothesis = await this.#ledger.registerHypothesis(stored.registration, this.#resolver(), async candidate => { if (canonical(candidate.ref) !== canonical(stored.ref)) fail('restore.hypothesisHash'); return this.#storedAcceptance(state); }); this.#hypotheses.set(hypothesis.ref.hash, hypothesis); this.#registrations.set(hypothesis.ref.hash, freeze(copy(stored))); }
      catch (error) { const key = row.ref && typeof row.ref === 'object' && !Array.isArray(row.ref) && typeof row.ref.hash === 'string' ? row.ref.hash : 'unclassified-hypothesis'; this.#unavailable.set(key, ownCode(error)); }
    }
    for (const row of rows.filter(row => row.recordType === 'scientific-import-record')) {
      let key = 'unclassified-evidence';
      try {
        object(row, ['schema', 'recordType', 'projectId', 'source', 'entry', 'receipt']); const stored = row as unknown as StoredImport;
        byteLength(stored.source.text, r1ImportLimits.textBytes); hash(stored.source.hash); if (stored.schema !== 1 || stored.source.bytes !== byteLength(stored.source.text, r1ImportLimits.textBytes) || await this.#environment.services.hashText(stored.source.text) !== stored.source.hash || stored.receipt.sourceHash !== stored.source.hash || stored.receipt.recordHash !== stored.entry.recordHash || await this.#environment.services.hashText(canonical(stored.entry.envelope)) !== stored.entry.recordHash || stored.receipt.id !== 'import:' + await this.#environment.services.hashText(canonical({ sourceHash: stored.source.hash, recordHash: stored.entry.recordHash })) || stored.receipt.authority !== 'user_input' || stored.receipt.review !== 'unreviewed' || stored.receipt.eligibility !== 'quarantined') fail('restore.sourceReceipt');
        const header = object(parseJSON(stored.source.text), ['schema', 'kind', 'id', 'version', 'record']);
        id(stored.entry.envelope.id); text(stored.entry.envelope.version, 'restore.version'); hash(stored.entry.recordHash); text(stored.receipt.importedAt, 'restore.importedAt', 64);
        if (stored.entry.envelope.schema !== 1 || !['structure', 'property', 'recipe', 'scenario', 'experiment'].includes(stored.entry.envelope.kind) || header.id !== stored.entry.envelope.id || header.kind !== stored.entry.envelope.kind || header.version !== stored.entry.envelope.version || stored.receipt.recordId !== header.id || stored.receipt.kind !== header.kind || stored.receipt.version !== header.version || !Number.isFinite(Date.parse(stored.receipt.importedAt))) fail('restore.header');
        key = stored.receipt.id; const previous = this.#stored.get(key); if (previous && canonical(previous) !== canonical(stored)) fail('restore.receiptConflict', 'REVISION_CONFLICT'); if (previous) continue;
        const identity = canonical([stored.entry.envelope.kind, stored.entry.envelope.id, stored.entry.envelope.version]), oldHash = this.#historical.get(identity);
        if (oldHash && oldHash !== stored.entry.recordHash) fail('restore.identityConflict', 'REVISION_CONFLICT');
        if (stored.projectId !== this.#projectId) fail('restore.project', 'DEPENDENCY_UNAVAILABLE');
        text(stored.receipt.importedAt, 'restore.importedAt', 64); if (!Number.isFinite(Date.parse(stored.receipt.importedAt))) fail('restore.importedAt'); this.#clock = stored.receipt.importedAt;
        const prepared = await this.#ledger.prepare(stored.source.text); await this.#ledger.append(prepared, async proposal => { if (canonical(proposal.receipt) !== canonical(stored.receipt) || canonical(proposal.entry) !== canonical(stored.entry)) fail('restore.normalizedEntry'); return this.#storedAcceptance(state); });
        // Publish identity indexes only after the native source replay and
        // persistence acceptance both succeed. Failed records cannot reserve IDs.
        this.#stored.set(key, freeze(copy(stored))); this.#historical.set(identity, stored.entry.recordHash);
      } catch (error) { this.#unavailable.set(key, ownCode(error)); } finally { this.#clock = undefined; }
    }
  }
  registerHypothesis(request: HypothesisRegistration, expectedProjectRevision: number) {
    const captured = copy(request); return this.#serial(async () => { this.#revision(expectedProjectRevision); const hypothesis = await this.#ledger.registerHypothesis(captured, this.#resolver(), async candidate => { const previous = this.#registrations.get(candidate.ref.hash); const stored: StoredHypothesis = { schema: 1, recordType: 'scientific-import-hypothesis', projectId: this.#projectId, registration: captured, ref: candidate.ref }; return this.#commit(expectedProjectRevision, previous ? [] : [wireRecord(stored)]); }); const stored: StoredHypothesis = freeze({ schema: 1, recordType: 'scientific-import-hypothesis', projectId: this.#projectId, registration: captured, ref: hypothesis.ref }); this.#hypotheses.set(hypothesis.ref.hash, hypothesis); this.#registrations.set(hypothesis.ref.hash, stored); return { hypothesis: hypothesis.ref, project: stateMetadata(this.#hooks.state()) }; });
  }
  importScientificRecord(sourceText: string, expectedProjectRevision: number) {
    byteLength(sourceText, r1ImportLimits.textBytes); return this.#serial(async () => {
      const header = parseJSON(sourceText) as Record<string, unknown>;
      if (header && typeof header === 'object' && header.kind === 'nist-seebeck-measurement') {
        const state = this.#revision(expectedProjectRevision), hashText = this.#environment.services.hashText;
        const record = await prepareNistMeasurement(sourceText, this.#projectId, hashText);
        const records = document(state).authoredRecords;
        const matches = records.filter(r => r.recordType === 'nist-seebeck-measurement-import-v1' &&
          (r.input as JsonRecord)?.id === (record.input as JsonRecord).id && (r.input as JsonRecord)?.version === (record.input as JsonRecord).version);
        if (matches.length > 1 || matches.length === 1 && (!await verifyNistMeasurement(matches[0], this.#projectId, hashText)
          || matches[0].bindingSHA256 !== record.bindingSHA256)) fail('measurement.identity', 'REVISION_CONFLICT');
        await this.#commit(expectedProjectRevision, matches.length ? [] : [record]);
        return { receipt: { id: record.bindingSHA256, sourceHash: record.sourceSHA256, kind: 'nist-seebeck-measurement',
          authority: 'user_input', review: 'unreviewed', eligibility: 'quarantined' }, deduplicated: Boolean(matches.length), project: stateMetadata(this.#hooks.state()) };
      }
      this.#revision(expectedProjectRevision); const sourceHash = await this.#environment.services.hashText(sourceText), existing = [...this.#stored.values()].find(row => row.source.hash === sourceHash && row.source.text === sourceText); if (existing && existing.projectId !== this.#projectId) fail('historical.projectScope', 'DEPENDENCY_UNAVAILABLE'); this.#clock = existing?.receipt.importedAt;
      try {
        const prepared = await this.#ledger.prepare(sourceText), previous = this.#historical.get(canonical([prepared.envelope.kind, prepared.envelope.id, prepared.envelope.version])); if (previous && previous !== prepared.receipt.recordHash) fail('historical.identity', 'REVISION_CONFLICT'); inspectJson(prepared.receipt, { maxBytes: r1ImportLimits.responseBytes - 4096, maxNodes: 50000, maxDepth: 40 });
        const result = await this.#ledger.append(prepared, async proposal => { const prior = this.#stored.get(proposal.receipt.id); if (prior && (canonical(prior.receipt) !== canonical(proposal.receipt) || prior.source.text !== sourceText || canonical(prior.entry.envelope) !== canonical(proposal.entry.envelope))) fail('historical.receipt'); const stored: StoredImport = { schema: 1, recordType: 'scientific-import-record', projectId: this.#projectId, source: { text: sourceText, hash: sourceHash, bytes: byteLength(sourceText, r1ImportLimits.textBytes) }, entry: proposal.entry, receipt: proposal.receipt }; return this.#commit(expectedProjectRevision, prior ? [] : [wireRecord(stored)]); });
        const stored: StoredImport = freeze({ schema: 1, recordType: 'scientific-import-record', projectId: this.#projectId, source: { text: sourceText, hash: sourceHash, bytes: byteLength(sourceText, r1ImportLimits.textBytes) }, entry: result.entry, receipt: result.receipt }); this.#stored.set(result.receipt.id, stored); this.#historical.set(canonical([result.entry.envelope.kind, result.entry.envelope.id, result.entry.envelope.version]), result.entry.recordHash); this.#unavailable.delete(result.receipt.id);
        return { receipt: result.receipt, deduplicated: result.deduplicated, project: stateMetadata(this.#hooks.state()) };
      } finally { this.#clock = undefined; }
    });
  }
  listImportedEvidence(request: { offset?: number; limit?: number } = {}) {
    const captured = copy(request); object(captured, ['offset', 'limit'], ['offset', 'limit']);
    return this.#serial(async () => {
      this.#active(); const { offset, limit } = this.#page(captured), all = [...this.#stored.values()], entries = new Map(this.#ledger.list().map(entry => [entry.recordHash, entry]));
      const rows = all.slice(offset, offset + limit).map(row => {
        const entry = entries.get(row.entry.recordHash), experiment = entry?.envelope.kind === 'experiment' ? entry.envelope.record as unknown as ExperimentalResult : undefined;
        const hypothesis = experiment?.hypothesis;
        return { receiptId: row.receipt.id, kind: row.receipt.kind, id: row.receipt.recordId, version: row.receipt.version, sourceHash: row.source.hash, recordHash: row.entry.recordHash, authority: 'user_input' as const, review: 'unreviewed' as const, eligibility: 'quarantined' as const, state: this.#unavailable.has(row.receipt.id) ? 'unavailable' as const : 'restored' as const, ...(this.#unavailable.has(row.receipt.id) ? { code: this.#unavailable.get(row.receipt.id)! } : {}),
          ...(experiment && hypothesis ? { outcome: experiment.outcome, hypothesis: { id: hypothesis.id, version: hypothesis.version, hash: hypothesis.hash, runId: hypothesis.runId, sourceHash: hypothesis.sourceHash, inputHash: hypothesis.inputHash, routeId: hypothesis.routeId, scenarioId: hypothesis.scenarioId, scenarioVersion: hypothesis.scenarioVersion, scenarioHash: hypothesis.scenarioHash } } : {}) };
      });
      const response = { project: stateMetadata(this.#hooks.state()), total: all.length, offset, limit, rows, unavailableCount: this.#unavailable.size };
      inspectJson(response, { maxBytes: r1ImportLimits.responseBytes, maxNodes: 50000, maxDepth: 40 }); return response;
    });
  }
  compareExperiment(request: { id: string; version: string; offset?: number; limit?: number }) {
    const captured = copy(request); object(captured, ['id', 'version', 'offset', 'limit'], ['offset', 'limit']); return this.#serial(async () => {
      this.#active(); id(captured.id); text(captured.version, 'version'); const { offset, limit } = this.#page(captured);
      const records = document(this.#hooks.state()).authoredRecords;
      if (records.some(r => r.recordType === 'nist-seebeck-measurement-import-v1' && (r.input as JsonRecord)?.id === captured.id && (r.input as JsonRecord)?.version === captured.version)) {
        const result = await compareNistMeasurement(records, this.#projectId, captured.id, captured.version, this.#environment.services.hashText);
        return { project: stateMetadata(this.#hooks.state()), ...result, total: result.points.length, offset, limit, points: result.points.slice(offset, offset + limit) };
      }
      const entry = this.#ledger.list().find(entry => entry.envelope.kind === 'experiment' && entry.envelope.id === captured.id && entry.envelope.version === captured.version); if (!entry) fail('experiment', 'DEPENDENCY_UNAVAILABLE');
      const experiment = entry.envelope.record as unknown as ExperimentalResult, hypothesis = this.#hypotheses.get(experiment.hypothesis.hash); if (!hypothesis) fail('hypothesis', 'DEPENDENCY_UNAVAILABLE');
      const work = Math.max(1, hypothesis.predictions.length) * Math.max(1, experiment.observedProperties.length); if (work > r1ImportLimits.comparisons) fail('comparison.work', 'RESOURCE_LIMIT');
      const inspected = inspectJson({ predictions: hypothesis.predictions, observations: experiment.observedProperties }, { maxBytes: r1ImportLimits.comparisonInputBytes, maxNodes: 50000, maxDepth: 40 });
      if (inspected.bytes * work > r1ImportLimits.comparisonCopyBytes) fail('comparison.copies', 'RESOURCE_LIMIT');
      const receipts = new Map(this.#ledger.receipts().map(receipt => [receipt.id, receipt]));
      const sources = entry.receiptIds.map(receiptId => {
        const receipt = receipts.get(receiptId);
        if (!receipt || receipt.recordHash !== entry.recordHash) fail('experiment.receipt', 'DEPENDENCY_UNAVAILABLE');
        return { receiptId, sourceHash: receipt.sourceHash };
      });
      const rows = this.#ledger.compare(captured.id, captured.version), result = { project: stateMetadata(this.#hooks.state()),
        experiment: { id: captured.id, version: captured.version, recordHash: entry.recordHash, outcome: experiment.outcome, sources },
        hypothesis: hypothesis.ref, total: rows.length, offset, limit, authority: 'user_input', review: 'unreviewed',
        eligibility: 'quarantined', rows: rows.slice(offset, offset + limit) };
      inspectJson(result, { maxBytes: r1ImportLimits.responseBytes, maxNodes: 50000, maxDepth: 40 }); return result;
    });
  }
  #page(request: { offset?: number; limit?: number }): { offset: number; limit: number } { const offset = request.offset ?? 0, limit = request.limit ?? r1ImportLimits.pageRows; if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > r1ImportLimits.pageRows) fail('page'); return { offset, limit }; }
}
