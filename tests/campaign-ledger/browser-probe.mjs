import { config } from '/probe-config.mjs';
import { NativeCampaignLedger } from '../../apps/headless/src/campaign-ledger.ts';
import { WorkbenchProjectSession } from '../../apps/headless/src/project-session.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../packages/projects/src/owned-project-contracts.ts';
import { NativeIndexedDbProjectBackend } from '../../packages/projects/src/native-indexeddb.ts';

// A synthetic custody fixture. It never executes a study or uses the user project database.
const projectId = 'project:campaign-browser';
const profile = { id: 'profile:fixture', version: '1', sha256: 'a'.repeat(64),
  dependencies: [{ id: 'model:fixture', version: '1', sha256: 'b'.repeat(64) }] };
const budget = { sourceBytes: 1, inputBytes: 1, rpcBytes: 1, guestHeapBytes: 1048576, guestStackBytes: 65536,
  pendingCalls: 1, logEvents: 1, logBytes: 1, wallTimeMs: 1, compileTimeMs: 1, artifactBytes: 1, nativeWorkers: 1 };
let clock = 1000, available = true;
const host = { nowMs: () => clock, newId: () => 'campaign:browser',
  resolveProfile: async () => available ? structuredClone(profile) : undefined };
const request = { profileId: profile.id, profileVersion: profile.version, profileHash: profile.sha256,
  taskInputRevision: 1, seed: 7, wallTimeMs: 100, maxStudies: 3 };
const hash = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
  .map(byte => byte.toString(16).padStart(2, '0')).join('');
