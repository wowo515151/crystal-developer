import type { JsonRecord, Structure } from '../../../packages/contracts/generated/dtos.js';
import type { ProjectState } from '../../../packages/projects/src/store.ts';
import type { WorkbenchProjectSession } from './project-session.ts';
import { catalogueSnapshot, type NativeCatalogue } from '../../../packages/data/src/catalogue.ts';
import { canonicalPackJson } from '../../../packages/data/src/pack.ts';
import { bindSharedMaterialStudy, findReusableSharedMaterialStudy, resolveSharedMaterialStudyStructure, sealSharedMaterialStudy, verifySharedMaterialStudyRecord, type SharedMaterialStudySelection } from '../../../packages/data/src/shared-material-study.ts';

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
  async saveSharedMaterialStudy(selection: SharedMaterialStudySelection, expectedProjectRevision: number): Promise<{ record: JsonRecord; state: ProjectState; created: boolean }> {
    const savedRecord = await this.#bindSharedStudy(selection);
    const existing = this.project.document.authoredRecords.filter(value => value.kind === 'shared-material-study');
    const same = await findReusableSharedMaterialStudy(existing, savedRecord, this.hashText);
    const appended = await this.project.appendAuthoredRecords(expectedProjectRevision, same ? [] : [savedRecord]);
    await this.refreshSharedMaterialStudyReadback();
    return { record: same ?? savedRecord, state: appended.state, created: !same };
  }
}
