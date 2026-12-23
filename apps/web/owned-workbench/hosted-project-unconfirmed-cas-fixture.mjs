// Hosted-only fault injection against an isolated native IndexedDB project database.
import { createOwnedProjectStore, ownedProjectSchemaPins } from '/packages/projects/src/owned-project-contracts.js';
import { NativeIndexedDbProjectBackend } from '/packages/projects/src/native-indexeddb.js';
import { sha256Text } from '/packages/chains/src/sha256.js';

const nonce = new URL(location.href).searchParams.get('nonce');
const db = 'crystal-project-test-' + nonce;
const key = 'project-unconfirmed-cas-fixture';
const check = (value, code) => { if (!value) throw Error(code); };
const services = { hash: sha256Text, timestamp: () => new Date().toISOString() };
let phase = 'INITIAL';
async function initial() {
  const backend = new NativeIndexedDbProjectBackend(db);
  const inputs = {};
  const doc = { source: { documentId: 'document:test', revision: 1, source: '', hash: await sha256Text('') },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs, hash: await sha256Text(JSON.stringify(inputs)) }, packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const peer = createOwnedProjectStore(backend, services);
  const results = {};
  for (const mode of ['committed', 'precommit', 'successor']) {
    phase = mode.toUpperCase();
    const id = 'project:unconfirmed-' + mode;
    let inject = false, writes = 0;
    const wrapper = { durability: 'indexeddb', get: id => backend.get(id), async compareAndSwap(...args) {
      if (!inject) return backend.compareAndSwap(...args);
      inject = false; writes++;
      if (mode !== 'precommit') {
        check(await backend.compareAndSwap(...args), 'CAS');
        if (mode === 'successor') await peer.save(id, 2, { ...doc, preferences: { owner: 'peer' } });
      }
      throw Error('Injected acknowledgement failure');
    } };
    const store = createOwnedProjectStore(wrapper, services);
    await store.create(id, 'Isolated CAS fixture', doc);
    inject = true;
    if (mode === 'successor') {
      let rejected = false;
      try { await store.save(id, 1, { ...doc, preferences: { owner: 'caller' } }); }
      catch (error) { rejected = error?.code === 'REVISION_CONFLICT'; }
      check(rejected && (await store.open(id)).project.revision === 3, 'SUCCESSOR');
    } else {
      const state = await store.save(id, 1, { ...doc, preferences: { owner: 'caller' } });
      check(state.project.revision === 2 && state.unsaved === (mode === 'precommit') &&
        state.durability === (mode === 'precommit' ? 'memory' : 'indexeddb'), 'STATE');
      check((await store.open(id)).durability === state.durability, 'SHADOW');
    }
    check(writes === 1, 'WRITES');
    const raw = await backend.get(id), parsed = JSON.parse(raw);
    check(parsed.revision === (mode === 'successor' ? 3 : mode === 'committed' ? 2 : 1), 'REVISION');
    if (mode === 'successor') check(parsed.revisions.at(-1).document.preferences.owner === 'peer', 'OWNER');
    results[mode] = { id, revision: parsed.revision, hash: await sha256Text(raw) };
  }
  await backend.close();
  sessionStorage.setItem(key, JSON.stringify(results));
  location.reload();
}
async function reopened(saved) {
  phase = 'REOPEN';
  const backend = new NativeIndexedDbProjectBackend(db), store = createOwnedProjectStore(backend, services);
  for (const mode of ['committed', 'precommit', 'successor']) {
    const item = saved[mode], state = await store.open(item.id), raw = await backend.get(item.id);
    check(state.durability === 'indexeddb' && !state.unsaved && state.project.revision === item.revision &&
      await sha256Text(raw) === item.hash, 'REOPEN_BINDING');
  }
  await backend.close();
  await new Promise((resolve, reject) => { const request = indexedDB.deleteDatabase(db);
    request.onsuccess = resolve; request.onerror = reject; request.onblocked = () => reject(Error('TEST_DB_BLOCKED')); });
  sessionStorage.removeItem(key);
  return { ok: true, committed: true, precommit: true, successor: true, freshPage: true, testDatabaseRemoved: true,
    hashes: Object.values(saved).map(item => item.hash) };
}
let report;
try { const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null'); if (saved) report = await reopened(saved); else await initial(); }
catch { report = { ok: false, phase, code: 'FIXTURE_ASSERTION' }; }
if (report) await fetch('/__project_unconfirmed_cas_result', { method: 'POST', headers: {
  'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