const services = { hash, timestamp: () => '2026-12-18T00:00:00.000Z' };
function check(condition, message) { if (!condition) throw new Error(message); }
async function rejects(work, message) {
  let rejected = false;
  try { await work(); } catch { rejected = true; }
  check(rejected, message);
}
async function documentFixture() {
  const source = '// inert campaign browser fixture';
  const inputs = { productSpec: { form: 'fixture' }, conditions: { temperature: null }, economics: {}, constraints: {} };
  return { source: { documentId: 'document:campaign-browser', revision: 1, source, hash: await hash(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await hash(JSON.stringify(inputs)) },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
}
function connect() {
  const backend = new NativeIndexedDbProjectBackend(config.database);
  return { backend, store: createOwnedProjectStore(backend, services) };
}
async function prepare() {
  const { backend, store } = connect();
  try {
    check(await backend.get(projectId) === undefined, 'Test project already exists');
    const doc = await documentFixture();
    const session = await WorkbenchProjectSession.open(store, projectId, 'Campaign browser fixture', doc);
    const runId = 'run:browser-fixture';
    await session.capture(runId, doc);
    const manifest = { schema: 1, runId, state: 'failed', sourceHash: doc.source.hash, inputHash: doc.input.hash,
      emittedHash: null, releaseId: 'release:fixture', versions: { sdk: '1', compiler: null, runtime: null, algorithms: [] },
      seed: 7, budget, packs: [], models: profile.dependencies, scenarios: [], coverage: { synthetic: true },
      diagnostics: [], artifacts: [] };
    await session.finalize({ run: { runId, source: doc.source, input: doc.input }, state: 'failed',
      compilation: null, artifacts: [] }, manifest);
    const ledger = new NativeCampaignLedger(session, host);
    const created = await ledger.create(request);
    const committed = await ledger.commit(created.event.campaignId, 1, 'batch:one', 'key:one', runId);
    const paused = await ledger.transition(created.event.campaignId, 2, 'pause');
    check(created.accepted === 'durable' && committed.accepted === 'durable' && paused.accepted === 'durable',
      'Preparation did not use durable IndexedDB');
    const state = await ledger.inspect(created.event.campaignId);
    check(state.status === 'paused' && state.checkpoint === 3 && state.committedRunCount === 1, 'Prepared checkpoint mismatch');
    return { phase: 'prepared', accepted: paused.accepted, checkpoint: state.checkpoint, checkpointHash: state.checkpointHash,
      deadlineMs: state.pin.deadlineMs, committedRunCount: state.committedRunCount, batchHash: committed.event.hash };
  } finally { await backend.close(); }
}
async function reopen() {
  check(performance.getEntriesByType('navigation')[0]?.type === 'reload', 'Reload the page before reopening');
  const first = connect(), second = connect();
  try {
    const doc = await documentFixture();
    const a = await WorkbenchProjectSession.open(first.store, projectId, 'Unused', doc);
    const b = await WorkbenchProjectSession.open(second.store, projectId, 'Unused', doc);
    check(!a.state.unsaved && a.state.durability === 'indexeddb', 'Reopened project is not durable');
    const ledger = new NativeCampaignLedger(a, host), competitor = new NativeCampaignLedger(b, host);
    const id = 'campaign:browser', before = await ledger.inspect(id);
    check(before.status === 'paused' && before.checkpoint === 3 && before.pin.startedMs === 1000
      && before.pin.deadlineMs === 1100 && before.committedRunCount === 1, 'Reopened checkpoint or deadline changed');
    check(before.candidateEvaluations === null && before.scientificCoverage === null, 'Unexpected scientific admission');
    const retry = await ledger.commit(id, 1, 'batch:one', 'key:one', 'run:browser-fixture');
    check(retry.event.seq === 2 && retry.accepted === 'durable', 'Idempotent retry changed custody');
    await rejects(() => ledger.commit(id, 1, 'batch:one', 'key:other', 'run:browser-fixture'), 'Conflicting key was accepted');
    available = false;
    try { await rejects(() => ledger.transition(id, 3, 'resume'), 'Missing dependencies were accepted'); }
    finally { available = true; }
    clock = 1010;
    const attempts = await Promise.allSettled([ledger.transition(id, 3, 'resume'), competitor.transition(id, 3, 'resume')]);
    check(attempts.filter(x => x.status === 'fulfilled').length === 1
      && attempts.filter(x => x.status === 'rejected').length === 1, 'Competing IndexedDB CAS did not yield one conflict');
    const rejected = attempts.find(x => x.status === 'rejected');
    check(rejected?.reason?.code === 'REVISION_CONFLICT', 'Competing write failed for a reason other than revision conflict');
    const fresh = await WorkbenchProjectSession.open(first.store, projectId, 'Unused', doc);
    const resumed = new NativeCampaignLedger(fresh, host);
    check((await resumed.inspect(id)).status === 'active', 'Resume was not persisted');
    clock = 1101;
    const exhausted = await resumed.transition(id, 4, 'resume');
    check(exhausted.accepted === 'durable', 'Exhaustion was not durable');
    await rejects(() => resumed.transition(id, 5, 'resume'), 'Terminal campaign reopened');
    const after = await resumed.inspect(id);
    check(after.status === 'exhausted' && after.pin.deadlineMs === 1100 && after.committedRunCount === 1,
      'Original deadline or committed custody changed');
    return { phase: 'reopened-after-reload', accepted: exhausted.accepted, before: {
      checkpoint: before.checkpoint, checkpointHash: before.checkpointHash, deadlineMs: before.pin.deadlineMs },
      retryHash: retry.event.hash, competingWrites: { fulfilled: 1, rejected: 1 },
      after: { status: after.status, checkpoint: after.checkpoint, checkpointHash: after.checkpointHash,
        deadlineMs: after.pin.deadlineMs, committedRunCount: after.committedRunCount,
        candidateEvaluations: after.candidateEvaluations, scientificCoverage: after.scientificCoverage } };
  } finally { await Promise.all([first.backend.close(), second.backend.close()]); }
}
async function cleanup() {
  check(/^crystal-project-test-campaign-[a-f0-9-]{36}$/.test(config.database), 'Unexpected database name');
  await new Promise((resolve, reject) => {
    const deletion = indexedDB.deleteDatabase(config.database);
    deletion.onsuccess = () => resolve();
    deletion.onerror = () => reject(deletion.error ?? new Error('Test database deletion failed'));
    deletion.onblocked = () => reject(new Error('Test database deletion blocked'));
  });
  return { phase: 'test-database-deleted' };
}
const result = document.getElementById('result');
const buttons = [...document.querySelectorAll('button')];
let busy = false;
async function run(action) {
  if (busy) return;
  busy = true;
  try { result.textContent = JSON.stringify({ ok: true, ...await action(), sourceHashes: config.sourceHashes,
    servedHashes: config.servedHashes, scope: 'Synthetic custody only; no scientific execution or public R2.' }, null, 2); }
  catch (error) { result.textContent = JSON.stringify({ ok: false, error: String(error?.message ?? error) }, null, 2); }
  finally { busy = false; }
}
document.getElementById('prepare').addEventListener('click', () => void run(prepare));
document.getElementById('reload').addEventListener('click', () => { if (!busy) location.reload(); });
document.getElementById('reopen').addEventListener('click', () => void run(reopen));
document.getElementById('cleanup').addEventListener('click', () => void run(cleanup));
