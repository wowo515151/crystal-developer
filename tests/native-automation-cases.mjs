import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createWorkbenchAutomation } from '../apps/headless/src/workbench-automation-core.ts';
import { createAutomationFacade } from '../apps/headless/src/automation-facade-core.ts';
import { AutomationFault } from '../apps/headless/src/automation-common.ts';
import { createAutomationLedger } from '../apps/headless/src/automation-ledger-core.ts';
import { defaultRunBudget } from '../packages/runner/src/run-budget.ts';
import { ArtifactStore, MemoryArtifactBackend } from '../packages/artifacts/src/store.ts';
import registry from '../packages/contracts/registry.json' with { type: 'json' };
import { limits } from '../apps/headless/src/automation-profile.mjs';

const sha = text => createHash('sha256').update(text).digest('hex');
const hash = async text => sha(text);
const provenance = { origin: 'synthetic_fixture', extraction: 'derived', review: 'unreviewed',
  phaseMatch: 'unresolved', sources: [], methodId: 'method:automation-fixture', methodVersion: '1',
  inputIds: [], limitations: ['Native metadata fixture; no source execution.'] };
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const rejected = (work, code) => assert.rejects(async () => work(), e => e instanceof AutomationFault && e.code === code);

/** Real shared automation and artifact store with fixed, non-executing host callbacks. */
export async function runNativeAutomationCases(contracts, observe, stage) {
  stage('initialize');
  const WorkbenchAutomation = createWorkbenchAutomation(contracts, defaultRunBudget);
  const AutomationLedger = createAutomationLedger(contracts);
  const { createAutomation } = createAutomationFacade(contracts);
  let source = { documentId: 'document:automation', revision: 1, source: 'original source' };
  const inputs = { value: 'original' };
  const initial = { revision: 1, schemaId: 'schema:fixture', schemaVersion: '1', schemaHash: 'a'.repeat(64),
    inputs, hash: sha(JSON.stringify(inputs)) };
  const pending = new Map(), records = new Map(), starts = [], reservations = [], cancellations = [];
  let failHash = false, validationCount = 0, rejectedPreparation = 0, automation;
  const store = new ArtifactStore({ projectId: 'project:automation', backend: new MemoryArtifactBackend(),
    validators: contracts, authorizeSelection: () => true });
  const humanEdit = (expected, text) => {
    if (source.revision !== expected) throw new AutomationFault('REVISION_CONFLICT', 'Source changed.');
    source = { ...source, revision: expected + 1, source: text };
  };
  const finish = async (id, state) => {
    const submission = records.get(id), done = pending.get(id);
    assert.ok(submission && done);
    const output = store.openRun({ runId: id, source: submission.source, provenance });
    if (state === 'succeeded') await output.outputJson({ name: 'fixture-output', value: { retained: true } });
    const artifacts = await output.finish(state);
    automation.complete({ run: { runId: id, source: submission.source, input: submission.input, mode: submission.mode },
      state, artifacts, diagnostics: [] });
    done.resolve(); pending.delete(id);
    return artifacts;
  };
  const hooks = {
    enabled: true, identity: { releaseId: 'release:native-fixture', sourceCommit: 'native-fixture',
      sdkVersion: 'native-fixture', runtimeVersion: 'native-fixture', compilerVersion: 'not-executed',
      bindings: [], registry },
    source: () => source, replaceSource: humanEdit, inputChanged: () => {},
    validateInputs: value => { if (value.value !== 'original') throw new AutomationFault('VALIDATION_FAILED', 'Invalid fixture inputs.'); },
    hash: async text => { if (failHash) throw Error('withheld hash failure'); return hash(text); },
    reserve: id => reservations.push(id), preparationRejected: () => { rejectedPreparation++; },
    start: submission => {
      starts.push(submission.runId); records.set(submission.runId, submission);
      const done = deferred(); pending.set(submission.runId, done); return done.promise;
    },
    cancel: async id => { cancellations.push(id); await finish(id, 'cancelled'); },
    compile: async () => { validationCount++; return { accepted: true, compilerVersion: 'not-executed', diagnostics: [] }; },
    artifacts: id => automation.ledger.get(id).artifacts,
    readArtifact: async request => {
      const run = automation.ledger.get(request.runId);
      if (!run.artifacts.some(a => a.id === request.artifactId)) throw new AutomationFault('ARTIFACT_NOT_FOUND', 'Artifact not retained.');
      const selected = await store.select(request.artifactId);
      const page = store.readChunk(selected, { offset: request.offset, limit: request.limit });
      return { ...request, total: page.total, rows: [{ format: 'json-text', encoding: 'utf-16',
        text: page.text, nextOffset: page.nextOffset }], truncated: page.truncated };
    },
    exportProject: async () => { throw new AutomationFault('UNAVAILABLE', 'Not part of this fixture.'); },
    importProject: async () => { throw new AutomationFault('UNAVAILABLE', 'Not part of this fixture.'); }
  };
  automation = new WorkbenchAutomation(hooks, initial);
  const api = createAutomation({ automation: (method, request, signal) => automation.dispatch(method, request, signal) });
  const check = (name, work) => { stage(name); return Promise.resolve().then(work).then(() => observe(name)); };
  await check('source-cas-interleaved-human-edit', async () => {
    const before = await api.getSource();
    const results = await Promise.allSettled([
      api.setSource({ expectedRevision: before.revision, source: 'a' }),
      api.setSource({ expectedRevision: before.revision, source: 'b' }) ]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(results.find(r => r.status === 'rejected').reason.code, 'REVISION_CONFLICT');
    const current = await api.getSource();
    const delayed = api.setSource({ expectedRevision: current.revision, source: 'delayed' });
    humanEdit(current.revision, 'newer human edit');
    await rejected(() => delayed, 'REVISION_CONFLICT');
    assert.equal((await api.getSource()).source, 'newer human edit');
    assert.equal(starts.length, 0);
  });
  await check('input-cas-validation-and-exact-hash', async () => {
    const before = await api.getInputs();
    await rejected(() => api.setInputs({ expectedRevision: before.revision, inputs: { value: 'wrong' } }), 'VALIDATION_FAILED');
    const results = await Promise.allSettled([1, 2].map(() => api.setInputs({ expectedRevision: before.revision, inputs: before.inputs })));
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(results.find(r => r.status === 'rejected').reason.code, 'REVISION_CONFLICT');
    const current = await api.getInputs();
    assert.equal(current.revision, before.revision + 1);
    assert.equal(current.hash, sha(JSON.stringify(current.inputs)));
    assert.equal(starts.length, 0);
  });
  await check('exact-validation-without-start', async () => {
    const s = await api.getSource(), i = await api.getInputs();
    const result = await api.validate({ sourceRevision: s.revision, inputRevision: i.revision });
    assert.equal(result.accepted, true); assert.equal(result.executed, false); assert.equal(result.sourceHash, s.hash);
    assert.equal(validationCount, 1); assert.equal(starts.length, 0);
    await rejected(() => api.validate({ sourceRevision: s.revision - 1, inputRevision: i.revision }), 'REVISION_CONFLICT');
  });
  let first, request, artifact;
  await check('immutable-submission-idempotency-and-conflict', async () => {
    const s = await api.getSource(), i = await api.getInputs();
    request = { sourceRevision: s.revision, inputRevision: i.revision, idempotencyKey: 'exact-reference', mode: 'headless' };
    const pair = await Promise.all([api.submitRun(request), api.submitRun(request)]); first = pair[0];
    assert.equal(first.runId, pair[1].runId); assert.equal(first.sourceHash, s.hash);
    assert.equal(starts.length, 1); assert.equal(first.state, 'queued');
    humanEdit(s.revision, 'edit after submission');
    assert.equal((await api.submitRun(request)).runId, first.runId);
    await rejected(() => api.submitRun({ ...request, mode: 'visual' }), 'IDEMPOTENCY_CONFLICT');
    await rejected(() => api.submitRun({ ...request, campaignId: 'campaign:unavailable' }), 'IDEMPOTENCY_CONFLICT');
    assert.equal(records.get(first.runId).source.hash, s.hash);
    [artifact] = await finish(first.runId, 'succeeded');
    assert.equal((await api.getRun({ runId: first.runId })).state, 'succeeded');
    assert.equal((await api.getSource()).source, 'edit after submission');
  });
  await check('artifact-access-and-safe-protocol-errors', async () => {
    const listed = await api.listArtifacts({ runId: first.runId });
    assert.equal(listed.artifacts[0].id, artifact.id);
    const page = await api.readArtifact({ runId: first.runId, artifactId: artifact.id, offset: 0, limit: 100 });
    assert.deepEqual(JSON.parse(page.rows[0].text), { retained: true });
    await rejected(() => api.getRun({ runId: 'run:missing' }), 'RUN_NOT_FOUND');
    await rejected(() => api.readArtifact({ runId: first.runId, artifactId: 'artifact:missing', offset: 0, limit: 1 }), 'ARTIFACT_NOT_FOUND');
    const bad = await api.dispatch({ protocolVersion: 1, requestId: 'bad:1', method: 'setSource', arguments: { source: 'inert' } });
    assert.equal(bad.error.code, 'VALIDATION_FAILED'); assert.equal(bad.error.details.fieldPath, '/arguments/expectedRevision');
    let reads = 0;
    const accessor = await api.dispatch({ protocolVersion: 1, requestId: 'getter:1', method: 'getInputs', get arguments() { reads++; return {}; } });
    assert.equal(accessor.error.code, 'SERIALIZATION_INVALID'); assert.equal(reads, 0);
    const inert = createAutomation({ automation: async () => { throw Error('WITHHELD_PROGRAM_BODY'); } });
    assert.equal(JSON.stringify(await inert.dispatch({ protocolVersion: 1, requestId: 'safe:1', method: 'getCapabilities', arguments: {} })).includes('WITHHELD_PROGRAM_BODY'), false);
  });
  await check('bounded-events-gap-and-cursor', async () => {
    for (let sequence = 1; sequence <= 300; sequence++) automation.event({ runId: first.runId, sequence, type: 'log',
      timestamp: '2026-12-01T10:00:00.000Z', payload: { message: 'bounded-event' } });
    const page = await api.readEvents({ runId: first.runId, after: 0, limit: 20 });
    assert.equal(page.gap, true); assert.equal(page.truncated, true); assert.equal(page.events[0].type, 'gap');
    assert.ok(page.events.length <= 20 && page.events.every(contracts.validateRunEvent));
    const next = await api.readEvents({ runId: first.runId, after: page.nextAfter, limit: 20 });
    assert.ok(next.events.every(e => e.sequence > page.nextAfter));
  });
  await check('shared-ui-submit-cancel-and-recover', async () => {
    const ui = automation.runUI('visual');
    for (let n = 0; n < 100 && starts.length < 2; n++) await new Promise(r => setTimeout(r, 1));
    assert.equal(starts.length, 2);
    const id = starts.at(-1);
    await Promise.all([api.cancelRun({ runId: id }), api.cancelRun({ runId: id })]);
    await ui;
    assert.equal(cancellations.filter(x => x === id).length, 1);
    assert.equal((await api.getRun({ runId: id })).state, 'cancelled');
    const s = await api.getSource(), i = await api.getInputs();
    const recovered = await api.submitRun({ sourceRevision: s.revision, inputRevision: i.revision, idempotencyKey: 'recovered', mode: 'headless' });
    await finish(recovered.runId, 'succeeded');
    assert.equal((await api.getRun({ runId: recovered.runId })).state, 'succeeded');
  });
  await check('preparation-rejection-and-recovery', async () => {
    const s = await api.getSource(), i = await api.getInputs();
    failHash = true;
    try { await rejected(() => api.submitRun({ sourceRevision: s.revision, inputRevision: i.revision, idempotencyKey: 'bad-hash', mode: 'headless' }), 'INTERNAL_ERROR'); }
    finally { failHash = false; }
    assert.equal(rejectedPreparation, 1);
    assert.equal((await api.getSource()).hash, s.hash);
    assert.equal(starts.length, 3);
  });
  await check('bounded-ledger-no-eviction', async () => {
    const ledger = new AutomationLedger(), original = await api.getRun({ runId: first.runId });
    for (let n = 0; n < limits.maxRuns; n++) await ledger.reserve('key:' + n, 'binding:' + n,
      async () => ({ record: { ...original, runId: 'run:capacity:' + n, artifacts: [], diagnostics: [] }, start() {} }));
    await rejected(() => ledger.reserve('extra', 'extra', async () => ({ record: original, start() {} })), 'RESOURCE_LIMIT');
    assert.equal((await ledger.lookup('key:0', 'binding:0')).runId, 'run:capacity:0');
    assert.throws(() => ledger.lookup('key:0', 'different'), e => e.code === 'IDEMPOTENCY_CONFLICT');
  });
  return { starts: starts.length, cancellations: cancellations.length, validationCount, rejectedPreparation,
    retainedKeys: limits.maxRuns, artifactHash: artifact.hash };
}
