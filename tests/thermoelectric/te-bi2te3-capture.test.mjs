import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { WorkbenchProjectSession } from '../../apps/headless/src/project-session.ts';
import { MemoryProjectBackend, ProjectError, ProjectStore } from '../../packages/projects/src/store.ts';
import {
  buildTeBi2Te3SourceReferenceCapture, calculateTeBi2Te3OutOfPlaneReference, TeBi2Te3CardActionGuard,
  inspectTeBi2Te3SourceReferenceCaptures, planTeBi2Te3SourceReferenceCapture,
} from '../../packages/thermoelectric/src/source-reference.ts';

const sha = text => createHash('sha256').update(text, 'utf8').digest('hex');
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

// The generated production validator module is not present in this source checkout.
// These schema-shaped fixture validators exercise ProjectStore's actual storage/CAS path;
// they do not claim full generated-contract validation.
const fixtureContracts = {
  validateIdentifier: value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,199}$/u.test(value),
  validateSourceSnapshot: value => exact(value, ['documentId', 'revision', 'source', 'hash'])
    && typeof value.documentId === 'string' && Number.isSafeInteger(value.revision) && value.revision >= 0
    && typeof value.source === 'string' && typeof value.hash === 'string' && /^[a-f0-9]{64}$/u.test(value.hash),
  validateInputSnapshot: value => exact(value, ['revision', 'schemaId', 'schemaVersion', 'schemaHash', 'inputs', 'hash'])
    && Number.isSafeInteger(value.revision) && typeof value.schemaId === 'string' && typeof value.schemaVersion === 'string'
    && typeof value.schemaHash === 'string' && /^[a-f0-9]{64}$/u.test(value.schemaHash)
    && value.inputs && typeof value.inputs === 'object' && !Array.isArray(value.inputs)
    && typeof value.hash === 'string' && /^[a-f0-9]{64}$/u.test(value.hash),
};
const services = { hash: async text => sha(text), timestamp: () => '2026-12-15T23:00:00.000Z', contracts: fixtureContracts };

test('malformed project record collections are invalid', async () => {
  for (const records of [null, {}, 'records', 1]) {
    assert.equal((await inspectTeBi2Te3SourceReferenceCaptures(records)).status, 'invalid');
  }
});

test('card action tokens reject stale completions and preserve a confirmed save revision', () => {
  const guard = new TeBi2Te3CardActionGuard();
  guard.update('project:a', 1);
  const calculation = guard.begin('calculate');
  assert.equal(guard.begin('inspect'), undefined);
  assert.equal(guard.update('project:b', 1), true);
  const inspection = guard.begin('inspect');
  assert.equal(guard.current(calculation), false);
  guard.finish(calculation);
  assert.equal(guard.current(inspection), true);
  assert.equal(guard.update('project:b', 2), true);
  assert.equal(guard.current(inspection), false);
  const save = guard.begin('save');
  assert.equal(guard.update('project:b', 3), false);
  assert.equal(guard.atOriginalRevision(save), false);
  assert.equal(guard.acceptSave(save, 2), false);
  assert.equal(guard.acceptSave(save, 3), true);
  guard.finish(save);
  const next = guard.begin('inspect');
  guard.invalidate();
  assert.equal(guard.current(next), false);
  const early = guard.begin('save');
  assert.equal(guard.acceptSave(early, 4), true);
  guard.finish(early);
  assert.equal(guard.update('project:b', 4), false);
  assert.equal(guard.update('project:b', 5), true);
});
function initialDocument() {
  const source = 'existing project source';
  const inputs = {};
  return {
    source: { documentId: 'document:capture-test', revision: 1, source, hash: sha(source) },
    input: { revision: 1, schemaId: 'inputs:capture-test', schemaVersion: '1', schemaHash: sha('capture-test-schema'), inputs, hash: sha(JSON.stringify(inputs)) },
    packs: [], priceOverrides: {}, authoredRecords: [{ kind: 'unrelated-record', text: 'preserve this exact text' }], preferences: {},
  };
}

test('capture builder accepts only the current controller result and save plan is idempotent', async () => {
  const result = await calculateTeBi2Te3OutOfPlaneReference();
  const capture = await buildTeBi2Te3SourceReferenceCapture(result, '2026-12-15T23:01:00.000Z');
  assert.equal(capture.kind, 'te-bi2te3-source-reference-capture');
  assert.equal(capture.schemaVersion, 1);
  assert.equal(capture.curveInputs.length, 3);
  assert.equal(capture.sourceSnapshotSHA256, result.sourceSnapshotSHA256);
  assert.equal(capture.curveInputs[1].json, JSON.stringify(result.curves[1].sourceInput));
  assert.equal(capture.resultSHA256, sha(capture.resultJson));
  assert.match(capture.sourceSnapshotJson, /CC BY 4\.0/u);
  await assert.rejects(buildTeBi2Te3SourceReferenceCapture(structuredClone(result)), /current pinned source-reference result/u);
  assert.equal((await planTeBi2Te3SourceReferenceCapture([], result)).action, 'append');
  assert.equal((await planTeBi2Te3SourceReferenceCapture([capture], result)).action, 'already-present');
});

