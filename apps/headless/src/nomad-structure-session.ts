import type { JsonRecord } from '../../../packages/contracts/generated/dtos.js';
import type { ProjectState } from '../../../packages/projects/src/store.ts';
import { createOptimadeClient, optimadeProviders } from '../../../dataviewer/clients/optimade.mjs';
import { parseFormula } from '../../../dataviewer/clients/query.mjs';
import { cloneFrozenExternalStructureRecord, inspectExternalStructureRecord, resolveExternalStructureReferences, validateExternalStructureSearchResult } from '../../../packages/data/src/external-periodic-structure.ts';
import { saveNomadStructureReference } from './nomad-structure-reference-save.ts';

type Port = {
  readonly getState: () => ProjectState;
  readonly getRecords: () => readonly JsonRecord[];
  readonly append: (revision: number, records: readonly JsonRecord[]) => Promise<{ state: ProjectState }>;
  readonly hashText: (text: string) => Promise<string>;
};
function mismatch(message: string): never { throw Object.assign(new Error(message), { code: 'DEPENDENCY_UNAVAILABLE' }); }

/** The same explicit, project-scoped NOMAD acquisition used by native workbench hosts. */
export class NomadStructureSession {
  #client = createOptimadeClient(optimadeProviders['optimade-nomad']);
  #searches = new Map<string, { projectId: string; revision: number; ids: ReadonlySet<string>; formulas: ReadonlyMap<string, string | undefined>; uploads: ReadonlyMap<string, string> }>();
  #captures = new Map<string, { projectId: string; revision: number; recordId: string; capturedAt: string; record: unknown; licenseEligible: boolean }>();
  #searchGeneration = 0;
  #loadGeneration = 0;
  readonly port: Port;
  constructor(port: Port) { this.port = port; }
  clear() { this.#searchGeneration++; this.#loadGeneration++; this.#searches.clear(); this.#captures.clear(); }
  async search(query: string, projectId: string, expectedRevision: number, signal: AbortSignal): Promise<JsonRecord> {
    const before = this.port.getState().project;
    if (typeof query !== 'string' || query.length > 120 || !query.trim() || projectId !== before.id || expectedRevision !== before.revision || signal.aborted) mismatch('External structure search requires the active project revision and a bounded query.');
    const generation = ++this.#searchGeneration, searchId = crypto.randomUUID();
    this.#searches.clear(); this.#captures.clear();
    const formulaSearch = parseFormula(query) !== null;
    const publicEntry = /^id:([A-Za-z0-9_-]{20,40})$/u.exec(query.trim())?.[1] ?? null;
    const returned = publicEntry ? await this.#client.searchPublicNomadEntry(publicEntry, { signal })
      : formulaSearch ? await this.#client.searchPublicNomadFormula(query, { signal }) : await this.#client.search(query, { signal });
    const after = this.port.getState().project;
    if (signal.aborted || generation !== this.#searchGeneration || after.id !== projectId || after.revision !== expectedRevision) mismatch('Project changed, search was superseded or cancelled before NOMAD results could be presented.');
    if (!Array.isArray(returned) || returned.length > 30) mismatch('NOMAD result count exceeded the source client bound.');
    const results = returned.map(validateExternalStructureSearchResult), ids = new Set(results.map(value => String(value.id)));
    if (ids.size !== results.length) mismatch('NOMAD search returned duplicate entry IDs; choose a refreshed result set.');
    const uploads = new Map<string, string>();
    const formulas = new Map(results.map(value => {
      const metadata = value.metadata && typeof value.metadata === 'object' && !Array.isArray(value.metadata) ? value.metadata : {};
      const formula = typeof metadata.reducedFormula === 'string' && metadata.reducedFormula.trim() ? metadata.reducedFormula
        : typeof metadata.chemicalFormula === 'string' && metadata.chemicalFormula.trim() ? metadata.chemicalFormula : undefined;
      if (formulaSearch || publicEntry) {
        if (!formula || typeof metadata.uploadId !== 'string' || !metadata.uploadId.length || metadata.uploadId.length > 128) mismatch('NOMAD formula search did not supply a complete entry and upload identity.');
        uploads.set(String(value.id), metadata.uploadId);
      }
      return [String(value.id), formula] as const;
    }));
    this.#searches.clear(); this.#captures.clear(); this.#searches.set(searchId, { projectId, revision: expectedRevision, ids, formulas, uploads });
    return { searchId, results };
  }
  async load(searchId: string, recordId: string, projectId: string, expectedRevision: number, signal: AbortSignal): Promise<JsonRecord> {
    const before = this.port.getState().project, search = this.#searches.get(searchId);
    if (!search || search.projectId !== projectId || search.revision !== expectedRevision || !search.ids.has(recordId)
      || projectId !== before.id || expectedRevision !== before.revision || signal.aborted) mismatch('Selected NOMAD search result is missing, stale or belongs to another project revision.');
    const generation = ++this.#loadGeneration;
    const loaded = await this.#client.loadSelectedNomadEntry(recordId, search.formulas.get(recordId), { signal, expectedUploadId: search.uploads.get(recordId) });
    const after = this.port.getState().project;
    if (signal.aborted || generation !== this.#loadGeneration || this.#searches.get(searchId) !== search || after.id !== projectId || after.revision !== expectedRevision) mismatch('Project changed, selection was superseded or retrieval was cancelled before the selected structure could be shown.');
    const inspected = inspectExternalStructureRecord(loaded);
    if (inspected.id !== recordId || !search.ids.has(inspected.id)) mismatch('Loaded NOMAD identity does not match the selected search result.');
    const captureId = crypto.randomUUID(), capturedAt = new Date().toISOString(), captured = cloneFrozenExternalStructureRecord(loaded);
    this.#captures.clear(); this.#captures.set(captureId, { projectId, revision: expectedRevision, recordId, capturedAt, record: captured, licenseEligible: inspected.licenseEligible });
    return { captureId, projectId, projectRevision: expectedRevision, capturedAt, record: JSON.parse(JSON.stringify(captured)) as JsonRecord,
      licenseEligible: inspected.licenseEligible, rightsMessage: inspected.rightsMessage };
  }
  async save(captureId: string, projectId: string, expectedRevision: number) {
    return saveNomadStructureReference({ captureId, projectId, expectedRevision,
      getCapture: id => this.#captures.get(id), consumeCapture: id => { this.#captures.delete(id); },
      getState: this.port.getState, getAuthoredRecords: this.port.getRecords, appendAuthoredRecords: this.port.append,
      refreshReadback: async () => (await resolveExternalStructureReferences(this.port.getRecords(), this.port.getState().project.id, this.port.hashText)).references,
      hashText: this.port.hashText });
  }
}
