import { NomadStructureSession } from './nomad-structure-session.ts';
import type { WorkbenchProjectSession } from './project-session.ts';
import { resolveExternalStructureReferences } from '../../../packages/data/src/external-periodic-structure.ts';

/** Explicit acquisition and selection for the owned workbench. No lookup on reopen. */
export function createWorkbenchChainESource(getSession: () => WorkbenchProjectSession | undefined, hashText: (text: string) => Promise<string>, changed: (session: WorkbenchProjectSession) => void) {
  let owner: WorkbenchProjectSession | undefined, acquisition: NomadStructureSession | undefined;
  function active() {
    const current = getSession();
    if (!current) throw new Error('Open or create a project first.');
    if (owner !== current) {
      acquisition?.clear(); owner = current;
      acquisition = new NomadStructureSession({ getState: () => current.state,
        getRecords: () => current.document.authoredRecords,
        append: (revision, records) => current.appendAuthoredRecords(revision, records), hashText });
    }
    return { current, acquisition: acquisition! };
  }
  function check(current: WorkbenchProjectSession, revision: number) {
    if (getSession() !== current || current.state.project.revision !== revision) throw new Error('Project changed. Select the source again.');
  }
  async function references(current: WorkbenchProjectSession, revision: number) {
    const read = await resolveExternalStructureReferences(current.document.authoredRecords, current.state.project.id, hashText);
    check(current, revision); return read;
  }
  return {
    context() { const project = getSession()?.state.project; return project ? `${project.id} · ${project.revision}` : ''; },
    async search(query: string, signal: AbortSignal) {
      const { current, acquisition } = active(), { id, revision } = current.state.project;
      const result = await acquisition.search(query, id, revision, signal); check(current, revision); return result;
    },
    async load(searchId: string, recordId: string, signal: AbortSignal) {
      const { current, acquisition } = active(), { id, revision } = current.state.project;
      const result = await acquisition.load(searchId, recordId, id, revision, signal); check(current, revision); return result;
    },
    async save(captureId: string) {
      const { current, acquisition } = active(), { id, revision } = current.state.project;
      const result = await acquisition.save(captureId, id, revision);
      if (getSession() !== current || current.state.project.revision !== result.state.project.revision) throw new Error('Project changed during retention; inspect saved references.');
      changed(current); return { id: result.record.id, created: result.created, context: `${id} · ${result.state.project.revision}` };
    },
    async list() {
      const { current } = active(), revision = current.state.project.revision;
      const read = await references(current, revision);
      return { references: read.references.map(row => {
        const r = row.representation as Record<string, unknown>;
        const reason = !Array.isArray(r.dimensionTypes) || r.dimensionTypes.length !== 3 || !r.dimensionTypes.every(x => x === 1)
          ? 'Explicit three-dimensional periodic axes are required.'
          : typeof r.siteCount !== 'number' || r.siteCount < 1 || r.siteCount > 12 ? 'Chain E supports 1–12 source sites.' : '';
        return { id: String(row.id), providerRecordId: String(row.providerRecordId), recordSHA256: String(row.recordSHA256), unavailableReason: reason };
      }), issues: read.issues.length };
    },
    async select(id: string) {
      const { current } = active(), revision = current.state.project.revision;
      const read = await references(current, revision), record = read.references.find(row => row.id === id);
      if (!record) throw new Error('Retained source is unavailable or failed project validation.');
      return { record, projectId: current.state.project.id };
    },
    dispose() { acquisition?.clear(); owner = undefined; acquisition = undefined; }
  };
}
