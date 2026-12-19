                                                                                           
                                                                            
                                                                    
import { catalogueSnapshot,                      } from '../../../packages/data/src/catalogue.js';
import { canonicalPackJson } from '../../../packages/data/src/pack.js';
import { bindSharedMaterialStudy, findReusableSharedMaterialStudy, resolveSharedMaterialStudyStructure, sealSharedMaterialStudy, verifySharedMaterialStudyRecord,                                   } from '../../../packages/data/src/shared-material-study.js';

                                                                                                    
function mismatch(message        )        { throw Object.assign(new Error(message), { code: 'DEPENDENCY_UNAVAILABLE' }); }
const jsonRecord = (value         )                      => Boolean(value && typeof value === 'object' && !Array.isArray(value));

/** Native source-bound study custody, shared by the workbench and component checks. */
export class SharedMaterialStudySession {
           project                         ;
           openCatalogue                                ;
           hashText                                   ;
           onReadback                              ;
  constructor(project                         , openCatalogue                                ,
    hashText                                   , onReadback                              ) {
    this.project = project; this.openCatalogue = openCatalogue; this.hashText = hashText; this.onReadback = onReadback;
  }
  async #openCatalogue()                           {
    const catalogue = await this.openCatalogue(), snapshot = catalogueSnapshot(catalogue);
    const pin = this.project.document.packs.find(pack => pack.id === snapshot.manifest.id);
    if (!pin || pin.version !== snapshot.manifest.version || pin.manifestSHA256 !== snapshot.coverage.manifestSHA256
      || snapshot.coverage.content !== 'real') mismatch('The registered real catalogue is not pinned by this project revision');
    return catalogue;
  }
  async #bindSharedStudy(selection                              )                      {
    const catalogue = await this.#openCatalogue(), snapshot = catalogueSnapshot(catalogue);
    const core = bindSharedMaterialStudy(snapshot, selection);
    const structure = catalogue.get('structures', selection.structureId);
    const structureSHA256 = await this.hashText(canonicalPackJson(structure));
    return sealSharedMaterialStudy(core, structureSHA256, this.hashText);
  }
  async #readSharedMaterialStudies()                                                                             {
    const candidates = this.project.document.authoredRecords.filter(value => value.kind === 'shared-material-study');
    if (!candidates.length) return { records: [], issues: [] };
    let catalogue                 ;
    try { catalogue = await this.#openCatalogue(); }
    catch { return { records: [], issues: [{ status: 'invalid', reason: 'Registered source pack is unavailable for reopening.' }] }; }
    const snapshot = catalogueSnapshot(catalogue), records               = [], issues               = [];
    const hashes = candidates.map(value => typeof value.bindingSHA256 === 'string' ? value.bindingSHA256 : 'invalid');
    const duplicateHashes = new Set(hashes.filter((value, index) => hashes.indexOf(value) !== index));
    for (const value of candidates) {
      try {
        if (!await verifySharedMaterialStudyRecord(value, this.hashText)) throw new Error('Record binding hash failed.');
        if (duplicateHashes.has(String(value.bindingSHA256))) throw new Error('Duplicate source binding record.');
        const material = value.material              ;
        const selection                               = { phaseId: String(material.phaseId), structureId: String(material.structureId),
          requestedConditions: value.requestedConditions                                              };
        const expected = await this.#bindSharedStudy(selection);
        if (canonicalPackJson(expected) !== canonicalPackJson(value) || snapshot.coverage.manifestSHA256 !== (value.pack              ).manifestSHA256) {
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
  async refreshSharedMaterialStudyReadback()                { this.onReadback(await this.#readSharedMaterialStudies()); }
  async readSharedMaterialStudyStructure(projectId        , expectedRevision        , bindingSHA256        )                     {
    const before = this.project.state.project;
    if (projectId !== before.id || expectedRevision !== before.revision || !/^[a-f0-9]{64}$/.test(bindingSHA256)) {
      mismatch('The selected saved study belongs to a stale project revision or is not a valid binding.');
    }
    const readback = await this.#readSharedMaterialStudies();
    const after = this.project.state.project;
    if (after.id !== before.id || after.revision !== before.revision) mismatch('The active project changed before its source structure could be reopened.');
    this.onReadback(readback);
    const saved = this.project.document.authoredRecords.filter(value => value.kind === 'shared-material-study'
      && value.bindingSHA256 === bindingSHA256);
    const validated = readback.records.filter(value => value.bindingSHA256 === bindingSHA256);
    if (saved.length !== 1 || validated.length !== 1 || canonicalPackJson(saved[0]) !== canonicalPackJson(validated[0])) {
      mismatch('The selected saved study is missing, duplicated, or failed current-source revalidation.');
    }
    const snapshot = catalogueSnapshot(await this.#openCatalogue());
    const structure = await resolveSharedMaterialStudyStructure(snapshot, validated[0], this.hashText);
    const finalState = this.project.state.project;
    if (finalState.id !== projectId || finalState.revision !== expectedRevision) mismatch('The active project changed while its source structure was being resolved.');
    return structure;
  }
  async saveSharedMaterialStudy(selection                              , expectedProjectRevision        )                                                                         {
    const savedRecord = await this.#bindSharedStudy(selection);
    const existing = this.project.document.authoredRecords.filter(value => value.kind === 'shared-material-study');
    const same = await findReusableSharedMaterialStudy(existing, savedRecord, this.hashText);
    const appended = await this.project.appendAuthoredRecords(expectedProjectRevision, same ? [] : [savedRecord]);
    await this.refreshSharedMaterialStudyReadback();
    return { record: same ?? savedRecord, state: appended.state, created: !same };
  }
}
