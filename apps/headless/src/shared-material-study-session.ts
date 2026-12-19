import type { JsonRecord, SharedStudyCostReadRequest, Structure } from '../../../packages/contracts/generated/dtos.js';
import type { ProjectState } from '../../../packages/projects/src/store.ts';
import type { WorkbenchProjectSession } from './project-session.ts';
import { catalogueSnapshot, type NativeCatalogue } from '../../../packages/data/src/catalogue.ts';
import { canonicalPackJson } from '../../../packages/data/src/pack.ts';
import { bindSharedMaterialStudy, findReusableSharedMaterialStudy, resolveSharedMaterialStudyStructure, sealSharedMaterialStudy, verifySharedMaterialStudyRecord, type SharedMaterialStudySelection } from '../../../packages/data/src/shared-material-study.ts';
import { summarizeMgoCostWorksheet } from '../../../packages/data/src/mgo-process-reference.ts';
import { FinancialArithmetic } from '../../../packages/economics/src/decimal.ts';
import { replayPortableSourceStudy } from './portable-source-study-replay.ts';

type Readback = { readonly records: readonly JsonRecord[]; readonly issues: readonly JsonRecord[] };
function mismatch(message: string): never { throw Object.assign(new Error(message), { code: 'DEPENDENCY_UNAVAILABLE' }); }
const jsonRecord = (value: unknown): value is JsonRecord => Boolean(value && typeof value === 'object' && !Array.isArray(value));

