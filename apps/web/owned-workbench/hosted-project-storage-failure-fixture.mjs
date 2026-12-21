// Hosted-only fixture. Abort real transactions in this isolated browser profile.
import { WorkbenchProjectSession } from '/apps/headless/src/project-session.js';
import { createOwnedProjectStore } from '/packages/projects/src/owned-project-contracts.js';
import { NativeIndexedDbProjectBackend } from '/packages/projects/src/native-indexeddb.js';
import { sha256Text } from '/packages/chains/src/sha256.js';

const el = id => document.getElementById(id);
const check = (value, code) => { if (!value) throw Error(code); };
const nonce = new URL(location.href).searchParams.get('nonce');
const dbName = 'crystal-project-test-' + nonce;
const key = 'project-storage-failure-fixture';
let phase = 'IMPORT';
async function wait(predicate) {
  const deadline = performance.now() + 15000;
  while (!predicate()) {
    check(performance.now() < deadline, 'TIMEOUT_' + phase);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}
async function create(title) {
  const previous = el('project-id').value;
  el('title').value = title; el('create').click();
  await wait(() => el('project-state').textContent.includes('indexeddb') && el('project-id').value !== previous);
  return el('project-id').value;
}
async function open(id) {
  el('project-id').value = id; el('open').click();
  await wait(() => el('project-state').textContent.startsWith(id + ' '));
}
async function exported() {
  el('retained-project-text').value = ''; el('export-chain-project-text').click();
  await wait(() => el('retained-project-text').value.length > 0);
  return el('retained-project-text').value;
}
async function rejected(work, code) {
  try { await work(); return false; } catch (error) { return error?.code === code; }
}
async function initial() {
  phase = 'CREATE_UI';
  const a = await create('Storage fixture A'), b = await create('Storage fixture B');
  check(a !== b, 'DISTINCT');
  const bText = await exported(), state = el('project-state').textContent;
  const doc = JSON.parse(bText).revisions.at(-1).document;

  // A real read transaction for A aborts. The active B view must survive.
  phase = 'UI_READ_ABORT';
  const proto = IDBObjectStore.prototype, get = proto.get;
  let readAborts = 0;
  proto.get = function (id) {
    const request = get.call(this, id);
    if (this.transaction.db.name === 'crystal-user-projects-v1' && id === a) {
      readAborts++; this.transaction.abort();
    }
    return request;
  };
  try {
    el('project-id').value = a; el('open').click();
    await wait(() => el('status').textContent.includes('Project storage is unavailable'));
    check(readAborts === 1 && el('project-state').textContent === state, 'UI_PRESERVED');
  } finally { proto.get = get; }
  check(await exported() === bText, 'UI_EXPORT_PRESERVED');
  await open(a); await open(b);

  phase = 'NATIVE_READ_ABORT';
  const backend = new NativeIndexedDbProjectBackend(dbName);
  const store = createOwnedProjectStore(backend, { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const id = 'project:storage-original', recoveredId = 'project:storage-recovered';
  const created = await store.create(id, 'Storage original', doc);
  const original = await backend.get(id);
  check(created.durability === 'indexeddb' && JSON.parse(original).revision === 1, 'ORIGINAL');
  const cas = NativeIndexedDbProjectBackend.prototype.compareAndSwap;
  let attempts = 0, nativeReadAborts = 0;
  NativeIndexedDbProjectBackend.prototype.compareAndSwap = function (...args) { attempts++; return cas.apply(this, args); };
  proto.get = function (key) {
    const request = get.call(this, key);
    if (this.transaction.db.name === dbName && key === id) { nativeReadAborts++; this.transaction.abort(); }
    return request;
  };
  try {
    check(await rejected(() => WorkbenchProjectSession.open(store, id, 'Must not create', doc), 'STORAGE_UNAVAILABLE'), 'READ_CODE');
    check(nativeReadAborts === 1 && attempts === 0, 'NO_CREATE_ON_READ_FAILURE');
  } finally { proto.get = get; NativeIndexedDbProjectBackend.prototype.compareAndSwap = cas; }
  check(await backend.get(id) === original, 'READ_PRESERVED');

  // Abort the actual create/import CAS transaction. An unknown target must
  // never be shadowed by an unsaved fallback, even when the ID already exists.
  phase = 'CREATE_IMPORT_ABORT';
  let createImportAborts = 0;
  const missingId = 'project:storage-unconfirmed';
  proto.get = function (key) {
    const request = get.call(this, key);
    if (this.transaction.db.name === dbName && this.transaction.mode === 'readwrite' && (key === id || key === missingId)) {
      createImportAborts++; this.transaction.abort();
    }
    return request;
  };
  try {
    check(await rejected(() => store.create(id, 'Must not shadow', doc), 'STORAGE_UNAVAILABLE'), 'CREATE_ABORT_CODE');
    check(await rejected(() => store.import(original, id), 'STORAGE_UNAVAILABLE'), 'IMPORT_ABORT_CODE');
    check(await rejected(() => store.create(missingId, 'Unconfirmed', doc), 'STORAGE_UNAVAILABLE'), 'NEW_ABORT_CODE');
  } finally { proto.get = get; }
  const preserved = await store.open(id);
  check(createImportAborts === 3 && preserved.durability === 'indexeddb' && !preserved.unsaved &&
    await store.export(id) === original && await backend.get(id) === original &&
    await rejected(() => store.open(missingId), 'NOT_FOUND'), 'CREATE_IMPORT_PRESERVED');

  // Abort after scheduling the actual put, before the transaction commits.
  phase = 'WRITE_ABORT';
  const session = await WorkbenchProjectSession.open(store, id, '', doc);
  const put = proto.put; let writeAborts = 0;
  proto.put = function (...args) {
    const request = put.apply(this, args);
    if (this.transaction.db.name === dbName && args[0]?.id === id) {
      writeAborts++; this.transaction.abort();
    }
    return request;
  };
  let unsaved;
  try {
    unsaved = await session.save({ ...doc, preferences: { view: 'storage-fixture' } });
  } finally { proto.put = put; }
  check(writeAborts === 1 && unsaved.durability === 'memory' && unsaved.unsaved &&
    unsaved.project.revision === 2 && await backend.get(id) === original, 'ABORT_PRESERVED');
  const portable = await session.export();
  check(JSON.parse(portable).revision === 2, 'PORTABLE_UNSAVED');
  phase = 'RECOVER';
  const recovered = await store.import(portable, recoveredId);
  check(recovered.durability === 'indexeddb' && !recovered.unsaved && recovered.project.revision === 2, 'RECOVERED');
  const recoveredText = await backend.get(recoveredId);
  check(JSON.stringify(JSON.parse(recoveredText).revisions) === JSON.stringify(JSON.parse(portable).revisions), 'RECOVERED_BINDING');
  await backend.close();
  sessionStorage.setItem(key, JSON.stringify({ a, b, bHash: await sha256Text(bText), id, recoveredId,
    originalHash: await sha256Text(original), recoveredHash: await sha256Text(recoveredText),
    portableHash: await sha256Text(portable), readAborts, nativeReadAborts, writeAborts, attempts, createImportAborts, createImportPreserved: true }));
  location.reload();
}
async function reopened(saved) {
  phase = 'REOPEN';
  const backend = new NativeIndexedDbProjectBackend(dbName);
  const store = createOwnedProjectStore(backend, { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const original = await store.open(saved.id), recovered = await store.open(saved.recoveredId);
  check(original.project.revision === 1 && recovered.project.revision === 2 &&
    original.durability === 'indexeddb' && recovered.durability === 'indexeddb', 'REOPEN_REVISIONS');
  check(await sha256Text(await backend.get(saved.id)) === saved.originalHash &&
    await sha256Text(await backend.get(saved.recoveredId)) === saved.recoveredHash, 'REOPEN_HASHES');
  await backend.close();
  phase = 'UI_REOPEN';
  await open(saved.b); check(await sha256Text(await exported()) === saved.bHash, 'UI_REOPEN_BINDING');
  await open(saved.a);
  await new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(dbName);
    request.onsuccess = resolve; request.onerror = reject; request.onblocked = () => reject(Error('TEST_DB_BLOCKED'));
  });
  sessionStorage.removeItem(key);
  return { ok: true, ...saved, originalRevision: 1, recoveredRevision: 2, freshPage: true,
    uiPreserved: true, testDatabaseRemoved: true,
    substitution: 'Targeted real IndexedDB transaction aborts in an isolated hosted browser profile; no quota or disk exhaustion claim.' };
}
let report;
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null');
  if (saved) report = await reopened(saved); else await initial();
} catch (error) { report = { ok: false, phase, code: String(error.message).slice(0, 96) }; }
if (report) await fetch('/__project_storage_failure_result', { method: 'POST', headers: {
  'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