test('tampered, stale, ambiguous, and extra-authority records stay untrusted', async () => {
  const result = await calculateTeBi2Te3OutOfPlaneReference();
  const capture = await buildTeBi2Te3SourceReferenceCapture(result, '2026-12-15T23:01:00.000Z');
  const tampered = structuredClone(capture); tampered.sourceSnapshotJson += ' ';
  assert.equal((await inspectTeBi2Te3SourceReferenceCaptures([tampered])).status, 'invalid');

  const stale = structuredClone(capture); stale.curveInputs[0].json += ' ';
  stale.curveInputs[0].sha256 = sha(stale.curveInputs[0].json);
  assert.equal((await inspectTeBi2Te3SourceReferenceCaptures([stale])).status, 'stale');

  const extra = { ...capture, authority: { scope: 'source-reference' } };
  assert.equal((await inspectTeBi2Te3SourceReferenceCaptures([extra])).status, 'invalid');
  assert.equal((await inspectTeBi2Te3SourceReferenceCaptures([capture, capture])).status, 'ambiguous');

  const fakeReceipt = { ...capture, resultJson: '{"approved":true,"scientificAdmission":true}', resultSHA256: '' };
  fakeReceipt.resultSHA256 = sha(fakeReceipt.resultJson);
  const inspected = await inspectTeBi2Te3SourceReferenceCaptures([fakeReceipt]);
  assert.equal(inspected.status, 'current-inputs-result-unverified');
  assert.match(inspected.reason, /mathematics is unverified/u);
  assert.equal(Object.hasOwn(inspected, 'resultJson'), false);
});

test('ProjectStore and WorkbenchProjectSession preserve exact capture strings through save, export, import, and reopen', async () => {
  const backend = new MemoryProjectBackend();
  const store = new ProjectStore(backend, services);
  const projectId = 'project:te-capture';
  const session = await WorkbenchProjectSession.open(store, projectId, 'TE capture fixture', initialDocument());
  const initialRevision = session.state.project.revision;
  const result = await calculateTeBi2Te3OutOfPlaneReference();
  const capture = await buildTeBi2Te3SourceReferenceCapture(result, '2026-12-15T23:02:00.000Z');
  const appended = await session.appendAuthoredRecords(initialRevision, [capture]);
  assert.equal(appended.accepted, 'unsaved-memory');
  assert.equal(appended.state.project.revision, initialRevision + 1);
  const document = appended.state.project.revisions.at(-1).document;
  assert.equal(document.authoredRecords.length, 2);
  assert.equal(document.authoredRecords[0].text, 'preserve this exact text');
  assert.deepEqual(await inspectTeBi2Te3SourceReferenceCaptures(document.authoredRecords), {
    status: 'current-inputs-result-unverified', capturedAtUTC: capture.capturedAtUTC,
    sourceSnapshotMatchesCurrent: true, curveInputsMatchCurrent: true, resultDigestMatches: true,
    resultSHA256: capture.resultSHA256,
    reason: 'Exact source and input bytes match; the stored result remains historical and its mathematics is unverified until explicit recomputation.',
  });

  const exported = await session.export();
  const portable = JSON.parse(exported);
  const portableRecords = portable.revisions.at(-1).document.authoredRecords;
  assert.equal(portableRecords[1].sourceSnapshotJson, capture.sourceSnapshotJson);
  assert.deepEqual(portableRecords[1].curveInputs.map(item => item.json), capture.curveInputs.map(item => item.json));
  assert.equal(portableRecords[1].resultJson, capture.resultJson);
  const imported = await store.import(exported, 'project:te-capture-import');
  const reopened = await store.open(imported.project.id);
  const reopenedRecords = reopened.project.revisions.at(-1).document.authoredRecords;
  assert.deepEqual(reopenedRecords, portableRecords);
  assert.equal((await inspectTeBi2Te3SourceReferenceCaptures(reopenedRecords)).status, 'current-inputs-result-unverified');

  await assert.rejects(session.appendAuthoredRecords(initialRevision, [{ kind: 'racing-record' }]), error =>
    error instanceof ProjectError && error.code === 'REVISION_CONFLICT');
  assert.equal(session.document.authoredRecords.length, 2, 'stale append must not alter the project');
});