/** Native source-bound study custody, shared by the workbench and component checks. */
export class SharedMaterialStudySession {
  readonly project: WorkbenchProjectSession;
  readonly openCatalogue: () => Promise<NativeCatalogue>;
  readonly hashText: (text: string) => Promise<string>;
  readonly onReadback: (readback: Readback) => void;
  constructor(project: WorkbenchProjectSession, openCatalogue: () => Promise<NativeCatalogue>,
    hashText: (text: string) => Promise<string>, onReadback: (readback: Readback) => void) {
    this.project = project; this.openCatalogue = openCatalogue; this.hashText = hashText; this.onReadback = onReadback;
  }
  async #openCatalogue(): Promise<NativeCatalogue> {
    const catalogue = await this.openCatalogue(), snapshot = catalogueSnapshot(catalogue);
    const pin = this.project.document.packs.find(pack => pack.id === snapshot.manifest.id);
    if (!pin || pin.version !== snapshot.manifest.version || pin.manifestSHA256 !== snapshot.coverage.manifestSHA256
      || snapshot.coverage.content !== 'real') mismatch('The registered real catalogue is not pinned by this project revision');
    return catalogue;
  }
  async #bindSharedStudy(selection: SharedMaterialStudySelection): Promise<JsonRecord> {
    const catalogue = await this.#openCatalogue(), snapshot = catalogueSnapshot(catalogue);
    const core = bindSharedMaterialStudy(snapshot, selection);
    if (selection.specimenId !== undefined) return sealSharedMaterialStudy(core, null, this.hashText);
    const structure = catalogue.get('structures', selection.structureId);
    const structureSHA256 = await this.hashText(canonicalPackJson(structure));
    return sealSharedMaterialStudy(core, structureSHA256, this.hashText);
  }
  async #readSharedMaterialStudies(): Promise<{ records: readonly JsonRecord[]; issues: readonly JsonRecord[] }> {
    const candidates = this.project.document.authoredRecords.filter(value => value.kind === 'shared-material-study');
    if (!candidates.length) return { records: [], issues: [] };
    let catalogue: NativeCatalogue;
    try { catalogue = await this.#openCatalogue(); }
    catch { return { records: [], issues: [{ status: 'invalid', reason: 'Registered source pack is unavailable for reopening.' }] }; }
    const snapshot = catalogueSnapshot(catalogue), records: JsonRecord[] = [], issues: JsonRecord[] = [];
    const hashes = candidates.map(value => typeof value.bindingSHA256 === 'string' ? value.bindingSHA256 : 'invalid');
    const duplicateHashes = new Set(hashes.filter((value, index) => hashes.indexOf(value) !== index));
    for (const value of candidates) {
      try {
        if (!await verifySharedMaterialStudyRecord(value, this.hashText)) throw new Error('Record binding hash failed.');
        if (duplicateHashes.has(String(value.bindingSHA256))) throw new Error('Duplicate source binding record.');
        const material = value.material as JsonRecord;
        const requestedConditions = value.requestedConditions as SharedMaterialStudySelection['requestedConditions'];
        const selection: SharedMaterialStudySelection = value.version === 2
          ? { phaseId: String(material.phaseId), specimenId: String(material.specimenId), requestedConditions }
          : { phaseId: String(material.phaseId), structureId: String(material.structureId), requestedConditions };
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
  async refreshSharedMaterialStudyReadback(): Promise<void> { this.onReadback(await this.#readSharedMaterialStudies()); }
  async readSharedMaterialStudy(projectId: string, expectedRevision: number, bindingSHA256: string): Promise<JsonRecord> {
    const before = this.project.state.project;
    if (projectId !== before.id || expectedRevision !== before.revision) throw Object.assign(new Error('The selected saved study belongs to a different or stale project revision.'), { code: 'REVISION_CONFLICT' });
    if (!/^[a-f0-9]{64}$/.test(bindingSHA256)) throw Object.assign(new Error('A valid study binding hash is required.'), { code: 'VALIDATION_FAILED' });
    const readback = await this.#readSharedMaterialStudies();
    const after = this.project.state.project;
    if (after.id !== before.id || after.revision !== before.revision) throw Object.assign(new Error('The active project changed before its source study could be reopened.'), { code: 'REVISION_CONFLICT' });
    this.onReadback(readback);
    const saved = this.project.document.authoredRecords.filter(value => value.kind === 'shared-material-study'
      && value.bindingSHA256 === bindingSHA256);
    const validated = readback.records.filter(value => value.bindingSHA256 === bindingSHA256);
    if (saved.length !== 1 || validated.length !== 1 || canonicalPackJson(saved[0]) !== canonicalPackJson(validated[0])) {
      throw Object.assign(new Error('The selected saved study is missing, duplicated, or failed current-source revalidation.'), { code: 'VALIDATION_FAILED' });
    }
    return JSON.parse(canonicalPackJson(validated[0])) as JsonRecord;
  }
  async readSharedMaterialStudyStructure(projectId: string, expectedRevision: number, bindingSHA256: string): Promise<Structure> {
    const study = await this.readSharedMaterialStudy(projectId, expectedRevision, bindingSHA256);
    if (study.version === 2) throw Object.assign(new Error('Atomic structure is unavailable for this source-reported specimen study.'), { code: 'UNAVAILABLE' });
    const snapshot = catalogueSnapshot(await this.#openCatalogue());
    const structure = await resolveSharedMaterialStudyStructure(snapshot, study, this.hashText);
    const finalState = this.project.state.project;
    if (finalState.id !== projectId || finalState.revision !== expectedRevision) mismatch('The active project changed while its source structure was being resolved.');
    return structure;
  }
  /** Read a documentary link and an independently declared case from one saved revision.
   * The route identity connects the records. It establishes no physical product join.
   */
  async readSharedStudyConditionalCost(request: SharedStudyCostReadRequest): Promise<JsonRecord> {
    const { projectId, expectedRevision, studyBindingSHA256, linkBindingSHA256, comparisonBindingSHA256, caseId } = request;
    const current = () => this.project.state.project.id === projectId && this.project.state.project.revision === expectedRevision;
    if (!current()) throw Object.assign(new Error('The selected project revision is stale or different.'), { code: 'REVISION_CONFLICT' });
    if (![studyBindingSHA256, linkBindingSHA256, comparisonBindingSHA256].every(value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value))
      || caseId !== 'case-a' && caseId !== 'case-b') throw Object.assign(new Error('Exact study, link, comparison and case identities are required.'), { code: 'VALIDATION_FAILED' });
    const catalogue = await this.#openCatalogue();
    const text = await this.project.export();
    const replay = await replayPortableSourceStudy(text, catalogue, this.hashText);
    const invalid = () => { throw Object.assign(new Error('The selected documentary study, worksheet and conditional case do not resolve to one current route.'), { code: 'VALIDATION_FAILED' }); };
    if (replay.originalProjectId !== projectId || replay.revision !== expectedRevision) throw Object.assign(new Error('The saved project revision changed.'), { code: 'REVISION_CONFLICT' });
    const studies = replay.studies.filter(value => value.bindingSHA256 === studyBindingSHA256);
    const links = replay.documentaryLinks.filter(value => value.bindingSHA256 === linkBindingSHA256
      && jsonRecord(value.study) && value.study.bindingSHA256 === studyBindingSHA256);
    const comparisons = replay.comparisons.filter(value => value.bindingSHA256 === comparisonBindingSHA256);
    if (studies.length !== 1 || links.length !== 1 || comparisons.length !== 1) return invalid();
    const link = links[0], comparison = comparisons[0];
    if (!jsonRecord(link.route) || !jsonRecord(link.worksheet) || !Array.isArray(comparison.cases)) return invalid();
    const routeRef = link.route, worksheetRef = link.worksheet;
    const routes = replay.routes.filter(value => value.id === routeRef.id && value.bindingSHA256 === routeRef.bindingSHA256);
    const worksheets: JsonRecord[] = [];
    for (const value of replay.worksheets) if (value.id === worksheetRef.id && value.version === worksheetRef.version
      && await this.hashText(canonicalPackJson(value)) === worksheetRef.bindingSHA256) worksheets.push(value);
    const cases = comparison.cases.filter(value => jsonRecord(value) && value.id === caseId && jsonRecord(value.routeReference)
      && value.routeReference.id === routeRef.id && value.routeReference.bindingSHA256 === routeRef.bindingSHA256);
    const summaries = replay.summaries.filter(value => value.comparisonId === comparison.id);
    if (routes.length !== 1 || worksheets.length !== 1 || cases.length !== 1 || summaries.length !== 1) return invalid();
    const selected = cases[0];
    if (!jsonRecord(selected) || !jsonRecord(selected.scenario) || !jsonRecord(selected.scenario.basis) || !jsonRecord(selected.scenario.basis.productForm)) return invalid();
    const form = selected.scenario.basis.productForm;
    // The existing worksheet is explicitly per accepted MgO powder. Other
    // declared forms cannot be interpreted on that basis. Unknown stays unknown.
    if (form.status === 'user-assumption' && form.value !== 'powder') return invalid();
    const energy = selected.energyBenchmarkUse;
    let priceReference: JsonRecord | null = null;
    if (energy !== undefined) {
      if (!jsonRecord(energy) || !jsonRecord(energy.currencyMapping) || !jsonRecord(energy.assumedEnergyKwh)
        || !jsonRecord(energy.sourceReference)) return invalid();
      const mapping = energy.currencyMapping;
      if (mapping.status === 'user-assumption' && (comparison.currency !== 'USD' || mapping.targetCurrency !== 'USD'
        || mapping.sourceCentsPerCurrencyUnit !== '100')) return invalid();
      if (Object.values(energy.assumedEnergyKwh).some(value => !jsonRecord(value)
        || value.status === 'user-assumption' && value.unit !== 'kWh')) return invalid();
      const reference = energy.sourceReference;
      const prices = replay.prices.filter(value => value.id === reference.id && value.bindingSHA256 === reference.bindingSHA256
        && value.projectId === projectId && value.unit === 'cents per kilowatthour');
      if (prices.length !== 1) return invalid();
      priceReference = prices[0];
    }
    // Supplier-pack pricing is outside this electricity-benchmark readback.
    if (selected.materialPackBenchmarkUse !== undefined) return invalid();
    if (!current()) throw Object.assign(new Error('The project changed during conditional cost readback.'), { code: 'REVISION_CONFLICT' });
    return JSON.parse(canonicalPackJson({
      kind: 'shared-study-conditional-cost-readback', projectId, revision: expectedRevision, caseId,
      physicalJoin: 'not-admitted', relationship: 'same documentary route; independently declared cost case',
      study: studies[0], documentaryLink: link, route: routes[0], worksheet: worksheets[0],
      worksheetSummary: summarizeMgoCostWorksheet(worksheets[0], new FinancialArithmetic()) as unknown as JsonRecord,
      comparison, priceReference, comparisonSummary: summaries[0].summary,
    })) as JsonRecord;
  }
  async saveSharedMaterialStudy(selection: SharedMaterialStudySelection, expectedProjectRevision: number): Promise<{ record: JsonRecord; state: ProjectState; created: boolean }> {
    const savedRecord = await this.#bindSharedStudy(selection);
    const existing = this.project.document.authoredRecords.filter(value => value.kind === 'shared-material-study');
    const same = await findReusableSharedMaterialStudy(existing, savedRecord, this.hashText);
    const appended = await this.project.appendAuthoredRecords(expectedProjectRevision, same ? [] : [savedRecord]);
    await this.refreshSharedMaterialStudyReadback();
    return { record: same ?? savedRecord, state: appended.state, created: !same };
  }
}
