import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { canonical } from '../packages/imports/src/json.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { saveStudyAttempt, inspectStudyAttemptRecords, exportStudyAttemptPackage, inspectStudyAttemptPackage } from '../apps/headless/src/study-attempt-project.mjs';

const hash = async text => createHash('sha256').update(text).digest('hex');
const digest = text => createHash('sha256').update(text).digest('hex');
const hashObject = value => digest(canonical(value));
function receipt(attemptId = 'attempt-1') {
  const binding = { studyId: 'study.receipt-only', attemptId, sourceSHA256: digest('source'), methodSHA256: digest('method'),
    runtimeSHA256: digest('runtime'), environmentSHA256: digest('environment'), permissionsSHA256: digest('permissions'),
    definitionSHA256: digest('definition'), inputsSHA256: digest('inputs') };
  const record = { schema: 'typed-study-settlement@1', binding, cancelled: false,
    rows: [{ id: 'nodeA', status: 'succeeded', phase: 'settled', artifactSHA256: digest('artifact') }] };
  return { expectedBinding: binding, expectedNodeIds: ['nodeA'], record, recordedSHA256: hashObject(record) };
}
async function project() {
  const source = '', inputs = {};
  const document = { source: { documentId: 'document:study-history', revision: 1, source, hash: await hash(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs, hash: await hash('{}') }, packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash, timestamp: () => '2026-12-27T00:00:00.000Z' });
  return WorkbenchProjectSession.open(store, 'project:study-history', 'Study history', document);
}

test('save, export and reopen receipt-only v2 history through the real project and package services', async () => {
  const session = await project(), original = receipt();
  const saved = await saveStudyAttempt(session, original, session.state.project.id, 1, () => true);
  assert.equal(saved.readback, 'verified-untrusted');
  assert.equal(saved.revision, 2);
  const stored = session.document.authoredRecords.at(-1);
  assert.equal(stored.kind, 'typed-study-attempt-history@2');
  assert.equal(Object.hasOwn(stored, 'record'), false);
  assert.equal(Object.hasOwn(stored, 'expectedNodeIds'), false);
  assert.equal(JSON.stringify(stored).includes('typed-study-settlement@1'), false);
  assert.deepEqual(stored.rows, [{ id: 'nodeA', status: 'succeeded', phase: 'settled', artifactSHA256: digest('artifact') }]);
  original.record.rows[0].status = 'tampered-after-save';
  const exported = await exportStudyAttemptPackage(session, session.state.project.id, saved.revision, () => true, () => true);
  const reopened = await inspectStudyAttemptPackage(exported.text);
  assert.equal(reopened.evidence.entries[0].record.sha256, saved.recordSHA256);
  assert.equal(reopened.evidence.entries[0].status, 'integrity-checked-untrusted');
  assert.equal(reopened.authority, 'none');
  assert.equal(reopened.executed, false);
  assert.equal(reopened.replayPerformed, false);
  assert.deepEqual(reopened.evidence.entries[0].reuseObservation, { status: 'not-recorded-legacy' });
});

test('versioned reuse observations distinguish zero reuse and reject ambiguous or failed A-to-B claims', async () => {
  const session = await project(), source = receipt('attempt-current'), projectId = session.state.project.id;
  const observed = { reused: [], dispatched: ['nodeA'], inputRevision: null };
  await saveStudyAttempt(session, source, projectId, 1, () => true, observed);
  const inspected = await inspectStudyAttemptRecords(session.document.authoredRecords);
  assert.deepEqual(inspected.entries[0].reuseObservation,
    { status: 'observed', schema: 'typed-study-reuse-observation@1', ...observed });
  assert.notDeepEqual(inspected.entries[0].reuseObservation, { status: 'not-recorded-legacy' });

  const current = session.document.authoredRecords[0];
  const rewrite = observation => {
    const body = { ...current, reuseObservation: observation };
    delete body.sha256;
    return { ...body, sha256: hashObject(body) };
  };
  const invalid = [
    rewrite({ schema: 'typed-study-reuse-observation@1', reused: ['outsidePlan'], dispatched: ['nodeA'], inputRevision: null }),
    rewrite({ schema: 'typed-study-reuse-observation@1', reused: ['nodeA'], dispatched: ['nodeA'], inputRevision: null }),
    rewrite({ schema: 'typed-study-reuse-observation@1', reused: [], dispatched: ['nodeA','nodeA'], inputRevision: null }),
    rewrite({ schema: 'typed-study-reuse-observation@1', reused: [], dispatched: [], inputRevision: null }),
    rewrite({ schema: 'typed-study-reuse-observation@1', reused: [], dispatched: ['nodeA'], inputRevision: {
    previousAttemptId: 'attempt-prior',
      previousInputsSHA256: digest('A inputs'), currentInputsSHA256: digest('not-bound current inputs'),
      changedInputs: ['projection'], invalidated: [{ nodeId: 'nodeA', inputs: ['projection'] }], eligible: []
    } })
  ];
  assert.deepEqual((await inspectStudyAttemptRecords(invalid)).entries.map(entry => entry.status),
    ['invalid','invalid','invalid','invalid','invalid']);
});

