import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { createOwnedProjectStore } from '../packages/projects/src/owned-project-contracts.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import {
  dataViewerStructureImportLimits, inspectDataViewerStructureFile, inspectDataViewerStructureReferences,
  planDataViewerStructureReference, verifyDataViewerStructureReference
} from '../packages/data/src/dataviewer-structure-reference.ts';

// Structural fixtures only. This does not validate provider claims or scientific geometry.
const hash = async text => createHash('sha256').update(text, 'utf8').digest('hex');
const envelope = {
  schema: 'crystal-developer.structure-record.v1', id: 'fixture', source: 'untrusted fixture',
  format: 'xyz', data: '1\nfixture\nH 0 0 0\n', metadata: {
    latticeVectors: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], dimensionTypes: [1, 1, 0], coordinateUnits: 'angstrom'
  }, sourceUrl: 'https://user:secret@example.invalid/claim', license: 'unverified'
};
const raw = '\uFEFF' + JSON.stringify(envelope, null, 2) + '\r\n';
const inspection = inspectDataViewerStructureFile(raw);
assert.deepEqual(inspection.envelope, envelope);
assert.equal(inspection.bytes, Buffer.byteLength(raw, 'utf8'));
const plan = await planDataViewerStructureReference([], 'project-a', 1, '2026-12-17T00:00:00Z', raw, hash);
assert.equal(plan.created, true);
assert.equal(plan.record.rawText, raw);
assert.equal(plan.record.rawSHA256, await hash(raw));
assert.equal(plan.record.scientificAdmission, false);
assert.equal(plan.record.rights, 'user-supplied-claims-unverified');
assert.ok(await verifyDataViewerStructureReference(plan.record, hash));
assert.equal(await verifyDataViewerStructureReference({ ...plan.record, rawText: raw + ' ' }, hash), undefined);
assert.equal(await verifyDataViewerStructureReference({ ...plan.record, scientificAdmission: true }, hash), undefined);
assert.equal(await verifyDataViewerStructureReference({ ...plan.record, capturedProjectId: 'project-b' }, hash), undefined);
const again = await planDataViewerStructureReference([{ unrelated: true }, plan.record], 'project-a', 2, '2026-12-17T00:01:00Z', raw, hash);
assert.equal(again.created, false);
assert.deepEqual(again.record, plan.record);
await assert.rejects(planDataViewerStructureReference([plan.record, plan.record], 'project-a', 2, '2026-12-17T00:01:00Z', raw, hash));
const readback = await inspectDataViewerStructureReferences([plan.record, { unrelated: true }], hash);
assert.equal(readback.references.length, 1);
assert.equal(readback.issues.length, 0);
const duplicates = await inspectDataViewerStructureReferences([plan.record, plan.record], hash);
assert.equal(duplicates.references.length, 0);
assert.equal(duplicates.issues.length, 2);
assert.throws(() => inspectDataViewerStructureFile(JSON.stringify({ ...envelope, schema: 'other' })));
assert.throws(() => inspectDataViewerStructureFile(JSON.stringify({ ...envelope, data: 'x'.repeat(dataViewerStructureImportLimits.bytes) })));
assert.throws(() => inspectDataViewerStructureFile('{broken'));

// Exercise the real owned store/session with an in-memory backend, not IndexedDB or React.
const sourceText = '// structural fixture';
const inputs = { fixture: true };
const initial = {
  source: { documentId: 'fixture-source', revision: 0, source: sourceText, hash: await hash(sourceText) },
  input: { revision: 0, schemaId: 'fixture-schema', schemaVersion: '1', schemaHash: '0'.repeat(64), inputs, hash: await hash(JSON.stringify(inputs)) },
  packs: [], priceOverrides: {}, authoredRecords: [{ kind: 'unrelated', value: 'preserve' }], preferences: {}
};
const services = { hash, timestamp: () => '2026-12-17T00:00:00Z' };
const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
const first = await WorkbenchProjectSession.open(store, 'project-a', 'Fixture', initial);
const stale = await WorkbenchProjectSession.open(store, 'project-a', 'Fixture', initial);
const added = await planDataViewerStructureReference(first.document.authoredRecords, 'project-a', 1, services.timestamp(), raw, hash);
const saved = await first.appendAuthoredRecords(1, [added.record]);
assert.equal(saved.state.project.revision, 2);
assert.equal(saved.accepted, 'unsaved-memory');
assert.deepEqual(first.document.authoredRecords[0], initial.authoredRecords[0]);
await assert.rejects(stale.appendAuthoredRecords(1, [added.record]), error => error.code === 'REVISION_CONFLICT');
const unchanged = await planDataViewerStructureReference(first.document.authoredRecords, 'project-a', 2, services.timestamp(), raw, hash);
assert.equal(unchanged.created, false);
assert.equal((await first.appendAuthoredRecords(2, [])).state.project.revision, 2);
const portable = await store.export('project-a');
const reopenedStore = createOwnedProjectStore(new MemoryProjectBackend(), services);
const reopened = await reopenedStore.import(portable, 'project-a');
const restored = await inspectDataViewerStructureReferences(reopened.project.revisions.at(-1).document.authoredRecords, hash);
assert.equal(restored.references.length, 1);
assert.equal(restored.references[0].rawSHA256, await hash(raw));
const copiedStore = createOwnedProjectStore(new MemoryProjectBackend(), services);
const copied = await copiedStore.import(portable, 'project-b');
const foreign = await inspectDataViewerStructureReferences(copied.project.revisions.at(-1).document.authoredRecords, hash);
assert.equal(foreign.references.length, 1);
assert.equal(foreign.issues.length, 0);
assert.equal(copied.project.revisions.at(-1).document.authoredRecords[1].capturedProjectId, 'project-a');
const portableDuplicate = await planDataViewerStructureReference(copied.project.revisions.at(-1).document.authoredRecords,
  'project-b', copied.project.revision, services.timestamp(), raw, hash);
assert.equal(portableDuplicate.created, false);
const independentlySelected = await planDataViewerStructureReference([], 'project-b', 1, services.timestamp(), raw, hash);
assert.equal(independentlySelected.record.capturedProjectId, 'project-b');
console.log('DataViewer file-reference structural checks passed.');
