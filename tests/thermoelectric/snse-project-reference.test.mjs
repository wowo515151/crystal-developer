import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { MemoryProjectBackend, ProjectError, ProjectStore } from '../../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../../apps/headless/src/project-session.ts';
import { buildSnSeReferenceSelection, inspectSnSeReferenceSelections, planSnSeReferenceSelection } from '../../packages/thermoelectric/src/snse-project-reference.ts';

const sha = text => createHash('sha256').update(text, 'utf8').digest('hex');
const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
// Fixture validators exercise the real store/CAS; they are not the generated contracts.
const contracts = {
  validateIdentifier: v => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,199}$/u.test(v),
  validateSourceSnapshot: v => exact(v, ['documentId', 'revision', 'source', 'hash']) && typeof v.source === 'string' && sha(v.source) === v.hash,
  validateInputSnapshot: v => exact(v, ['revision', 'schemaId', 'schemaVersion', 'schemaHash', 'inputs', 'hash']) && sha(JSON.stringify(v.inputs)) === v.hash,
};
const services = { hash: async text => sha(text), timestamp: () => '2026-12-17T18:30:00.000Z', contracts };
const initial = () => ({ source: { documentId: 'document:snse', revision: 1, source: 'fixture', hash: sha('fixture') },
  input: { revision: 1, schemaId: 'inputs:snse', schemaVersion: '1', schemaHash: sha('schema'), inputs: {}, hash: sha('{}') },
  packs: [], priceOverrides: {}, authoredRecords: [{ kind: 'unrelated', text: 'preserve' }], preferences: {} });

test('source selections verify exact bytes and reject altered, stale and ambiguous records', async () => {
  for (const reference of ['nguyen', 'zhou']) {
    const selection = await buildSnSeReferenceSelection(reference, '2026-12-17T18:30:00.000Z');
    assert.equal(selection.sourceSnapshotSHA256, sha(selection.sourceSnapshotJson));
    assert.equal(selection.scientificAdmission, false);
    assert.equal(Object.hasOwn(selection, 'resultJson'), false);
    assert.equal((await inspectSnSeReferenceSelections([selection], reference)).status, 'current');
    assert.equal((await planSnSeReferenceSelection([selection], reference)).action, 'already-present');
    const corrupt = structuredClone(selection); corrupt.curveInputs[0].json += ' ';
    assert.equal((await inspectSnSeReferenceSelections([corrupt], reference)).status, 'invalid');
    const stale = structuredClone(corrupt); stale.curveInputs[0].sha256 = sha(stale.curveInputs[0].json);
    assert.equal((await inspectSnSeReferenceSelections([stale], reference)).status, 'stale');
    assert.equal((await planSnSeReferenceSelection([stale], reference)).action, 'conflict');
    assert.equal((await inspectSnSeReferenceSelections([selection, selection], reference)).status, 'ambiguous');
  }
});

test('independent selections survive project export/import and stale appends cannot overwrite them', async () => {
  const store = new ProjectStore(new MemoryProjectBackend(), services);
  const session = await WorkbenchProjectSession.open(store, 'project:snse', 'Source selections', initial());
  const firstRevision = session.state.project.revision;
  const nguyen = await buildSnSeReferenceSelection('nguyen');
  const zhou = await buildSnSeReferenceSelection('zhou');
  const saved = await session.appendAuthoredRecords(firstRevision, [nguyen, zhou]);
  assert.equal(saved.accepted, 'unsaved-memory');
  assert.equal((await planSnSeReferenceSelection(session.document.authoredRecords, 'nguyen')).action, 'already-present');
  await assert.rejects(session.appendAuthoredRecords(firstRevision, [nguyen]), e => e instanceof ProjectError && e.code === 'REVISION_CONFLICT');
  const portable = await session.export();
  const imported = await store.import(portable, 'project:snse-import');
  const reopened = await store.open(imported.project.id);
  const records = reopened.project.revisions.at(-1).document.authoredRecords;
  assert.deepEqual(records, [{ kind: 'unrelated', text: 'preserve' }, nguyen, zhou]);
  for (const reference of ['nguyen', 'zhou']) assert.equal((await inspectSnSeReferenceSelections(records, reference)).status, 'current');
});