test('rejects invalid, duplicate, stale and deselected attempts while allowing a newer attempt', async () => {
  const session = await project(), first = receipt('attempt-1');
  await assert.rejects(saveStudyAttempt(session, { ...first, recordedSHA256: digest('wrong') }, session.state.project.id, 1, () => true));
  await assert.rejects(saveStudyAttempt(session, first, session.state.project.id, 1, () => false));
  const saved = await saveStudyAttempt(session, first, session.state.project.id, 1, () => true);
  await assert.rejects(saveStudyAttempt(session, first, session.state.project.id, saved.revision, () => true), /Invalid study attempt history/);
  await assert.rejects(saveStudyAttempt(session, receipt('attempt-0'), session.state.project.id, 1, () => true));
  const newer = await saveStudyAttempt(session, receipt('attempt-2'), session.state.project.id, saved.revision, () => true);
  assert.equal(newer.readback, 'verified-untrusted');
  const entries = await inspectStudyAttemptRecords(session.document.authoredRecords);
  assert.equal(entries.entries.filter(entry => entry.status === 'integrity-checked-untrusted').length, 2);
  const [firstStored,secondStored]=session.document.authoredRecords;
  const race=structuredClone([firstStored,secondStored]);
  const read=inspectStudyAttemptRecords(race);
  race[1].rows[0].status='changed-during-first-hash';
  assert.deepEqual(await read,entries);
  const duplicated=await inspectStudyAttemptRecords([firstStored,secondStored,firstStored]);
  assert.deepEqual(duplicated.entries.map(row=>row.status),['invalid','integrity-checked-untrusted','invalid']);
  assert.equal(duplicated.entries[0].record,undefined);
  const tampered = structuredClone(session.document.authoredRecords);
  tampered.at(-1).rows[0].phase = 'interrupted';
  const { sha256: _oldHash, ...tamperedBody } = tampered.at(-1);
  tampered.at(-1).sha256 = hashObject(tamperedBody);
  assert.equal((await inspectStudyAttemptRecords(tampered)).entries.at(-1).status, 'invalid');
  const staleDigest = structuredClone(session.document.authoredRecords);
  staleDigest.at(-1).recordedSHA256 = digest('stale settlement digest');
  const { sha256: _oldDigestHash, ...staleDigestBody } = staleDigest.at(-1);
  staleDigest.at(-1).sha256 = hashObject(staleDigestBody);
  assert.equal((await inspectStudyAttemptRecords(staleDigest)).entries.at(-1).status, 'invalid');
});

test('a later copy cannot backdate an attempt to a revision that lacked it', async () => {
  const session = await project();
  const projectId = session.state.project.id;
  await saveStudyAttempt(session, receipt(), projectId, 1, () => true);
  await saveStudyAttempt(session, receipt('attempt-2'), projectId, 2, () => true);
  const [first, second] = session.document.authoredRecords;
  const { sha256, ...body } = second;
  body.baseRevision = 1;
  const backdated = { ...body, sha256: hashObject(body) };
  assert.equal((await inspectStudyAttemptRecords([backdated])).entries[0].status, 'integrity-checked-untrusted');
  await session.save({ ...session.document, authoredRecords: [first, backdated] });
  const sealed = await exportStudyAttemptPackage(session, projectId, 4, () => true, () => true);
  const opened = await inspectStudyAttemptPackage(sealed.text);
  assert.deepEqual(opened.evidence.entries.map(entry => entry.status), ['integrity-checked-untrusted', 'invalid']);
});

test('two hidden copies still reserve the attempt during a project write', async () => {
  const session = await project();
  const projectId = session.state.project.id;
  const first = receipt();
  await saveStudyAttempt(session, first, projectId, 1, () => true);
  const stored = session.document.authoredRecords.at(-1);
  await session.save({ ...session.document, authoredRecords: [stored, stored] });
  const revision = session.state.project.revision;
  await assert.rejects(saveStudyAttempt(session, first, projectId, revision, () => true), { code: 'DUPLICATE' });
  assert.equal(session.state.project.revision, revision);
  assert.equal(session.document.authoredRecords.length, 2);
  const next = await saveStudyAttempt(session, receipt('attempt-2'), projectId, revision, () => true);
  assert.equal(next.readback, 'verified-untrusted');
  const history = await inspectStudyAttemptRecords(session.document.authoredRecords);
  assert.deepEqual(history.entries.map(row => row.status), ['invalid', 'invalid', 'integrity-checked-untrusted']);
});

