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
  sessionStorage.setItem('retained-evidence-fixture', JSON.stringify({ id, projectSHA256: await sha256Text(text),
    revision: project.revision, hashes: records.map(row => row.sha256) }));
  location.reload();
}
async function reopened(saved) {
  phase = 'OPEN'; const a = el('chain-a-panel'), f = el('chain-f-panel');
  await wait(() => status(f) === 'Source studies loaded.');
  check(status(a) === 'No retained capture.' && status(f) === 'Source studies loaded.' &&
    part(f, 'summary').textContent === 'No result.', 'NO_AUTO_RUN');
  el('project-id').value = saved.id; el('open').click();
  await wait(() => el('project-state').textContent.includes('revision ' + saved.revision + ' · indexeddb'));
  phase = 'INSPECT'; const before = fetchCount;
  el('inspect-chain-evidence').click();
  await wait(() => el('retained-chain-select').options.length === 2);
  const rows = JSON.parse(el('retained-chain-data').textContent);
  check(rows.every(row => row.trust === 'integrity-checked-untrusted' &&
    row.originClaim === 'native-produced-in-session' && row.binding.steps.every(step => step.method && step.outputSHA256)) &&
    rows[0].binding.sourceCaptureTrust === 'caller-supplied-unverified' &&
    rows[0].binding.selectedCid === '11' && rows[1].binding.source.studyId === 'synthetic:reference:pellet-a' &&
    rows.every((row, i) => row.sha256 === saved.hashes[i]), 'BINDING');
  const packages = [];
  for (const i of [0,1]) {
    el('retained-chain-select').value = String(i); el('show-chain-package').click();
    await wait(() => el('retained-chain-package').value.length > 0);
    packages.push(el('retained-chain-package').value); el('retained-chain-package').value = '';
  }
  phase = 'REOPEN_PACKAGES';
  part(a, 'package').value = packages[0];
  await clickStatus(a, 'reopen', 'Package integrity checked. Imported evidence remains unverified.');
  part(f, 'package').value = JSON.parse(packages[1]).entries.find(entry => entry.id === 'project').data;
  await clickStatus(f, 'reopen', 'Integrity checked. Imported evidence remains untrusted.');
  check(part(a, 'save-evidence').disabled && part(f, 'save-evidence').disabled, 'IMPORT_NOT_NATIVE');
  check(fetchCount === before, 'INERT_NETWORK');
  phase = 'EXPORT_AGAIN'; const text = await projectText();
  check(await sha256Text(text) === saved.projectSHA256, 'EXACT_PROJECT_EXPORT');
  const project = JSON.parse(text), records = project.revisions.at(-1).document.authoredRecords;
  phase = 'TAMPER';
  const tampered = structuredClone(records[0]); tampered.binding.inputsSHA256 = '0'.repeat(64);
  const { sha256: _old, ...body } = tampered; tampered.sha256 = await sha256Text(canonical(body));
  check(await rejected(() => inspectRetainedChainEvidence(tampered)), 'RESEALED_BINDING');
  check(await rejected(() => inspectRetainedChainEvidence({ ...records[0], packageText: '{invalid' })), 'MALFORMED');
  check(await rejected(() => prepareRetainedChainEvidence('chain-a', 'x'.repeat(2097153))), 'PACKAGE_LIMIT');
  const backend = new NativeIndexedDbProjectBackend('crystal-project-test-' + nonce);
  let failWrites = false;
  const injected = { durability: 'indexeddb', get: id => backend.get(id),
    compareAndSwap: (...args) => failWrites ? Promise.reject(Error('Fixture storage failure')) : backend.compareAndSwap(...args) };
  const store = createOwnedProjectStore(injected, { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const doc = project.revisions[0].document, testId = 'project:fixture-storage';
  phase = 'STORAGE_FAILURE';
  const created = await store.create(testId, 'Isolated storage failure fixture', doc);
  check(created.durability === 'indexeddb' && !created.unsaved, 'TEST_STORAGE');
  const session = await WorkbenchProjectSession.open(store, testId, '', doc);
  failWrites = true;
  const result = await saveRetainedChainEvidence(session, 1, 'chain-a', packages[0]);
  check(result.accepted === 'unsaved-memory' && result.state.unsaved && JSON.parse(await backend.get(testId)).revision === 1,
    'MEMORY_FALLBACK');
  check(await rejected(() => saveRetainedChainEvidence(session, 1, 'chain-f',
    JSON.parse(packages[1]).entries.find(entry => entry.id === 'project').data)), 'STALE_REVISION');
  const oversized = { ...doc, preferences: { padding: 'x'.repeat(8 * 1024 * 1024) } };
  check(await rejected(() => store.save(testId, session.state.project.revision, oversized)), 'PROJECT_LIMIT');
  await backend.close();
  await new Promise((resolve, reject) => { const request = indexedDB.deleteDatabase('crystal-project-test-' + nonce);
    request.onsuccess = resolve; request.onerror = reject; request.onblocked = () => reject(Error('TEST_DB_BLOCKED')); });
  sessionStorage.removeItem('retained-evidence-fixture');
  return { ok: true, projectId: saved.id, revision: saved.revision, projectSHA256: saved.projectSHA256,
    evidence: rows.map(({ owner, trust, originClaim, sha256, packageSHA256, binding }) =>
      ({ owner, trust, originClaim, sha256, packageSHA256, binding })),
    explicitSave: true, reopenedWithoutRun: true, inertNetworkRequests: fetchCount - before,
    importedSaveDisabled: true, malformedRejected: true, resealedMismatchRejected: true, staleRejected: true,
    packageLimitRejected: true, projectLimitRejected: true, storageFailure: result.accepted, testDatabaseRemoved: true,
    substitutions: ['Authored synthetic SDF and unavailable capture', 'Injected compare-and-swap failure on isolated IndexedDB backend'] };
}
let report;
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  const saved = JSON.parse(sessionStorage.getItem('retained-evidence-fixture') ?? 'null');
  if (saved) report = await reopened(saved); else await initial();
} catch (error) { report = { ok: false, phase, code: String(error.message).slice(0, 96) }; }
if (report) await fetch('/__retained_evidence_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
