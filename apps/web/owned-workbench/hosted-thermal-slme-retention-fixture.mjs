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
  await wait(() => part(root, button) && !part(root, button).disabled);
  part(root, button).click();
  await wait(() => status(root).startsWith(expected) || status(root).includes('rejected:'));
  check(status(root).startsWith(expected), status(root).replace(/^Evidence save rejected: /, '').slice(0, 80));
}
async function projectText() {
  el('retained-project-text').value = '';
  el('export-chain-project-text').click();
  await wait(() => el('retained-project-text').value.length > 0);
  return el('retained-project-text').value;
}
async function initial() {
  await wait(() => status(el('chain-f-panel')) === 'Source studies loaded.');
  phase = 'CREATE'; el('title').value = 'Synthetic thermal and SLME retention'; el('create').click();
  await wait(() => el('project-state').textContent.includes('indexeddb'));
  const id = el('project-id').value;
  check(id.startsWith('project:'), 'PROJECT_ID');
  const cases = [
    [el('chain-thermal-panel'), ['reference','strength-required','bounds-required'], 'Synthetic screen retained.'],
    [el('chain-slme-panel'), ['complete','missing-coverage','context-mismatch'], 'Synthetic screening retained.']
  ];
  for (const [root, names, success] of cases) for (const name of names) {
    phase = name; part(root, 'fixture').value = name;
    await clickStatus(root, 'run', success);
    await clickStatus(root, 'save-evidence', 'Evidence retained in ' + id + ' \u00b7 durable.');
  }
  phase = 'EXPORT'; const text = await projectText(), project = JSON.parse(text);
  const records = project.revisions.at(-1).document.authoredRecords.filter(r => r.kind === 'retained-chain-evidence');
  check(records.length === 6 && records.every(r => r.version === 3) && new TextEncoder().encode(text).length <= 8388608 &&
    records.every(r => new TextEncoder().encode(r.packageText).length <= 2097152), 'LIMITS');
  sessionStorage.setItem('thermal-slme-retention-fixture', JSON.stringify({ id, revision: project.revision,
    projectSHA256: await sha256Text(text), hashes: records.map(r => r.sha256) }));
  location.reload();
}
async function reopened(saved) {
  phase = 'OPEN'; const t = el('chain-thermal-panel'), l = el('chain-slme-panel');
  check(status(t) === 'Ready for a declared synthetic fixture.' && status(l) === 'Ready for a declared synthetic case.', 'NO_AUTO_RUN');
  el('project-id').value = saved.id; el('open').click();
  await wait(() => el('project-state').textContent.includes('revision ' + saved.revision + ' \u00b7 indexeddb'));
  await wait(() => status(el('chain-f-panel')) === 'Source studies loaded.');
  phase = 'INSPECT'; const before = fetchCount;
  el('inspect-chain-evidence').click(); await wait(() => el('retained-chain-select').options.length === 6);
  const rows = JSON.parse(el('retained-chain-data').textContent);
  check(rows.every((r,i) => r.trust === 'integrity-checked-untrusted' && r.sha256 === saved.hashes[i]) &&
    rows.map(r => r.owner).join() === 'chain-thermal,chain-thermal,chain-thermal,chain-slme,chain-slme,chain-slme' &&
    rows.map(r => r.binding.source.fixture ?? r.binding.source.preset).join() ===
      'reference,strength-required,bounds-required,complete,missing-coverage,context-mismatch' &&
    rows.every(r => r.binding.steps.length === 1 && r.binding.steps[0].status === 'succeeded' &&
      r.binding.steps[0].receipt.scientificAdmission === false), 'BINDINGS');
  const packages = [];
  for (const i of [0,3]) {
    el('retained-chain-select').value = String(i); el('retained-chain-package').value = '';
    el('show-chain-package').click(); await wait(() => el('retained-chain-package').value.length > 0);
    packages.push(el('retained-chain-package').value);
  }
  phase = 'INERT';
  const projects = packages.map(p => JSON.parse(p).entries.find(e => e.id === 'project').data);
  for (const [root, text] of [[t,projects[0]],[l,projects[1]]]) {
    part(root, 'project').value = text; await clickStatus(root, 'reopen', 'Imported evidence inspected.');
    check(part(root, 'save-evidence').disabled, 'IMPORTED_DISABLED');
  }
  const text = await projectText(), project = JSON.parse(text);
  check(await sha256Text(text) === saved.projectSHA256, 'EXACT_EXPORT');
  const raw = project.revisions.at(-1).document.authoredRecords.filter(r => r.kind === 'retained-chain-evidence');
  const tampered = structuredClone(raw[0]); tampered.binding.scientificAdmission = true;
  const { sha256: _old, ...body } = tampered; tampered.sha256 = await sha256Text(canonical(body));
  check(await rejected(() => inspectRetainedChainEvidence(tampered)), 'RESEALED_REJECT');
  check(await rejected(() => inspectRetainedChainEvidence({ ...raw[3], packageText: '{invalid' })), 'MALFORMED_REJECT');
  const backend = new NativeIndexedDbProjectBackend('crystal-project-test-' + nonce);
  const store = createOwnedProjectStore(backend, { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const name = 'project:stale-evidence';
  await store.create(name, 'Stale test', project.revisions[0].document);
  const session = await WorkbenchProjectSession.open(store, name, '', project.revisions[0].document);
  await session.save({ ...session.document, preferences: { changed: true } });
  let conflict;
  try { await saveRetainedChainEvidence(session, 1, 'chain-thermal', projects[0]); } catch (error) { conflict = error.code; }
  check(conflict === 'REVISION_CONFLICT' && session.document.authoredRecords.length === 0, 'STALE_REJECT');
  await backend.close();
  await new Promise((resolve, reject) => { const q = indexedDB.deleteDatabase('crystal-project-test-' + nonce);
    q.onsuccess = resolve; q.onerror = reject; q.onblocked = () => reject(Error('TEST_DB_BLOCKED')); });
  check(fetchCount === before, 'INERT_NETWORK');
  sessionStorage.removeItem('thermal-slme-retention-fixture');
  return { ok:true, revision:saved.revision, projectSHA256:saved.projectSHA256, versions:raw.map(r => r.version),
    owners:rows.map(r => r.owner), hashes:saved.hashes, importedSaveDisabled:true, staleRejected:conflict,
    malformedRejected:true, resealedRejected:true, inertFetchCount:fetchCount-before, testDatabaseRemoved:true };
}
let report;
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  const saved = JSON.parse(sessionStorage.getItem('thermal-slme-retention-fixture') ?? 'null');
  if (saved) report = await reopened(saved); else await initial();
} catch (error) { report = { ok:false, phase, code:String(error.message).slice(0,96) }; }
if (report) await realFetch('/__thermal_slme_retention_result', { method:'POST', headers: { 'Content-Type':'application/json',
  'X-Fixture-Nonce':nonce }, body:JSON.stringify(report) });
