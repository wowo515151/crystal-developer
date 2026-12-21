// Authored data only. Two independent real IndexedDB connections share one project.
import { NativeIndexedDbProjectBackend } from '../../../packages/projects/src/native-indexeddb.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../../packages/projects/src/owned-project-contracts.ts';
import { sha256Text as sha } from '../../../packages/chains/src/sha256.ts';

const check = (value, code) => { if (!value) throw Error(code); };
async function rejects(work, code) {
  try { await work(); } catch (error) { check(error?.code === code, 'WRONG_ERROR'); return; }
  throw Error('MISSING_ERROR');
}
const nonce = new URL(location.href).searchParams.get('nonce');
const name = 'crystal-project-test-' + nonce;
const id = 'project:cas-fixture';
const services = { hash: sha, timestamp: () => new Date().toISOString() };
const budget = { sourceBytes: 262144, inputBytes: 2097152, rpcBytes: 1048576, guestHeapBytes: 1048576,
  guestStackBytes: 65536, pendingCalls: 1, logEvents: 10, logBytes: 1024, wallTimeMs: 1000,
  compileTimeMs: 1000, artifactBytes: 1048576, nativeWorkers: 1 };
async function document(label, revision) {
  const source = '// Authored inert project fixture ' + label + '\n';
  const inputs = { label, ordered: [3, 1, 2], precise: '1.0000000000000000001' };
  return { source: { documentId: 'document:cas-fixture', revision, source, hash: await sha(source) },
    input: { revision, schemaId: 'input:cas-fixture', schemaVersion: '1',
      schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await sha(JSON.stringify(inputs)) },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
}
async function run() {
  let phase = 'create', a, b, reopened;
  try {
    a = new NativeIndexedDbProjectBackend(name); b = new NativeIndexedDbProjectBackend(name);
    const first = createOwnedProjectStore(a, services), second = createOwnedProjectStore(b, services);
    const initial = await document('initial', 1);
    const left = await document('left', 2), right = await document('right', 2);
    const created = await first.create(id, 'Concurrent project', initial);
    check(created.durability === 'indexeddb' && !created.unsaved, 'CREATE');
    // Open both independent connections before submitting competing writes.
    const [one, two] = await Promise.all([first.open(id), second.open(id)]);
    check(one.project.revision === 1 && two.project.revision === 1, 'BASELINE');
    phase = 'race';
    const race = await Promise.allSettled([first.save(id, 1, left), second.save(id, 1, right)]);
    check(race.filter(x => x.status === 'fulfilled').length === 1 &&
      race.filter(x => x.status === 'rejected' && x.reason?.code === 'REVISION_CONFLICT').length === 1, 'CAS');
    const winner = race[0].status === 'fulfilled' ? left : right;
    const after = await first.open(id);
    check(after.project.revision === 2 && JSON.stringify(after.project.revisions[1].document) === JSON.stringify(winner)
      && JSON.stringify(after.project.revisions[0].document) === JSON.stringify(initial), 'WINNER');
    const beforeStale = await a.get(id);
    await rejects(() => second.save(id, 1, initial), 'REVISION_CONFLICT');
    check(await b.get(id) === beforeStale, 'STALE_PRESERVED');
    phase = 'finalize';
    const runId = 'run:cas-fixture';
    const manifest = { schema: 1, runId, state: 'failed', sourceHash: winner.source.hash,
      inputHash: winner.input.hash, emittedHash: null, releaseId: 'release:fixture',
      versions: { sdk: 'fixture', compiler: null, runtime: null, algorithms: [] }, seed: 0, budget,
      packs: [], models: [], scenarios: [], coverage: { fixture: 'authored' }, diagnostics: [], artifacts: [] };
    const run = { runId, projectRevision: 2, source: winner.source, input: winner.input, packs: [],
      state: 'failed', emittedJavaScript: null, manifest, artifacts: [] };
    const finalized = await second.finalize(id, 2, run);
    check(finalized.project.revision === 3 && finalized.project.runs.length === 1, 'FINALIZE');
    const durable = await b.get(id), storedRun = finalized.project.runs[0];
    const same = await first.finalize(id, 3, run);
    check(same.project.revision === 3 && await a.get(id) === durable, 'IDEMPOTENT');
    await rejects(() => first.finalize(id, 3, { ...run, manifest: { ...manifest, coverage: { fixture: 'changed' } } }), 'REVISION_CONFLICT');
    await rejects(() => first.finalize(id, 3, { ...run, runId: 'run:invalid', manifest: { ...manifest, runId: 'run:invalid', inputHash: '0'.repeat(64) } }), 'DATA_CORRUPT');
    check(await b.get(id) === durable, 'FAILURE_PRESERVED');
    const digest = await sha(durable), runHash = storedRun.hash;
    await a.close(); await b.close(); a = b = undefined;
    phase = 'reopen';
    reopened = new NativeIndexedDbProjectBackend(name);
    const restored = await createOwnedProjectStore(reopened, services).open(id);
    check(restored.durability === 'indexeddb' && !restored.unsaved && restored.project.revision === 3 &&
      await sha(await reopened.get(id)) === digest && restored.project.runs[0].hash === runHash &&
      JSON.stringify(restored.project.runs[0].source) === JSON.stringify(winner.source) &&
      JSON.stringify(restored.project.runs[0].input) === JSON.stringify(winner.input) &&
      JSON.stringify(restored.project.revisions[1].document) === JSON.stringify(winner), 'REOPEN_BINDING');
    await reopened.close(); reopened = undefined;
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = resolve; request.onerror = () => reject(Error('DELETE'));
      request.onblocked = () => reject(Error('DELETE_BLOCKED'));
    });
    return { ok: true, independentConnections: 2, commits: 1, conflicts: 1, revision: 3,
      immutableRun: true, idempotent: true, stalePreserved: true, failurePreserved: true, reopened: true,
      projectSHA256: digest, runSHA256: runHash, sourceSHA256: winner.source.hash,
      inputSHA256: winner.input.hash, testDatabaseRemoved: true };
  } catch { return { ok: false, phase }; }
  finally { await a?.close(); await b?.close(); await reopened?.close(); }
}
const result = await run();
await fetch('/__project_cas_result', { method: 'POST', headers: { 'content-type': 'application/json',
  'x-fixture-nonce': nonce }, body: JSON.stringify(result) });