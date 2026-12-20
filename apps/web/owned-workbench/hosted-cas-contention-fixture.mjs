import { canonical } from '/packages/imports/src/json.js';
import { sha256Text } from '/packages/chains/src/sha256.js';
import { inspectRetainedChainEvidence, prepareRetainedChainEvidence, saveRetainedChainEvidence } from '/apps/headless/src/retained-chain-evidence.js';
import { WorkbenchProjectSession } from '/apps/headless/src/project-session.js';
import { createOwnedProjectStore } from '/packages/projects/src/owned-project-contracts.js';
import { NativeIndexedDbProjectBackend } from '/packages/projects/src/native-indexeddb.js';

const check = (condition, code) => { if (!condition) throw Error(code); };
const el = id => document.getElementById(id);
const part = (root, name) => root.querySelector(`[data-part="${name}"]`);
const wait = async predicate => {
  const deadline = performance.now() + 15000;
  while (!predicate()) {
    if (performance.now() >= deadline) throw Error('DOM_TIMEOUT_' + phase);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
};
const rejected = async action => { try { await action(); return false; } catch { return true; } };
const nonce = new URL(location.href).searchParams.get('nonce');
let phase = 'IMPORT';
const realFetch = globalThis.fetch.bind(globalThis);
let fetchCount = 0;
globalThis.fetch = (...args) => { fetchCount++; return realFetch(...args); };
const status = root => part(root, 'status').textContent;
async function clickStatus(root, button, expected) {
  part(root, button).click();
  await wait(() => status(root).startsWith(expected) || status(root).includes('rejected:'));
  check(status(root).startsWith(expected), phase);
}
async function projectText() {
  el('retained-project-text').value = '';
  el('export-chain-project-text').click();
  await wait(() => el('retained-project-text').value.length > 0);
  return el('retained-project-text').value;
}
async function initial() {
  phase = 'CREATE'; el('title').value = 'Synthetic retained evidence cohort'; el('create').click();
  await wait(() => el('project-state').textContent.includes('indexeddb'));
  const id = el('project-id').value, a = el('chain-a-panel'), f = el('chain-f-panel');
  check(id.startsWith('project:'), 'PROJECT_ID');
  phase = 'SYNTHETIC_CAPTURE';
  const atoms = [0,1,2].map(i => [i, i % 2, 0].map(x => x.toFixed(4).padStart(10)).join('') + ' C');
  const sdf = ['11','Authored synthetic fixture 3D','','  3  0 V2000',...atoms,'M  END',
    '> <PUBCHEM_COMPOUND_CID>','11','','$$$$',''].join('\n');
  const record = { cid: '11', sourceUrl: 'https://pubchem.ncbi.nlm.nih.gov/compound/11',
    retrievalUrl: 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/11/SDF?record_type=3d',
    retrievedAt: '2026-12-19T00:00:00.000Z', rights: 'Authored synthetic fixture. No provider retrieval.',
    representation: 'PubChem SDF text returned by maintained client', dimension: 3,
    identityCheck: 'Embedded CID matches the requested CID.', sdf, sha256: await sha256Text(sdf) };
  const { chainAView } = await import('/apps/web/owned-workbench/entry.mjs');
  chainAView.setCapture({ schemaVersion: 2, cids: ['11','13'], records: [record,
    { cid: '13', unavailable: { code: 'UNAVAILABLE', message: 'Authored missing fixture.' } }] });
  phase = 'A_RUN'; await clickStatus(a, 'run', 'Completed 1 of 2 requested records.');
  phase = 'A_SAVE'; await clickStatus(a, 'save-evidence', 'Evidence retained in ' + id + ' · durable.');
  phase = 'F_RUN'; await wait(() => status(f) === 'Source studies loaded.');
  await clickStatus(f, 'run', 'Native case retained. Inspect the conditional evidence.');
  phase = 'F_SAVE'; await clickStatus(f, 'save-evidence', 'Evidence retained in ' + id + ' · durable.');
  phase = 'EXPORT'; const text = await projectText(), project = JSON.parse(text);
  const records = project.revisions.at(-1).document.authoredRecords.filter(row => row.kind === 'retained-chain-evidence');
  check(records.length === 2 && records[0].owner === 'chain-a' && records[1].owner === 'chain-f', 'RECORDS');
  check(new TextEncoder().encode(text).length <= 8 * 1024 * 1024 &&
    records.every(row => new TextEncoder().encode(row.packageText).length <= 2 * 1024 * 1024), 'LIMITS');

  phase = 'INDEPENDENT_SESSIONS';
  const name = 'crystal-project-test-' + nonce, id2 = 'project:concurrent-evidence';
  const backends = [new NativeIndexedDbProjectBackend(name), new NativeIndexedDbProjectBackend(name)];
  const entries = [], nativeReturns = [];
  let release, rejectGate, timer;
  const gate = new Promise((resolve, reject) => { release = resolve; rejectGate = reject; });
  const stores = backends.map((backend, index) => createOwnedProjectStore({
    durability: backend.durability,
    get: id => backend.get(id),
    compareAndSwap: async (id, expected, text) => {
      if (id !== id2 || expected !== 1) return backend.compareAndSwap(id, expected, text);
      try {
        const preimage = await backend.get(id);
        check(typeof preimage === 'string' && JSON.parse(preimage).revision === 1, 'CAS_PREIMAGE');
        entries.push({ index, expected, preimageSHA256: await sha256Text(preimage) });
        if (entries.length === 1) timer = setTimeout(() => rejectGate(Error('CAS_GATE_TIMEOUT')), 15000);
        if (entries.length === 2) {
          check(entries[0].index !== entries[1].index && entries[0].preimageSHA256 === entries[1].preimageSHA256, 'CAS_SAME_PREIMAGE');
          clearTimeout(timer); release();
        }
        await gate;
        const returned = await backend.compareAndSwap(id, expected, text);
        nativeReturns.push({ index, returned });
        return returned;
      } catch (error) { clearTimeout(timer); rejectGate(error); throw error; }
    }
  }, { hash: sha256Text, timestamp: () => new Date().toISOString() }));
  const doc = project.revisions[0].document;
  const created = await stores[0].create(id2, 'Concurrent synthetic evidence', doc);
  check(created.durability === 'indexeddb' && !created.unsaved, 'DURABLE_CREATE');
  const sessions = await Promise.all(stores.map(store => WorkbenchProjectSession.open(store, id2, '', doc)));
  check(sessions.every(s => s.state.project.revision === 1 && s.state.durability === 'indexeddb'), 'SAME_REVISION');
  const packages = [records[0].packageText, JSON.parse(records[1].packageText).entries.find(entry => entry.id === 'project').data];
  const candidates = await Promise.all(packages.map((portable, i) =>
    prepareRetainedChainEvidence(['chain-a','chain-f'][i], portable)));
  const portableCandidates = await Promise.all(candidates.map(row => inspectRetainedChainEvidence(row)));
  check(portableCandidates.every(row => row.trust === 'integrity-checked-untrusted' && row.packageText) &&
    sessions.every(session => session.document.authoredRecords.length === 0), 'UNSAVED_PORTABLE_CANDIDATES');
  phase = 'COMPETING_APPENDS';
  const outcomes = await Promise.allSettled(sessions.map((session, i) =>
    saveRetainedChainEvidence(session, 1, ['chain-a','chain-f'][i], packages[i])));
  const winners = outcomes.flatMap((result, i) => result.status === 'fulfilled' ? [i] : []);
  check(winners.length === 1 && outcomes[winners[0]].value.accepted === 'durable', 'ONE_DURABLE_WINNER');
  const winner = winners[0], loser = 1 - winner;
  check(entries.length === 2 && nativeReturns.length === 2 &&
    nativeReturns.find(row => row.index === winner)?.returned === true &&
    nativeReturns.find(row => row.index === loser)?.returned === false, 'NATIVE_CAS_RETURNS');
  check(outcomes[loser].status === 'rejected' && outcomes[loser].reason.code === 'REVISION_CONFLICT', 'STALE_CONFLICT');
  const first = await stores[winner].open(id2);
  const firstRows = first.project.revisions.at(-1).document.authoredRecords;
  check(first.project.revision === 2 && firstRows.length === 1 && firstRows[0].owner === ['chain-a','chain-f'][winner], 'NO_OVERWRITE');
  check(sessions[loser].state.project.revision === 2, 'CONFLICT_REFRESH');
  phase = 'EXPLICIT_RETRY';
  const retry = await saveRetainedChainEvidence(sessions[loser], 2, ['chain-a','chain-f'][loser], packages[loser]);
  check(retry.accepted === 'durable' && retry.state.project.revision === 3, 'RETRY_DURABLE');
  await Promise.all(backends.map(backend => backend.close()));
  const reopenedBackend = new NativeIndexedDbProjectBackend(name);
  const reopenedStore = createOwnedProjectStore(reopenedBackend, { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const reopenedSession = await WorkbenchProjectSession.open(reopenedStore, id2, '', doc);
  const exported = await reopenedSession.export(), durable = JSON.parse(exported);
  const savedRows = durable.revisions.at(-1).document.authoredRecords;
  check(durable.revision === 3 && savedRows.length === 2 && savedRows.map(r => r.owner).join() ===
    [winner, loser].map(i => ['chain-a','chain-f'][i]).join(), 'DURABLE_RECORDS');
  const inspected = await Promise.all(savedRows.map(row => inspectRetainedChainEvidence(row)));
  check(inspected.every(row => row.trust === 'integrity-checked-untrusted' && row.originClaim === 'native-produced-in-session') &&
    inspected.every(row => row.packageText && row.sha256), 'INERT_BINDINGS');
  check(savedRows[0].sha256 === firstRows[0].sha256, 'WINNER_PRESERVED');
  await reopenedBackend.close();
  await new Promise((resolve, reject) => { const request = indexedDB.deleteDatabase(name);
    request.onsuccess = resolve; request.onerror = reject; request.onblocked = () => reject(Error('TEST_DB_BLOCKED')); });
  return { ok: true, entries, nativeReturns, winner, loserCode: outcomes[loser].reason.code, revisions: [1,2,3],
    owners: inspected.map(row => row.owner), recordHashes: inspected.map(row => row.sha256),
    packageHashes: inspected.map(row => row.packageSHA256), exportSHA256: await sha256Text(exported),
    durable: true, winnerPreserved: true, testDatabaseRemoved: true, inert: true, unsavedCandidatesPortable: true,
    substitutions: ['Authored synthetic A capture and fixed synthetic F case; no backend or CAS substitution'] };
}
let report;
try { await import('/apps/web/owned-workbench/entry.mjs'); report = await initial(); }
catch (error) { report = { ok: false, phase, code: String(error.message).slice(0, 96) }; }
await fetch('/__cas_contention_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
