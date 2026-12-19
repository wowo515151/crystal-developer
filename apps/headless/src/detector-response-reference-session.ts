import type { JsonRecord } from '../../../packages/contracts/generated/dtos.js';
import { inspectLiuResponseReference, resolveLiuResponseReferences, sealLiuResponseReference } from '../../../packages/detectors/src/liu-response-reference.ts';
import type { WorkbenchProjectSession } from './project-session.ts';

/** Saved documentary evidence only. No guest capability or detector admission is issued. */
export class DetectorResponseReferenceSession {
  private readonly project: WorkbenchProjectSession;
  private readonly hash: (text: string) => Promise<string>;
  constructor(project: WorkbenchProjectSession, hash: (text: string) => Promise<string>) {
    this.project = project; this.hash = hash;
  }
  async save(expectedRevision: number) {
    const id = this.project.state.project.id;
    const resolved = await resolveLiuResponseReferences(this.project.document.authoredRecords, id, this.hash);
    if (resolved.issues.length) throw new Error(resolved.issues[0]);
    const record = resolved.references[0] ?? await sealLiuResponseReference(id, this.hash);
    const result = await this.project.appendAuthoredRecords(expectedRevision, resolved.references.length ? [] : [record]);
    return { record, accepted: result.accepted, revision: result.state.project.revision };
  }
  async read(projectId: string, expectedRevision: number, bindingSHA256: string, wavelengthNm: number) {
    if (typeof bindingSHA256 !== 'string' || !/^[a-f0-9]{64}$/.test(bindingSHA256)
      || !Number.isFinite(wavelengthNm) || wavelengthNm < 1 || wavelengthNm > 1000000)
      throw Object.assign(new Error('Invalid response selector.'), { code: 'VALIDATION_FAILED' });
    const current = () => this.project.state.project.id === projectId && this.project.state.project.revision === expectedRevision;
    if (!current()) throw Object.assign(new Error('Project revision differs.'), { code: 'REVISION_CONFLICT' });
    const resolved = await resolveLiuResponseReferences(this.project.document.authoredRecords, projectId, this.hash);
    if (resolved.issues.length || resolved.references.length !== 1 || resolved.references[0].bindingSHA256 !== bindingSHA256)
      throw Object.assign(new Error('Response reference binding is invalid.'), { code: 'VALIDATION_FAILED' });
    const result = await inspectLiuResponseReference(resolved.references[0], projectId, this.hash, wavelengthNm);
    if (!current()) throw Object.assign(new Error('Project revision changed.'), { code: 'REVISION_CONFLICT' });
    return result;
  }
}
