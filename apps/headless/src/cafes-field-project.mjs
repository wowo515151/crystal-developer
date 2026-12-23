import { inspectBrowserCafesField } from '../../../packages/data/src/cafes-browser-catalogue.mjs';
import { freeze } from '../../../packages/imports/src/json.ts';
import { createProjectResearchPackage } from './project-research-package.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { cafesFieldStudyProfile, validateCafesFieldSelection, validateCafesFieldObservation,
  verifyCafesFieldRecord, inspectCafesFieldRecords } from './cafes-field-records.mjs';
export { inspectCafesFieldRecords, inspectCafesFieldPackage } from './cafes-field-records.mjs';
const issued = new WeakMap();
const check = value => { if (!value) throw Object.assign(Error('CAFES study unavailable.'), { code: 'VALIDATION_FAILED' }); };
const copy = value => JSON.parse(JSON.stringify(value));
const hash = value => sha256Text(canonical(value));
import { canonical } from '../../../packages/imports/src/json.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
const bounded = value => inspectJson(value, { maxBytes: 131072, maxDepth: 24, maxNodes: 4096 });
/** Explicit inspection issues a live, immutable result. Imported records never enter this map. */
export async function inspectCafesWorkbenchField(selection, signal) {
  bounded(selection); validateCafesFieldSelection(selection);
  const captured = freeze(copy(selection)), result = await inspectBrowserCafesField(captured, signal);
  check(!signal?.aborted); validateCafesFieldObservation(captured, result);
  const live = freeze(copy(result)); issued.set(live, captured); return live;
}
export async function saveCafesFieldStudy(session, result, id, revision, selected) {
  const current = () => selected() && session.state.project.id === id && session.state.project.revision === revision;
  const selection = issued.get(result); check(selection && current());
  const existing = await inspectCafesFieldRecords(session.document.authoredRecords); check(existing.entries.length < 32 && current());
  const { kind, attribution, dependencies } = cafesFieldStudyProfile;
  const body = { kind, version: 1, projectId: id, baseRevision: revision, selection, observation: result, attribution, dependencies };
  const record = await verifyCafesFieldRecord({ ...body, sha256: await hash(body) }); check(current());
  const saved = await session.appendAuthoredRecords(revision, [record], current);
  return { revision: saved.state.project.revision, accepted: saved.accepted, sha256: record.sha256 };
}
export async function exportCafesFieldProject(session, id, revision, selected) {
  const current = () => selected() && session.state.project.id === id && session.state.project.revision === revision;
  check(current());
  const sealed = await createProjectResearchPackage(session.store, id, { packageId: 'cafes-field-project-package',
    createdAt: new Date().toISOString(), producer: { id: 'owned-workbench', version: '1' }, dependencyInventory: 'unknown' }, sha256Text);
  const native = sealed.manifest.entries.find(e => e.id === 'entry:native-project');
  check(native?.availability === 'included' && typeof native.data === 'string');
  const captured = JSON.parse(native.data); check(current() && captured.id === id && captured.revision === revision);
  return sealed.text;
}
