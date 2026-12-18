import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { NativeCampaignLedger } from '../apps/headless/src/campaign-ledger.ts';

// Synthetic custody fixtures only. No scientific code, jobs or models run.
const digest = text => createHash('sha256').update(text, 'utf8').digest('hex');
let gate;
const hash = async text => {
  if (gate && text.includes('"kind":"native-campaign-ledger.v1"') && text.includes('"action":"pause"')) {
    const waiting = gate; gate = undefined; waiting.enter(); await waiting.release;
  }
  return digest(text);
};
const source = '// inert campaign fixture';
const inputs = { productSpec: { form: 'fixture' }, conditions: { temperature: null }, economics: {}, constraints: {} };
const doc = {
  source: { documentId: 'doc:campaign', revision: 1, source, hash: digest(source) },
  input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: digest(JSON.stringify(inputs)) },
  packs: [], priceOverrides: {}, authoredRecords: [], preferences: {}
};
const services = { hash, timestamp: () => '2026-12-18T00:00:00.000Z' };
let clock = 1000, nextId = 0, available = true;
const profile = { id: 'profile:fixture', version: '1', sha256: 'a'.repeat(64),
  dependencies: [{ id: 'model:fixture', version: '1', sha256: 'b'.repeat(64) }] };
const host = { nowMs: () => clock, newId: () => 'campaign:' + ++nextId,
  resolveProfile: async () => available ? structuredClone(profile) : undefined };
const request = { profileId: profile.id, profileVersion: profile.version, profileHash: profile.sha256,
  taskInputRevision: doc.input.revision, seed: 7, wallTimeMs: 100, maxStudies: 3 };
const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
const session = await WorkbenchProjectSession.open(store, 'project:campaign', 'Fixture', doc);
const budget = { sourceBytes: 1, inputBytes: 1, rpcBytes: 1, guestHeapBytes: 1048576, guestStackBytes: 65536,
  pendingCalls: 1, logEvents: 1, logBytes: 1, wallTimeMs: 1, compileTimeMs: 1, artifactBytes: 1, nativeWorkers: 1 };
async function retain(runId, modelVersion = '1') {
  await session.capture(runId, doc);
  const manifest = { schema: 1, runId, state: 'failed', sourceHash: doc.source.hash, inputHash: doc.input.hash,
    emittedHash: null, releaseId: 'release:fixture', versions: { sdk: '1', compiler: null, runtime: null, algorithms: [] },
    seed: 7, budget, packs: [], models: [{ id: 'model:fixture', version: modelVersion, sha256: 'b'.repeat(64) }],
    scenarios: [], coverage: { synthetic: true }, diagnostics: [], artifacts: [] };
  await session.finalize({ run: { runId, source: doc.source, input: doc.input }, state: 'failed',
    compilation: null, artifacts: [] }, manifest);
}
await retain('run:one');
await retain('run:two');
await retain('run:wrong-version', '2');
const ledger = new NativeCampaignLedger(session, host);
const mutable = structuredClone(request);
const creating = ledger.create(mutable);
mutable.seed = 99;
const created = await creating, cid = created.event.campaignId;
assert.equal(created.accepted, 'unsaved-memory');
assert.equal((await ledger.inspect(cid)).pin.seed, 7);
await assert.rejects(ledger.create({ ...request, profileHash: 'b'.repeat(64) }));
await assert.rejects(ledger.create({ ...request, taskInputRevision: 99 }));
const first = await ledger.commit(cid, 1, 'batch:one', 'key:one', 'run:one');
assert.equal(first.event.seq, 2);
const second = await ledger.commit(cid, 2, 'batch:two', 'key:two', 'run:two');
const retry = await ledger.commit(cid, 1, 'batch:one', 'key:one', 'run:one');
assert.equal(retry.event.hash, first.event.hash);
assert.equal((await ledger.inspect(cid)).committedRunCount, 2);
assert.equal((await ledger.inspect(cid)).candidateEvaluations, null);
assert.equal((await ledger.inspect(cid)).scientificCoverage, null);
await assert.rejects(ledger.commit(cid, 1, 'batch:one', 'key:one', 'run:two'));
await assert.rejects(ledger.commit(cid, 2, 'batch:one', 'key:one', 'run:one'));
await assert.rejects(ledger.commit(cid, 1, 'batch:one', 'key:other', 'run:one'));
await assert.rejects(ledger.commit(cid, 3, 'batch:three', 'key:three', 'run:one'));
await assert.rejects(ledger.commit(cid, 3, 'batch:missing', 'key:missing', 'run:missing'));
await assert.rejects(ledger.commit(cid, 3, 'batch:version', 'key:version', 'run:wrong-version'));
const other = await WorkbenchProjectSession.open(store, 'project:campaign', 'Unused', doc);
const otherLedger = new NativeCampaignLedger(other, host);
await ledger.transition(cid, 3, 'pause');
await assert.rejects(otherLedger.transition(cid, 3, 'interrupt'), { code: 'REVISION_CONFLICT' });
assert.equal((await ledger.inspect(cid)).status, 'paused');
available = false;
await assert.rejects(ledger.transition(cid, 4, 'resume'));
available = true;
await ledger.transition(cid, 4, 'resume');
await ledger.transition(cid, 5, 'interrupt');
const reopened = await WorkbenchProjectSession.open(store, 'project:campaign', 'Unused', doc);
const resumed = new NativeCampaignLedger(reopened, host);
clock = 1101;
await resumed.transition(cid, 6, 'resume');
const exhausted = await resumed.inspect(cid);
assert.equal(exhausted.status, 'exhausted');
assert.equal(exhausted.pin.deadlineMs, 1100);
assert.equal(exhausted.committedRunCount, 2);
await assert.rejects(resumed.transition(cid, 7, 'resume'));
assert.equal((await resumed.commit(cid, 1, 'batch:one', 'key:one', 'run:one')).event.hash, first.event.hash);
assert.equal(second.event.data.runId, 'run:two');

