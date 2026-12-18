import type { ArtifactSummary, InputSnapshot, SourceSnapshot, JsonRecord, Structure } from '../../../packages/contracts/generated/dtos.js';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { canonicalJson, type ArtifactMetadata } from '../../../packages/artifacts/src/store.ts';
import { MemoryProjectBackend, type ProjectBackend, type ProjectState, type ProjectDocument } from '../../../packages/projects/src/store.ts';
import { NativeIndexedDbProjectBackend } from '../../../packages/projects/src/native-indexeddb.ts';
import type { ControlledRunResult } from '../../../packages/runner/src/run-controller.ts';
import { WorkbenchProjectSession } from './project-session.ts';
import { createBrowserR1Environment, type BrowserR1Environment } from './r1-bootstrap.ts';
import { createProjectRunManifest, type WorkbenchBuildIdentity } from './project-manifest.ts';
import { createR1NativeRun, type R1NativeOptions, type R1NativeRun } from './r1-native.ts';
import { createOwnedProjectStore } from '../../../packages/projects/src/owned-project-contracts.ts';
import { limits as automationLimits } from './automation-profile.mjs';
import { assertProjectImportCompatible } from './project-import-compat.ts';
import { bindSharedMaterialStudy, findReusableSharedMaterialStudy, resolveSharedMaterialStudyStructure, sealSharedMaterialStudy, verifySharedMaterialStudyRecord, type SharedMaterialStudySelection } from '../../../packages/data/src/shared-material-study.ts';
import { assertMgoPhaseFormCallerContext, assertMgoRouteCallerContext, initializeMgoCostWorksheetForm, mgoDolomiteRouteReferenceId, mgoRouteReferenceId, planMgoPhaseFormObservationAppend, planVerifiedMgoRouteCostScenarioComparisonAppend, prepareMgoCostWorksheetAppend, resolveMgoEiaIndustrialPriceReferences, resolveMgoLiteratureRouteReferences, resolveMgoPhaseFormObservations, resolveMgoRouteCostScenarioComparisons, resolveMgoSupplierCataloguePriceReferences, sealMgoLiteratureRouteReference, sealMgoRouteCostScenarioComparison, summarizeMgoCostScenarios, summarizeMgoCostWorksheet, validateMgoCostWorksheetHistory, verifyMgoLiteratureRouteReference, type MgoCostWorksheetInput, type MgoRouteCostScenarioComparisonInput } from '../../../packages/data/src/mgo-process-reference.ts';
import { canonicalPackJson } from '../../../packages/data/src/pack.ts';
import { catalogueSnapshot, type NativeCatalogue } from '../../../packages/data/src/catalogue.ts';
import { planTransportSourceObservationAppend, resolveTransportSourceObservationReferences } from '../../../packages/data/src/transport-source-observation.ts';
import { buildStudyProcessReferenceLink, resolveStudyProcessReferenceLinks } from '../../../packages/data/src/study-process-reference-link.ts';
import { cloneFrozenExternalStructureRecord, createExternalStructureReference, exactExternalStructureReference, externalStructureCaptureIsCurrent, inspectExternalStructureRecord, resolveExternalStructureReferences, sameExternalStructureRepresentation, validateExternalStructureSearchResult } from '../../../packages/data/src/external-periodic-structure.ts';
import { createOptimadeClient, optimadeProviders } from '../../../dataviewer/clients/optimade.mjs';
import { parseFormula } from '../../../dataviewer/clients/query.mjs';
import { saveMgoEiaIndustrialPriceReference } from './mgo-eia-reference-save.ts';
import { saveMgoSupplierCataloguePriceReference } from './mgo-supplier-price-reference-save.ts';
import { assessSavedMgoProcessFlowInput, saveMgoProcessFlowInput } from './mgo-process-flow-save.ts';
import { assessR1Product } from './r1-process.ts';
import type { MaterialFlowContext, MaterialFlowScenario } from '../../../packages/core/src/material-flow.ts';
import type { MgoProcessFlowContextInput } from '../../../packages/data/src/mgo-process-flow-reference.ts';
import { resolveMgoProcessFlowInputs } from '../../../packages/data/src/mgo-process-flow-reference.ts';