test('export cancellation observed after package sealing returns no package', async () => {
  const session = await project();
  let reads = 0;
  const signal = { get aborted() { return ++reads >= 2; } };
  const late=new AbortController();
  await assert.rejects(exportStudyAttemptPackage(session,session.state.project.id,1,()=>true,({action})=>{
    if(action==='release') late.abort();
    return true;
  },late.signal),{code:'CANCELLED'});
  await assert.rejects(exportStudyAttemptPackage(session, session.state.project.id, 1, () => true, () => true, signal), error => error.code === 'CANCELLED');
});

test('export cancellation from the final live release selector returns no package',async()=>{
  const session=await project(), controller=new AbortController();
  let releaseApproved=false, selectorCalls=0;
  const selected=()=>{
    selectorCalls++;
    if(releaseApproved) controller.abort();
    return true;
  };
  const permit=({action})=>{
    if(action==='release') releaseApproved=true;
    return true;
  };
  await assert.rejects(exportStudyAttemptPackage(session,session.state.project.id,1,selected,permit,controller.signal),
    {code:'CANCELLED'});
  assert.equal(selectorCalls,5);
});

test('export requires live whole-project permission both before sealing and at exact release',async()=>{
  const session=await project(),id=session.state.project.id;
  for(const policy of [undefined,()=>Promise.resolve(true),({action})=>action==='prepare']) {
    await assert.rejects(exportStudyAttemptPackage(session,id,1,()=>true,policy),{code:'PERMISSION_DENIED'});
  }
  const decisions=[];
  const sealed=await exportStudyAttemptPackage(session,id,1,()=>true,request=>{
    decisions.push(request);
    return Object.isFrozen(request) && request.scope==='whole-project';
  });
  assert.deepEqual(decisions.map(({action,packageSHA256})=>[action,packageSHA256]),
    [['prepare',null],['release',sealed.packageSHA256]]);
  assert.equal((await inspectStudyAttemptPackage(sealed.text)).permissionStatus,'not-assessed');
});

test('a superseded write stays private when its project is reselected during readback', async () => {
  const session = await project(), projectId = session.state.project.id;
  const save = session.store.save.bind(session.store);
  const open = session.store.open.bind(session.store);
  let selected = true;
  session.store.save = async (...args) => {
    const acknowledged = await save(...args);
    selected = false;
    return acknowledged;
  };
  session.store.open = async (...args) => {
    selected = true;
    return open(...args);
  };
  const saved = await saveStudyAttempt(session, receipt(), projectId, 1, () => selected);
  assert.equal(selected, true);
  assert.equal(saved.publicationAllowed, false);
  assert.equal(saved.readback, 'verified-untrusted');
  assert.equal(saved.revision, 2);
  assert.equal(session.document.authoredRecords.length, 1);
  await assert.rejects(saveStudyAttempt(session, receipt(), projectId, 2, () => true), { code: 'DUPLICATE' });
});

test('a disappearing selector after readback preserves the write acknowledgement and withholds publication', async () => {
  const session = await project(), projectId = session.state.project.id;
  const open = session.store.open.bind(session.store);
  let closed = false;
  session.store.open = async (...args) => {
    const snapshot = await open(...args);
    closed = true;
    return snapshot;
  };
  const saved = await saveStudyAttempt(session, receipt(), projectId, 1, () => {
    if (closed) throw Error('closed view');
    return true;
  });
  assert.equal(saved.publicationAllowed, false);
  assert.equal(saved.readback, 'verified-untrusted');
  assert.equal(saved.accepted, 'unsaved-memory');
  assert.equal(session.state.project.revision, 2);
  assert.equal(session.document.authoredRecords.length, 1);
});

test('lost persisted readback is bounded and leaves the durable record untrusted', async () => {
  const session = await project();
  const originalOpen = session.store.open.bind(session.store);
  session.store.open = (...args) => new Promise(resolve => setTimeout(() => resolve(originalOpen(...args)), 300));
  const started = Date.now();
  const saved = await saveStudyAttempt(session, receipt(), session.state.project.id, 1, () => true);
  assert.equal(saved.readback, 'unavailable');
  assert.ok(Date.now() - started < 1000);
  const local = await inspectStudyAttemptRecords(session.document.authoredRecords);
  assert.equal(local.entries[0].status, 'integrity-checked-untrusted');
});