// A concurrent project edit during an asynchronous event hash must win or conflict.
clock = 1200;
const fresh = await resumed.create(request), freshId = fresh.event.campaignId;
let entered, release;
const enteredPromise = new Promise(resolve => { entered = resolve; });
const released = new Promise(resolve => { release = resolve; });
gate = { enter: entered, release: released };
const pending = resumed.transition(freshId, 1, 'pause');
await enteredPromise;
await reopened.save({ ...reopened.document, preferences: { changed: true } });
release();
await assert.rejects(pending, { code: 'REVISION_CONFLICT' });
assert.equal(reopened.document.preferences.changed, true);
assert.equal((await resumed.inspect(freshId)).checkpoint, 1);
await assert.rejects(resumed.transition(freshId, 1, 'finalize'));
assert.equal((await resumed.inspect(freshId)).status, 'active');
// Advance the clock while the event hash is pending, before the CAS.
let enteredLate, releaseLate;
const lateEntered = new Promise(resolve => { enteredLate = resolve; });
const lateReleased = new Promise(resolve => { releaseLate = resolve; });
gate = { enter: enteredLate, release: lateReleased };
const late = resumed.transition(freshId, 1, 'pause');
await lateEntered;
clock = 1301;
releaseLate();
await assert.rejects(late);
assert.equal((await resumed.inspect(freshId)).checkpoint, 1);
await resumed.transition(freshId, 1, 'pause');
assert.equal((await resumed.inspect(freshId)).status, 'exhausted');

// A portable copy does not gain project-bound campaign authority.
const portable = await reopened.export();
const copiedStore = createOwnedProjectStore(new MemoryProjectBackend(), services);
await copiedStore.import(portable, 'project:copy');
const copied = await WorkbenchProjectSession.open(copiedStore, 'project:copy', 'Unused', doc);
await assert.rejects(new NativeCampaignLedger(copied, host).inspect(cid));
// Internally malformed imported/edited custody cannot be used as a valid chain.
const rev = copied.state.project.revision;
await copied.appendAuthoredRecords(rev, [{ kind: 'native-campaign-ledger.v1', campaignId: 'campaign:bad' }]);
await assert.rejects(new NativeCampaignLedger(copied, host).inspect('campaign:bad'));
// A forged appended event cannot pass the chain hash check.
await reopened.appendAuthoredRecords(reopened.state.project.revision, [{ ...first.event, hash: '0'.repeat(64) }]);
await assert.rejects(resumed.inspect(cid));

// General project edits cannot replace an earlier campaign with a rehashed budget.
const historyStore = createOwnedProjectStore(new MemoryProjectBackend(), services);
const historySession = await WorkbenchProjectSession.open(historyStore, 'project:history', 'Fixture', doc);
const historyLedger = new NativeCampaignLedger(historySession, host);
const historyCreated = await historyLedger.create(request);
const { hash: originalHash, ...originalBody } = historyCreated.event;
const changedBody = structuredClone(originalBody);
changedBody.data.pin.deadlineMs += 10000;
const rewritten = { ...changedBody, hash: digest(JSON.stringify(changedBody)) };
assert.notEqual(rewritten.hash, originalHash);
await historySession.save({ ...historySession.document, authoredRecords: [rewritten] });
await assert.rejects(historyLedger.inspect(historyCreated.event.campaignId));
await historySession.save({ ...historySession.document, authoredRecords: [] });
await assert.rejects(historyLedger.inspect(historyCreated.event.campaignId));
const reused = new NativeCampaignLedger(historySession, { ...host, newId: () => historyCreated.event.campaignId });
await assert.rejects(reused.create(request));

// Backend failure uses the existing unsaved fallback, never a durable receipt.
const memory = new MemoryProjectBackend();
let failWrites = false;
const backend = { durability: 'indexeddb', get: id => memory.get(id),
  compareAndSwap: (...args) => failWrites ? Promise.reject(new Error('fixture offline')) : memory.compareAndSwap(...args) };
const fallbackStore = createOwnedProjectStore(backend, services);
const fallbackSession = await WorkbenchProjectSession.open(fallbackStore, 'project:fallback', 'Fixture', doc);
failWrites = true;
const fallback = await new NativeCampaignLedger(fallbackSession, host).create(request);
assert.equal(fallback.accepted, 'unsaved-memory');
console.log('Owned campaign custody checks passed; no scientific computation performed.');