export interface R1WorkbenchOptions {
  readonly baseURL: string; readonly identity: WorkbenchBuildIdentity;
  /** Native hosted fixture only; bootstrap still enforces exact loopback origin/base. */
  readonly allowLoopbackTestOrigin?: boolean;
  readonly project?: { readonly action: 'open' | 'create' | 'import'; readonly id: string; readonly title?: string; readonly portable?: string };
}
const initialSource = 'import type { StudyContext } from "@crystal/sdk";\nexport default async function main(ctx: StudyContext): Promise<void> {}\n';
function mismatch(message: string): never { throw Object.assign(new Error(message), { code: 'DEPENDENCY_UNAVAILABLE' }); }
const jsonRecord = (value: unknown): value is JsonRecord => Boolean(value && typeof value === 'object' && !Array.isArray(value));
function samePacks(a: ProjectDocument['packs'], b: ProjectDocument['packs']): boolean {
  return a.length === b.length && a.every(pack => b.some(other => pack.id === other.id && pack.version === other.version && pack.manifestSHA256 === other.manifestSHA256));
}
/** Lazy native-only ownership; imports do not issue capability handles or artifact selections. */
export class R1Workbench {
  readonly project: WorkbenchProjectSession; readonly environment: BrowserR1Environment;
  readonly identity: WorkbenchBuildIdentity; readonly warnings: readonly string[];
  readonly restoredArtifacts: readonly ArtifactSummary[];
  #backend: ProjectBackend; #authorized = new Map<string, { summary: ArtifactSummary; source: SourceSnapshot }>();
  #sharedStudyCatalogue?: NativeCatalogue;
  #sharedStudyReadback: { readonly records: readonly JsonRecord[]; readonly issues: readonly JsonRecord[] } = { records: [], issues: [] };
  #mgoProcessReadback: { readonly routes: readonly JsonRecord[]; readonly worksheets: readonly JsonRecord[]; readonly worksheetForms: readonly JsonRecord[]; readonly subtotalSummaries: readonly JsonRecord[]; readonly scenarioSummaries: readonly JsonRecord[]; readonly eiaPriceReferences: readonly JsonRecord[]; readonly eiaPriceReferenceIssues: readonly JsonRecord[]; readonly supplierPriceReferences: readonly JsonRecord[]; readonly supplierPriceReferenceIssues: readonly JsonRecord[]; readonly routeCostComparisons: readonly JsonRecord[]; readonly routeCostComparisonSummaries: readonly JsonRecord[]; readonly routeCostComparisonIssues: readonly JsonRecord[]; readonly phaseFormObservations: readonly JsonRecord[]; readonly phaseFormIssues: readonly JsonRecord[]; readonly processFlowInputs: readonly JsonRecord[]; readonly processFlowInputIssues: readonly JsonRecord[]; readonly issues: readonly JsonRecord[] } = { routes: [], worksheets: [], worksheetForms: [], subtotalSummaries: [], scenarioSummaries: [], eiaPriceReferences: [], eiaPriceReferenceIssues: [], supplierPriceReferences: [], supplierPriceReferenceIssues: [], routeCostComparisons: [], routeCostComparisonSummaries: [], routeCostComparisonIssues: [], phaseFormObservations: [], phaseFormIssues: [], processFlowInputs: [], processFlowInputIssues: [], issues: [] };
  #studyProcessLinkReadback: { readonly links: readonly JsonRecord[]; readonly issues: readonly JsonRecord[] } = { links: [], issues: [] };
  #transportSourceObservationReadback: { readonly observations: readonly JsonRecord[]; readonly issues: readonly JsonRecord[] } = { observations: [], issues: [] };
  #externalStructureReadback: { readonly references: readonly JsonRecord[]; readonly issues: readonly JsonRecord[] } = { references: [], issues: [] };
  #nomadClient = createOptimadeClient(optimadeProviders['optimade-nomad']);
  #nomadSearches = new Map<string, { readonly projectId: string; readonly revision: number; readonly ids: ReadonlySet<string>; readonly formulas: ReadonlyMap<string, string | undefined>; readonly uploads: ReadonlyMap<string, string> }>();
  #nomadCaptures = new Map<string, { readonly projectId: string; readonly revision: number; readonly recordId: string; readonly capturedAt: string; readonly record: unknown; readonly licenseEligible: boolean }>();
  #nomadSearchGeneration = 0;
  #nomadLoadGeneration = 0;
  constructor(project: WorkbenchProjectSession, environment: BrowserR1Environment, backend: ProjectBackend, options: R1WorkbenchOptions, restore: boolean, warnings: string[]) {
    this.project = project; this.environment = environment; this.#backend = backend; this.identity = Object.freeze({ ...options.identity }); this.warnings = Object.freeze(warnings);
    if (restore) for (const run of project.state.project.runs) for (const summary of run.artifacts) this.#authorized.set(summary.id, { summary, source: run.source });
    this.restoredArtifacts = restore ? project.state.project.runs.at(-1)?.artifacts ?? [] : [];
  }
  get state(): ProjectState { return this.project.state; }
  get sharedMaterialStudyReadback(): { readonly records: readonly JsonRecord[]; readonly issues: readonly JsonRecord[] } { return this.#sharedStudyReadback; }
  get mgoProcessReadback(): { readonly routes: readonly JsonRecord[]; readonly worksheets: readonly JsonRecord[]; readonly worksheetForms: readonly JsonRecord[]; readonly subtotalSummaries: readonly JsonRecord[]; readonly scenarioSummaries: readonly JsonRecord[]; readonly eiaPriceReferences: readonly JsonRecord[]; readonly eiaPriceReferenceIssues: readonly JsonRecord[]; readonly supplierPriceReferences: readonly JsonRecord[]; readonly supplierPriceReferenceIssues: readonly JsonRecord[]; readonly routeCostComparisons: readonly JsonRecord[]; readonly routeCostComparisonSummaries: readonly JsonRecord[]; readonly routeCostComparisonIssues: readonly JsonRecord[]; readonly phaseFormObservations: readonly JsonRecord[]; readonly phaseFormIssues: readonly JsonRecord[]; readonly processFlowInputs: readonly JsonRecord[]; readonly processFlowInputIssues: readonly JsonRecord[]; readonly issues: readonly JsonRecord[] } { return this.#mgoProcessReadback; }
  get studyProcessLinkReadback(): { readonly links: readonly JsonRecord[]; readonly issues: readonly JsonRecord[] } { return this.#studyProcessLinkReadback; }
  get transportSourceObservationReadback(): { readonly observations: readonly JsonRecord[]; readonly issues: readonly JsonRecord[] } { return this.#transportSourceObservationReadback; }
  get externalStructureReadback(): { readonly references: readonly JsonRecord[]; readonly issues: readonly JsonRecord[] } { return this.#externalStructureReadback; }
  get input(): InputSnapshot { return this.project.document.input; }
  #assertBindings(): void {
    if (!samePacks(this.project.document.packs, this.environment.packs)) mismatch('Saved pack versions/hashes differ from the native environment; reopen with exact dependencies');
    const input = this.input, expected = this.environment.input;
    if (input.schemaId !== expected.schemaId || input.schemaVersion !== expected.schemaVersion || input.schemaHash !== expected.schemaHash) mismatch('Saved input schema differs from the native environment; reopen the project');
  }
  authorize(metadata: ArtifactMetadata): boolean {
    const expected = this.#authorized.get(metadata.summary.id);
    return Boolean(expected && canonicalJson(expected.summary) === canonicalJson(metadata.summary) && canonicalJson(expected.source) === canonicalJson(metadata.source));
  }
  native(options: Omit<R1NativeOptions, 'services'>): R1NativeRun { return createR1NativeRun({ ...options, services: this.environment.services }); }
  document(source: SourceSnapshot, input: InputSnapshot = this.input): ProjectDocument { return { ...this.project.document, source, input }; }
  async capture(runId: string, source: SourceSnapshot, input: InputSnapshot = this.input): Promise<void> { this.#assertBindings(); await this.project.capture(runId, this.document(source, input)); }
  async save(source: SourceSnapshot, input: InputSnapshot = this.input): Promise<void> { this.#assertBindings(); await this.project.updateSourceInput(source, input); }
  async #openSharedStudyCatalogue(): Promise<NativeCatalogue> {
    this.#assertBindings();
    if (this.#sharedStudyCatalogue) return this.#sharedStudyCatalogue;
    const catalogue = await this.environment.services.catalogues.open('jarvis-curated@1');
    const snapshot = catalogueSnapshot(catalogue);
    const pin = this.project.document.packs.find(pack => pack.id === snapshot.manifest.id);
    if (!pin || pin.version !== snapshot.manifest.version || pin.manifestSHA256 !== snapshot.coverage.manifestSHA256
      || snapshot.coverage.content !== 'real') mismatch('The registered real catalogue is not pinned by this project revision');
    this.#sharedStudyCatalogue = catalogue;
    return catalogue;
  }
  async listSharedMaterialStudyChoices(): Promise<readonly JsonRecord[]> {
    const snapshot = catalogueSnapshot(await this.#openSharedStudyCatalogue());
    const choices: JsonRecord[] = [];
    for (const phase of [...snapshot.tables.phases.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) {
      if (!snapshot.tables.compositions.has(phase.compositionId)) continue;
      for (const structureId of phase.structureIds) {
        const structure = snapshot.tables.structures.get(structureId);
        if (!structure || structure.phaseId !== phase.id) continue;
        const originals = structure.provenance.sources.flatMap(source => source.originalRecord ? [source.originalRecord] : []);
        choices.push({ phaseId: phase.id, structureId, formulaLabel: phase.formulaLabel, phaseLabel: phase.label,
          originalRecordIds: originals, externalPhaseMapping: structure.symmetry.externalPhaseMapping ?? 'unknown' });
      }
    }
    return Object.freeze(choices.map(value => Object.freeze(value)));
  }
  async #bindSharedStudy(selection: SharedMaterialStudySelection): Promise<JsonRecord> {
    const catalogue = await this.#openSharedStudyCatalogue(), snapshot = catalogueSnapshot(catalogue);
    const core = bindSharedMaterialStudy(snapshot, selection);
    const structure = catalogue.get('structures', selection.structureId);
    const structureSHA256 = await this.environment.services.hashText(canonicalPackJson(structure));
    return sealSharedMaterialStudy(core, structureSHA256, this.environment.services.hashText);
  }
  async #readSharedMaterialStudies(): Promise<{ records: readonly JsonRecord[]; issues: readonly JsonRecord[] }> {
    const candidates = this.project.document.authoredRecords.filter(value => value.kind === 'shared-material-study');
    if (!candidates.length) return { records: [], issues: [] };
    try { await this.#openSharedStudyCatalogue(); }
    catch { return { records: [], issues: [{ status: 'invalid', reason: 'Registered source pack is unavailable for reopening.' }] }; }
    const snapshot = catalogueSnapshot(this.#sharedStudyCatalogue!), records: JsonRecord[] = [], issues: JsonRecord[] = [];
    const hashes = candidates.map(value => typeof value.bindingSHA256 === 'string' ? value.bindingSHA256 : 'invalid');
    const duplicateHashes = new Set(hashes.filter((value, index) => hashes.indexOf(value) !== index));
    for (const value of candidates) {
      try {
        if (!await verifySharedMaterialStudyRecord(value, this.environment.services.hashText)) throw new Error('Record binding hash failed.');
        if (duplicateHashes.has(String(value.bindingSHA256))) throw new Error('Duplicate source binding record.');
        const material = value.material as JsonRecord;
        const selection: SharedMaterialStudySelection = { phaseId: String(material.phaseId), structureId: String(material.structureId),
          requestedConditions: value.requestedConditions as Record<string, string | number | boolean> };
        const expected = await this.#bindSharedStudy(selection);
        if (canonicalPackJson(expected) !== canonicalPackJson(value) || snapshot.coverage.manifestSHA256 !== (value.pack as JsonRecord).manifestSHA256) {
          throw new Error('Stored record differs from its registered source rows.');
        }
        records.push(value);
      } catch {
        issues.push({ status: 'invalid', phaseId: jsonRecord(value.material) && typeof value.material.phaseId === 'string' ? value.material.phaseId : 'unknown',
          structureId: jsonRecord(value.material) && typeof value.material.structureId === 'string' ? value.material.structureId : 'unknown',
          reason: 'Saved source binding failed integrity or current-pack revalidation; retained bytes were not changed.' });
      }
    }
    return { records: Object.freeze(records), issues: Object.freeze(issues) };
  }
  async refreshSharedMaterialStudyReadback(): Promise<void> { this.#sharedStudyReadback = await this.#readSharedMaterialStudies(); }
  async readSharedMaterialStudyStructure(projectId: string, expectedRevision: number, bindingSHA256: string): Promise<Structure> {
    const before = this.project.state.project;
    if (projectId !== before.id || expectedRevision !== before.revision || !/^[a-f0-9]{64}$/.test(bindingSHA256)) {
      mismatch('The selected saved study belongs to a stale project revision or is not a valid binding.');
    }
    this.#assertBindings();
    const readback = await this.#readSharedMaterialStudies();
    const after = this.project.state.project;
    if (after.id !== before.id || after.revision !== before.revision) mismatch('The active project changed before its source structure could be reopened.');
    this.#sharedStudyReadback = readback;
    const saved = this.project.document.authoredRecords.filter(value => value.kind === 'shared-material-study'
      && value.bindingSHA256 === bindingSHA256);
    const validated = readback.records.filter(value => value.bindingSHA256 === bindingSHA256);
    if (saved.length !== 1 || validated.length !== 1 || canonicalPackJson(saved[0]) !== canonicalPackJson(validated[0])) {
      mismatch('The selected saved study is missing, duplicated, or failed current-source revalidation.');
    }
    const snapshot = catalogueSnapshot(await this.#openSharedStudyCatalogue());
    const structure = await resolveSharedMaterialStudyStructure(snapshot, validated[0], this.environment.services.hashText);
    const finalState = this.project.state.project;
    if (finalState.id !== projectId || finalState.revision !== expectedRevision) mismatch('The active project changed while its source structure was being resolved.');
    return structure;
  }
  async saveSharedMaterialStudy(selection: SharedMaterialStudySelection, expectedProjectRevision: number): Promise<{ record: JsonRecord; state: ProjectState; created: boolean }> {
    const savedRecord = await this.#bindSharedStudy(selection);
    const existing = this.project.document.authoredRecords.filter(value => value.kind === 'shared-material-study');
    const same = await findReusableSharedMaterialStudy(existing, savedRecord, this.environment.services.hashText);
    const appended = await this.project.appendAuthoredRecords(expectedProjectRevision, same ? [] : [savedRecord]);
    await this.refreshSharedMaterialStudyReadback();
    return { record: same ?? savedRecord, state: appended.state, created: !same };
  }
  async refreshMgoProcessReadback(): Promise<void> {
    const refreshProjectId = this.state.project.id, refreshRevision = this.state.project.revision;
    const authored = this.project.document.authoredRecords;
    const routeReadback = await resolveMgoLiteratureRouteReferences(authored, this.environment.services.hashText);
    const eiaPriceReadback = await resolveMgoEiaIndustrialPriceReferences(authored, refreshProjectId, this.environment.services.contracts, this.environment.services.hashText);
    const supplierPriceReadback = await resolveMgoSupplierCataloguePriceReferences(authored, refreshProjectId, this.environment.services.hashText);
    const money = this.environment.services.createMoney();
    const worksheetHistory = validateMgoCostWorksheetHistory(authored, money);
    const routes: JsonRecord[] = [...routeReadback.routes], worksheets: JsonRecord[] = [], issues: JsonRecord[] = [...routeReadback.issues];
    const batchIIRoutes = routes.filter(value => value.id === mgoRouteReferenceId);
    if (!worksheetHistory.valid) issues.push({ kind: 'cost-worksheet', status: 'invalid', reason: worksheetHistory.issues.join(' '),
      preservedRecordCount: worksheetHistory.recordCount, affectedPositions: [...worksheetHistory.invalidPositions] });
    else if (worksheetHistory.recordCount && batchIIRoutes.length !== 1) issues.push({ kind: 'cost-worksheet', status: 'invalid', reason: 'The exact Batch II source-bound route is required before its separate cost worksheet can be read.',
      preservedRecordCount: worksheetHistory.recordCount });
    else if (batchIIRoutes.length === 1) worksheets.push(...worksheetHistory.worksheets);
    const subtotalSummaries = worksheets.map(worksheet => ({ worksheetId: worksheet.id, summary: summarizeMgoCostWorksheet(worksheet, money) as unknown as JsonRecord }));
    const scenarioSummaries = worksheets.filter(worksheet => Object.hasOwn(worksheet, 'scenarioCases')).map(worksheet => ({ worksheetId: worksheet.id,
      summary: summarizeMgoCostScenarios(worksheet, money) as unknown as JsonRecord }));
    const worksheetForms = worksheets.map(worksheet => ({ worksheetId: worksheet.id, form: initializeMgoCostWorksheetForm(worksheet, money) as unknown as JsonRecord }));
    const routeCostReadback = await resolveMgoRouteCostScenarioComparisons(authored, refreshProjectId, money, this.environment.services.hashText, this.environment.services.contracts);
    const phaseForm = await resolveMgoPhaseFormObservations(authored, refreshProjectId, routes, this.environment.services.hashText);
    const processFlow = await resolveMgoProcessFlowInputs(authored, refreshProjectId, routes, this.environment.services.hashText);
    if (this.state.project.id !== refreshProjectId || this.state.project.revision !== refreshRevision) {
      this.#mgoProcessReadback = { routes: [], worksheets: [], worksheetForms: [], subtotalSummaries: [], scenarioSummaries: [], eiaPriceReferences: [], eiaPriceReferenceIssues: [...eiaPriceReadback.issues], supplierPriceReferences: [], supplierPriceReferenceIssues: [...supplierPriceReadback.issues],
        routeCostComparisons: [], routeCostComparisonSummaries: [], routeCostComparisonIssues: [{ kind: 'route-cost-comparison', status: 'stale-readback', reason: 'Project revision changed during comparison readback; saved bytes remain unchanged.' }],
        phaseFormObservations: [], phaseFormIssues: [{ kind: 'phase-form-observation', status: 'stale-readback', reason: 'Project revision changed during phase/form readback; saved bytes remain unchanged.' }],
        processFlowInputs: [], processFlowInputIssues: [{ kind: 'mgo-process-flow-input', status: 'stale-readback', reason: 'Project revision changed during process-flow input readback; saved bytes remain unchanged.' }], issues };
      return;
    }
    this.#mgoProcessReadback = { routes: Object.freeze(routes), worksheets: Object.freeze(worksheets), worksheetForms: Object.freeze(worksheetForms),
      subtotalSummaries: Object.freeze(subtotalSummaries), scenarioSummaries: Object.freeze(scenarioSummaries),
      eiaPriceReferences: Object.freeze([...eiaPriceReadback.references]), eiaPriceReferenceIssues: Object.freeze([...eiaPriceReadback.issues]),
      supplierPriceReferences: Object.freeze([...supplierPriceReadback.references]), supplierPriceReferenceIssues: Object.freeze([...supplierPriceReadback.issues]),
      routeCostComparisons: Object.freeze([...routeCostReadback.comparisons]), routeCostComparisonSummaries: Object.freeze([...routeCostReadback.summaries]),
      routeCostComparisonIssues: Object.freeze([...routeCostReadback.issues]),
      phaseFormObservations: Object.freeze([...phaseForm.observations]), phaseFormIssues: Object.freeze([...phaseForm.issues]),
      processFlowInputs: Object.freeze([...processFlow.inputs]), processFlowInputIssues: Object.freeze([...processFlow.issues]), issues: Object.freeze(issues) };
    this.#studyProcessLinkReadback = await resolveStudyProcessReferenceLinks(authored, this.state.project.id,
      this.#sharedStudyReadback.records, routes, worksheets, this.environment.services.hashText);
  }
  async refreshTransportSourceObservationReadback(): Promise<void> {
    this.#transportSourceObservationReadback = await resolveTransportSourceObservationReferences(
      this.project.document.authoredRecords, this.state.project.id, this.environment.services.hashText);
  }
  async refreshExternalStructureReferenceReadback(): Promise<void> {
    this.#externalStructureReadback = await resolveExternalStructureReferences(this.project.document.authoredRecords,
      this.state.project.id, this.environment.services.hashText);
  }
  async searchExternalPeriodicStructures(query: string, projectId: string, expectedRevision: number, signal: AbortSignal): Promise<JsonRecord> {
    const before = this.state.project;
    if (typeof query !== 'string' || query.length > 120 || !query.trim() || projectId !== before.id || expectedRevision !== before.revision || signal.aborted) mismatch('External structure search requires the active project revision and a bounded query.');
    const generation = ++this.#nomadSearchGeneration, searchId = crypto.randomUUID();
    this.#nomadSearches.clear(); this.#nomadCaptures.clear();
    const formulaSearch = parseFormula(query) !== null;
    const returned = formulaSearch
      ? await this.#nomadClient.searchPublicNomadFormula(query, { signal })
      : await this.#nomadClient.search(query, { signal });
    const after = this.state.project;
    if (signal.aborted || generation !== this.#nomadSearchGeneration || after.id !== projectId || after.revision !== expectedRevision) mismatch('Project changed, search was superseded or cancelled before NOMAD results could be presented.');
    if (!Array.isArray(returned) || returned.length > 30) mismatch('NOMAD result count exceeded the source client bound.');
    const results = returned.map(validateExternalStructureSearchResult), ids = new Set(results.map(value => String(value.id)));
    if (ids.size !== results.length) mismatch('NOMAD search returned duplicate entry IDs; choose a refreshed result set.');
    const uploads = new Map<string, string>();
    const formulas = new Map(results.map(value => {
      const metadata = jsonRecord(value.metadata) ? value.metadata : {};
      const formula = typeof metadata.reducedFormula === 'string' && metadata.reducedFormula.trim()
        ? metadata.reducedFormula : typeof metadata.chemicalFormula === 'string' && metadata.chemicalFormula.trim() ? metadata.chemicalFormula : undefined;
      if (formulaSearch) {
        if (!formula || typeof metadata.uploadId !== 'string' || !metadata.uploadId.length || metadata.uploadId.length > 128)
          mismatch('NOMAD formula search did not supply a complete entry and upload identity.');
        uploads.set(String(value.id), metadata.uploadId);
      }
      return [String(value.id), formula] as const;
    }));
    this.#nomadSearches.clear(); this.#nomadCaptures.clear();
    this.#nomadSearches.set(searchId, { projectId, revision: expectedRevision, ids, formulas, uploads });
    return { searchId, results };
  }
  async loadExternalPeriodicStructure(searchId: string, recordId: string, projectId: string, expectedRevision: number, signal: AbortSignal): Promise<JsonRecord> {
    const before = this.state.project, search = this.#nomadSearches.get(searchId);
    if (!search || search.projectId !== projectId || search.revision !== expectedRevision || !search.ids.has(recordId)
      || projectId !== before.id || expectedRevision !== before.revision || signal.aborted) mismatch('Selected NOMAD search result is missing, stale or belongs to another project revision.');
    const generation = ++this.#nomadLoadGeneration;
    const loaded = await this.#nomadClient.loadSelectedNomadEntry(recordId, search.formulas.get(recordId), { signal, expectedUploadId: search.uploads.get(recordId) });
    const after = this.state.project;
    if (signal.aborted || generation !== this.#nomadLoadGeneration || this.#nomadSearches.get(searchId) !== search || after.id !== projectId || after.revision !== expectedRevision) mismatch('Project changed, selection was superseded or retrieval was cancelled before the selected structure could be shown.');
    const inspected = inspectExternalStructureRecord(loaded);
    if (inspected.id !== recordId || !search.ids.has(inspected.id)) mismatch('Loaded NOMAD identity does not match the selected search result.');
    const captureId = crypto.randomUUID(), capturedAt = new Date().toISOString(), captured = cloneFrozenExternalStructureRecord(loaded);
    this.#nomadCaptures.clear(); this.#nomadCaptures.set(captureId, { projectId, revision: expectedRevision, recordId, capturedAt, record: captured, licenseEligible: inspected.licenseEligible });
    return { captureId, projectId, projectRevision: expectedRevision, capturedAt, record: JSON.parse(JSON.stringify(captured)) as JsonRecord,
      licenseEligible: inspected.licenseEligible, rightsMessage: inspected.rightsMessage };
  }
  async saveExternalPeriodicStructureReference(captureId: string, projectId: string, expectedRevision: number): Promise<{ record: JsonRecord; state: ProjectState; created: boolean }> {
    const capture = this.#nomadCaptures.get(captureId);
    const currentCapture = () => {
      const latest = this.state.project;
      if (!capture || this.#nomadCaptures.get(captureId) !== capture || !externalStructureCaptureIsCurrent(capture, projectId, expectedRevision, latest)) mismatch('Structure capture is stale or belongs to another active project revision.');
      return capture;
    };
    const selectedCapture = currentCapture();
    if (!selectedCapture.licenseEligible) mismatch('No recognized source-declared CC BY 4.0 basis; structure remains transient and was not retained.');
    const proposed = await createExternalStructureReference({ projectId, expectedRevision, capturedAt: selectedCapture.capturedAt,
      clientRecord: selectedCapture.record, hashText: this.environment.services.hashText });
    currentCapture();
    const existing = this.project.document.authoredRecords.filter(value => value.kind === 'external-periodic-structure-reference');
    if (existing.filter(value => value.id === proposed.id).length > 1) mismatch('Duplicate NOMAD references are present; stored bytes were preserved without repair.');
    const same = exactExternalStructureReference(existing, proposed);
    if (same) {
      const readback = await resolveExternalStructureReferences([same], projectId, this.environment.services.hashText);
      currentCapture();
      if (readback.references.length !== 1 || !sameExternalStructureRepresentation(same, proposed)) mismatch('Existing NOMAD reference conflicts with the captured source representation.');
      return { record: same, state: this.state, created: false };
    }
    if (existing.some(value => value.providerRecordId === selectedCapture.recordId)) mismatch('A different retained representation for this NOMAD entry already exists; stored bytes were not changed.');
    const appended = await this.project.appendAuthoredRecords(expectedRevision, [proposed]);
    if (appended.state.project.id !== projectId || appended.state.project.revision !== expectedRevision + 1 || this.#nomadCaptures.get(captureId) !== capture) mismatch('Project changed during NOMAD reference append; retained bytes require readback.');
    await this.refreshExternalStructureReferenceReadback();
    const afterReadback = this.state.project;
    if (afterReadback.id !== projectId || afterReadback.revision !== expectedRevision + 1 || this.#nomadCaptures.get(captureId) !== capture) mismatch('Project changed during NOMAD reference readback.');
    if (!this.#externalStructureReadback.references.some(value => value.id === proposed.id && value.recordSHA256 === proposed.recordSHA256)) mismatch('Saved NOMAD reference failed project readback validation.');
    this.#nomadCaptures.delete(captureId);
    return { record: proposed, state: appended.state, created: true };
  }
  async saveTransportSourceObservation(expectedProjectRevision: number): Promise<{ record: JsonRecord; state: ProjectState; created: boolean }> {
    if (this.state.project.revision !== expectedProjectRevision) mismatch('Project revision changed before the source observation was prepared');
    await this.refreshTransportSourceObservationReadback();
    const plan = await planTransportSourceObservationAppend(this.project.document.authoredRecords, this.state.project.id, this.environment.services.hashText);
    const appended = await this.project.appendAuthoredRecords(expectedProjectRevision, plan.created ? [plan.record] : []);
    await this.refreshTransportSourceObservationReadback();
    return { record: plan.record, state: appended.state, created: plan.created };
  }
  async saveStudyProcessReferenceLink(studyBindingSHA256: string, worksheetId: string, expectedProjectRevision: number): Promise<{ link: JsonRecord; state: ProjectState; created: boolean }> {
    const currentRevision = this.state.project.revision;
    if (currentRevision !== expectedProjectRevision) mismatch('Project revision changed before the documentary link was prepared');
    await this.refreshSharedMaterialStudyReadback();
    await this.refreshMgoProcessReadback();
    const study = this.#sharedStudyReadback.records.find(value => value.bindingSHA256 === studyBindingSHA256
      && jsonRecord(value.material) && value.material.formulaLabel === 'MgO');
    const batchIIRoutes = this.#mgoProcessReadback.routes.filter(value => value.id === mgoRouteReferenceId);
    const route = batchIIRoutes.length === 1 ? batchIIRoutes[0] : undefined;
    const worksheet = this.#mgoProcessReadback.worksheets.find(value => value.id === worksheetId);
    if (!study || !route || !worksheet) mismatch('Choose one currently revalidated project study and worksheet with its documentary MgO route');
    const link = await buildStudyProcessReferenceLink(this.state.project.id, study, route, worksheet, this.environment.services.hashText);
    const authored = this.project.document.authoredRecords;
    const existing = authored.filter(value => value.kind === 'study-process-reference-link');
    if (existing.length > 1) mismatch('Multiple documentary links are present; saved records were preserved without repair');
    if (existing.length === 1 && canonicalPackJson(existing[0]) !== canonicalPackJson(link)) mismatch('A different documentary link is already saved; saved records were preserved');
    const proposed = existing.length ? existing : [link];
    const resolved = await resolveStudyProcessReferenceLinks([...authored.filter(value => value.kind !== 'study-process-reference-link'), ...proposed],
      this.state.project.id, this.#sharedStudyReadback.records, this.#mgoProcessReadback.routes, this.#mgoProcessReadback.worksheets, this.environment.services.hashText);
    if (resolved.links.length !== 1 || resolved.issues.length) mismatch('Documentary link references failed current project readback validation');
    const appended = await this.project.appendAuthoredRecords(expectedProjectRevision, existing.length ? [] : [link]);
    await this.refreshMgoProcessReadback();
    return { link: existing[0] ?? link, state: appended.state, created: existing.length === 0 };
  }
  async saveMgoLiteratureRouteReference(input: MgoCostWorksheetInput, rationale: string, renderedProjectId: string,
    renderedProjectRevision: number, ensureActive: () => void): Promise<{ route: JsonRecord; worksheet: JsonRecord; state: ProjectState; created: boolean }> {
    assertMgoRouteCallerContext(renderedProjectId, renderedProjectRevision, this.state.project.id, this.state.project.revision);
    ensureActive();
    const route = await sealMgoLiteratureRouteReference(this.environment.services.hashText);
    assertMgoRouteCallerContext(renderedProjectId, renderedProjectRevision, this.state.project.id, this.state.project.revision);
    ensureActive();
    const authored = this.project.document.authoredRecords;
    const priorRoutes = authored.filter(value => value.kind === 'literature-process-route-reference' && value.id === mgoRouteReferenceId);
    const existingValid = priorRoutes.length !== 1 || await verifyMgoLiteratureRouteReference(priorRoutes[0], this.environment.services.hashText);
    assertMgoRouteCallerContext(renderedProjectId, renderedProjectRevision, this.state.project.id, this.state.project.revision);
    ensureActive();
    if (priorRoutes.length > 1 || !existingValid) mismatch('An existing MgO route reference is invalid; it was retained without replacement');
    const savedRoute = priorRoutes[0] ?? route;
    const money = this.environment.services.createMoney();
    const worksheetHistory = validateMgoCostWorksheetHistory(authored, money);
    if (!worksheetHistory.valid) mismatch(`An existing MgO cost worksheet history is invalid (${worksheetHistory.issues.join(' ')}); stored records remain unchanged`);
    const plannedWorksheet = prepareMgoCostWorksheetAppend(worksheetHistory, input, rationale, money);
    const worksheet = plannedWorksheet.worksheet;
    const sameWorksheet = !plannedWorksheet.created;
    const additions = [...(priorRoutes.length ? [] : [savedRoute]), ...(sameWorksheet ? [] : [worksheet])];
    const appended = await this.project.appendAuthoredRecords(renderedProjectRevision, additions);
    await this.refreshMgoProcessReadback();
    return { route: savedRoute, worksheet, state: appended.state, created: priorRoutes.length === 0 };
  }
  async saveMgoDolomiteLiteratureRouteReference(renderedProjectId: string, renderedProjectRevision: number,
    ensureActive: () => void): Promise<{ route: JsonRecord; state: ProjectState; created: boolean }> {
    const before = this.state.project;
    assertMgoRouteCallerContext(renderedProjectId, renderedProjectRevision, before.id, before.revision);
    ensureActive();
    const route = await sealMgoLiteratureRouteReference(this.environment.services.hashText, mgoDolomiteRouteReferenceId);
    const afterHash = this.state.project;
    assertMgoRouteCallerContext(renderedProjectId, renderedProjectRevision, afterHash.id, afterHash.revision);
    ensureActive();
    const authored = this.project.document.authoredRecords;
    const existing = authored.filter(value => value.kind === 'literature-process-route-reference' && value.id === mgoDolomiteRouteReferenceId);
    const existingValid = existing.length !== 1 || await verifyMgoLiteratureRouteReference(existing[0], this.environment.services.hashText);
    assertMgoRouteCallerContext(renderedProjectId, renderedProjectRevision, this.state.project.id, this.state.project.revision);
    ensureActive();
    if (existing.length > 1 || !existingValid) {
      mismatch('An existing dolomite route reference is duplicated or invalid; its saved bytes were retained.');
    }
    const savedRoute = existing[0] ?? route;
    if (existing.length && canonicalPackJson(savedRoute) !== canonicalPackJson(route)) mismatch('The saved dolomite route conflicts with the current source contract; its bytes were retained.');
    const appended = await this.project.appendAuthoredRecords(renderedProjectRevision, existing.length ? [] : [route]);
    await this.refreshMgoProcessReadback();
    const readback = this.#mgoProcessReadback.routes.filter(value => value.id === mgoDolomiteRouteReferenceId);
    if (readback.length !== 1 || canonicalPackJson(readback[0]) !== canonicalPackJson(savedRoute)) mismatch('The saved dolomite route failed current project readback; original bytes remain preserved.');
    return { route: readback[0], state: appended.state, created: existing.length === 0 };
  }
  async saveMgoRouteCostScenarioComparison(input: MgoRouteCostScenarioComparisonInput, renderedProjectId: string, renderedProjectRevision: number,
    ensureActive: () => void): Promise<{ comparison: JsonRecord; state: ProjectState; created: boolean }> {
    assertMgoRouteCallerContext(renderedProjectId, renderedProjectRevision, this.state.project.id, this.state.project.revision);
    ensureActive();
    if (input.projectId !== renderedProjectId) mismatch('A route comparison must be bound to the project shown by its save control.');
    const money = this.environment.services.createMoney();
    const authored = this.project.document.authoredRecords;
    const planned = await planVerifiedMgoRouteCostScenarioComparisonAppend(authored, renderedProjectId, input, money, this.environment.services.hashText, this.environment.services.contracts);
    assertMgoRouteCallerContext(renderedProjectId, renderedProjectRevision, this.state.project.id, this.state.project.revision);
    ensureActive();
    const comparison = planned.created
      ? await sealMgoRouteCostScenarioComparison({ projectId: input.projectId, currency: input.currency, priceDate: input.priceDate, location: input.location,
        rationale: input.rationale, cases: input.cases }, Number(planned.record.version), money, this.environment.services.hashText)
      : planned.record;
    assertMgoRouteCallerContext(renderedProjectId, renderedProjectRevision, this.state.project.id, this.state.project.revision);
    ensureActive();
    const currentPlan = await planVerifiedMgoRouteCostScenarioComparisonAppend(this.project.document.authoredRecords, renderedProjectId, input, money, this.environment.services.hashText, this.environment.services.contracts);
    assertMgoRouteCallerContext(renderedProjectId, renderedProjectRevision, this.state.project.id, this.state.project.revision);
    ensureActive();
    const samePlan = currentPlan.created === planned.created && canonicalPackJson(currentPlan.record) === canonicalPackJson(planned.record);
    const { bindingSHA256: _digest, ...sealedBody } = comparison;
    const sameSealedRecord = !planned.created || canonicalPackJson(currentPlan.record) === canonicalPackJson(sealedBody);
    if (!samePlan || !sameSealedRecord) mismatch('Comparison history or source bindings changed during validation; no comparison was appended.');
    const beforeAppend = this.state.project;
    assertMgoRouteCallerContext(renderedProjectId, renderedProjectRevision, beforeAppend.id, beforeAppend.revision);
    ensureActive();
    const appended = await this.project.appendAuthoredRecords(renderedProjectRevision, planned.created ? [comparison] : []);
    await this.refreshMgoProcessReadback();
    const readback = this.#mgoProcessReadback.routeCostComparisons.filter(value => value.id === comparison.id);
    if (readback.length !== 1 || canonicalPackJson(readback[0]) !== canonicalPackJson(comparison)) mismatch('Comparison save completed, but the current project readback did not validate it; original bytes remain preserved.');
    return { comparison: readback[0], state: appended.state, created: planned.created };
  }
  async saveMgoEiaIndustrialPriceReference(renderedProjectId: string, renderedProjectRevision: number, ensureActive: () => void, referenceId?: string): Promise<{ reference: JsonRecord; state: ProjectState; created: boolean }> {
    return saveMgoEiaIndustrialPriceReference({
      renderedProjectId, renderedProjectRevision, referenceId,
      getState: () => this.state,
      getAuthoredRecords: () => this.project.document.authoredRecords,
      appendAuthoredRecords: (expectedRevision, additions) => this.project.appendAuthoredRecords(expectedRevision, additions),
      refreshReadback: async () => { await this.refreshMgoProcessReadback(); return this.#mgoProcessReadback.eiaPriceReferences; },
      contracts: this.environment.services.contracts, hashText: this.environment.services.hashText, ensureActive,
    });
  }
  async saveMgoSupplierCataloguePriceReference(renderedProjectId: string, renderedProjectRevision: number, ensureActive: () => void): Promise<{ reference: JsonRecord; state: ProjectState; created: boolean }> {
    return saveMgoSupplierCataloguePriceReference({
      renderedProjectId, renderedProjectRevision,
      getState: () => this.state,
      getAuthoredRecords: () => this.project.document.authoredRecords,
      appendAuthoredRecords: (expectedRevision, additions) => this.project.appendAuthoredRecords(expectedRevision, additions),
      refreshReadback: async () => { await this.refreshMgoProcessReadback(); return this.#mgoProcessReadback.supplierPriceReferences; },
      hashText: this.environment.services.hashText, ensureActive,
    });
  }
  async saveMgoProcessFlowInputs(draft: unknown, routeId: string, routeBindingSHA256: string,
    renderedProjectId: string, renderedProjectRevision: number, ensureActive: () => void): Promise<{ record: JsonRecord; state: ProjectState; created: boolean }> {
    assertMgoRouteCallerContext(renderedProjectId, renderedProjectRevision, this.state.project.id, this.state.project.revision);
    ensureActive();
    await this.refreshMgoProcessReadback();
    return saveMgoProcessFlowInput({
      renderedProjectId, renderedProjectRevision, routeId, routeBindingSHA256, draft,
      getState: () => this.state,
      getAuthoredRecords: () => this.project.document.authoredRecords,
      getRoutes: () => this.#mgoProcessReadback.routes,
      appendAuthoredRecords: (expectedRevision, additions) => this.project.appendAuthoredRecords(expectedRevision, additions),
      refreshReadback: async () => { await this.refreshMgoProcessReadback(); return this.#mgoProcessReadback.processFlowInputs; },
      hashText: this.environment.services.hashText, ensureActive,
    });
  }
  async assessMgoProcessFlowInputs(inputId: string, routeId: string, routeBindingSHA256: string,
    renderedProjectId: string, renderedProjectRevision: number, ensureActive: () => void): Promise<{ record: JsonRecord; result: JsonRecord; projectId: string; revision: number }> {
    assertMgoRouteCallerContext(renderedProjectId, renderedProjectRevision, this.state.project.id, this.state.project.revision);
    ensureActive();
    await this.refreshMgoProcessReadback();
    const assessed = await assessSavedMgoProcessFlowInput({
      renderedProjectId, renderedProjectRevision, inputId, routeId, routeBindingSHA256,
      getState: () => this.state,
      getAuthoredRecords: () => this.project.document.authoredRecords,
      getRoutes: () => this.#mgoProcessReadback.routes,
      hashText: this.environment.services.hashText, ensureActive,
      assess: (scenario: MaterialFlowScenario, flowContext: MgoProcessFlowContextInput) => {
        const reactionRecords = new Map(scenario.operations.flatMap(operation => operation.reaction ? [[operation.reaction.id, operation.reaction] as const] : []));
        const context: MaterialFlowContext = { ...flowContext, reactionRecords };
        return assessR1Product(scenario, context, this.environment.services) as unknown as JsonRecord;
      },
    });
    return { ...assessed, result: assessed.result as JsonRecord };
  }
  async saveMgoPhaseFormObservation(renderedProjectId: string, renderedProjectRevision: number, routeBindingSHA256: string): Promise<{ observation: JsonRecord; state: ProjectState; created: boolean }> {
    const before = this.state.project;
    assertMgoPhaseFormCallerContext(renderedProjectId, renderedProjectRevision, before.id, before.revision);
    if (typeof routeBindingSHA256 !== 'string' || !/^[a-f0-9]{64}$/.test(routeBindingSHA256)) mismatch('Phase/form observation save requires the selected route digest.');
    const authored = this.project.document.authoredRecords;
    const candidates = authored.filter(value => value.kind === 'literature-process-route-reference' && value.id === mgoRouteReferenceId);
    if (candidates.length !== 1 || candidates[0].bindingSHA256 !== routeBindingSHA256
      || !await verifyMgoLiteratureRouteReference(candidates[0], this.environment.services.hashText)) mismatch('The selected Batch II route is missing, stale or invalid; no observation was saved.');
    assertMgoPhaseFormCallerContext(renderedProjectId, renderedProjectRevision, this.state.project.id, this.state.project.revision);
    const route = candidates[0];
    const planned = await planMgoPhaseFormObservationAppend(authored, renderedProjectId, route, this.environment.services.hashText);
    const afterHashing = this.state.project;
    assertMgoPhaseFormCallerContext(renderedProjectId, renderedProjectRevision, afterHashing.id, afterHashing.revision);
    const currentRoutes = this.project.document.authoredRecords.filter(value => value.kind === 'literature-process-route-reference' && value.id === mgoRouteReferenceId);
    if (currentRoutes.length !== 1
      || canonicalPackJson(currentRoutes[0]) !== canonicalPackJson(route)) mismatch('Project revision or saved route changed during observation validation; no observation was appended.');
    const appended = await this.project.appendAuthoredRecords(renderedProjectRevision, planned.created ? [planned.record] : []);
    await this.refreshMgoProcessReadback();
    if (this.#mgoProcessReadback.phaseFormObservations.length !== 1 || this.#mgoProcessReadback.phaseFormIssues.length) mismatch('Saved phase/form observation failed current project readback validation; original bytes remain preserved.');
    return { observation: this.#mgoProcessReadback.phaseFormObservations[0], state: appended.state, created: planned.created };
  }
  validateInputs(inputs: JsonRecord): void {
    inspectJson(inputs, { maxBytes: 524288, maxDepth: 64, maxNodes: 100000 });
    const values = inputs.costScenarios;
    if (Object.keys(inputs).join(',') !== 'costScenarios' || !values || typeof values !== 'object' || Array.isArray(values)
      || Object.keys(values).length < 1 || Object.keys(values).length > 16) throw new Error('Inputs do not match the approved R1 schema');
    const engine = this.environment.services.createEconomics();
    for (const [name, value] of Object.entries(values)) {
      if (!name.length || name.length > 128 || !value || typeof value !== 'object' || Array.isArray(value)
        || Object.keys(value).length > 128) throw new Error('Invalid named R1 cost scenario');
      engine.scenario(value);
    }
  }
  async importInert(data: JsonRecord): Promise<JsonRecord> {
    inspectJson(data, { maxBytes: automationLimits.responseBytes, maxDepth: 64, maxNodes: 100000 });
    const captured: JsonRecord = JSON.parse(JSON.stringify(data));
    let text: string;
    let expectedHash: string | undefined;
    if (Object.hasOwn(captured, 'format')) {
      if (Object.keys(captured).sort().join(',') !== 'bytes,encoding,format,sha256,text,version'
        || captured.format !== 'crystal-project-text' || captured.version !== 1 || captured.encoding !== 'utf-8'
        || typeof captured.text !== 'string' || typeof captured.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(captured.sha256)
        || typeof captured.bytes !== 'number' || !Number.isSafeInteger(captured.bytes) || captured.bytes < 0
        || captured.bytes > automationLimits.stagedExportBytes
        || new TextEncoder().encode(captured.text).length !== captured.bytes) throw new Error('Invalid portable project text envelope');
      text = captured.text;
      expectedHash = captured.sha256;
    } else {
      // Direct object imports retain their incoming insertion order; no sorting,
      // repair or rehash of the existing project history is performed here.
      text = JSON.stringify(captured);
    }
    const sha256 = await this.environment.services.hashText(text);
    if (expectedHash !== undefined && expectedHash !== sha256) throw new Error('Portable project text hash differs');
    const state = await this.project.store.import(text, 'project:import:' + crypto.randomUUID());
    return { projectId: state.project.id, revision: state.project.revision, imported: true,
      executed: false, activeProjectUnchanged: true, durability: state.durability,
      transferSHA256: sha256, transferBytes: new TextEncoder().encode(text).length,
      revisionHashes: state.project.revisions.map(revision => revision.hash),
      inputHashes: state.project.revisions.map(revision => revision.document.input.hash),
      runHashes: state.project.runs.map(run => run.hash), runInputHashes: state.project.runs.map(run => run.input.hash) };
  }
  async finalize(result: ControlledRunResult, native?: R1NativeRun): Promise<void> {
    this.#assertBindings();
    const manifest = await createProjectRunManifest({ result, identity: this.identity, packs: this.project.document.packs,
      nativeData: native?.manifestData() ?? { candidateProfile: true, partial: true, reason: 'Native validation did not initialize' }, hash: this.environment.services.hashText });
    await this.project.finalize(result, manifest);
  }
  async close(): Promise<void> { try { await this.#backend.close?.(); } finally { this.environment.close(); } }
}
export async function createR1Workbench(options: R1WorkbenchOptions, signal: AbortSignal): Promise<R1Workbench> {
  const environment = await createBrowserR1Environment(options.baseURL, signal, { allowLoopbackTestOrigin: options.allowLoopbackTestOrigin }); let backend: ProjectBackend | undefined;
  const warnings = [...environment.warnings], selected = options.project ?? { action: 'create' as const, id: 'project:' + crypto.randomUUID(), title: 'R1 local study' };
  try {
    try { const persistent = new NativeIndexedDbProjectBackend(); backend = persistent; await persistent.get(selected.id); }
    catch (error) { await backend?.close?.(); if (selected.action === 'open') throw error; backend = new MemoryProjectBackend(); warnings.push('Project storage is unavailable; this project is explicitly unsaved and must be exported.'); }
    if (!backend) throw new Error('Project backend did not initialize');
    const hash = environment.services.hashText, store = createOwnedProjectStore(backend, { hash, timestamp: () => new Date().toISOString() });
    let state: ProjectState;
    if (selected.action === 'open') state = await store.open(selected.id);
    else if (selected.action === 'import') {
      if (typeof selected.portable !== 'string') throw new Error('Portable project text required');
      state = await store.import(selected.portable, selected.id,
        imported => assertProjectImportCompatible(imported, environment.packs, environment.input, signal));
    }
    else state = await store.create(selected.id, selected.title ?? 'R1 local study', {
      source: { documentId: 'document:research', revision: 1, source: initialSource, hash: await hash(initialSource) }, input: environment.input, packs: environment.packs,
      priceOverrides: {}, authoredRecords: [], preferences: {} });
    const project = await WorkbenchProjectSession.open(store, state.project.id, state.project.title, state.project.revisions.at(-1)!.document);
    assertProjectImportCompatible(project.state.project, environment.packs, environment.input, signal);
    if (signal.aborted) throw Object.assign(new Error('Workbench startup cancelled'), { code: 'CANCELLED' });
    const workbench = new R1Workbench(project, environment, backend, options, selected.action === 'open', warnings);
    await workbench.refreshSharedMaterialStudyReadback();
    await workbench.refreshMgoProcessReadback();
    await workbench.refreshTransportSourceObservationReadback();
    await workbench.refreshExternalStructureReferenceReadback();
    return workbench;
  } catch (error) { await backend?.close?.(); environment.close(); throw error; }
}
