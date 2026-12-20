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
  check(status(root).startsWith(expected), phase + '_' + button + '_' +
    status(root).slice(0, 96).replace(/[^A-Za-z0-9 _:-]/g, '?'));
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
  phase = 'A_SAVE'; await clickStatus(a, 'save-evidence', 'Evidence retained in ' + id + ' \u00b7 durable.');
  phase = 'F_RUN'; await wait(() => status(f) === 'Source studies loaded.');
  await clickStatus(f, 'run', 'Native case retained. Inspect the conditional evidence.');
  phase = 'F_SAVE'; await clickStatus(f, 'save-evidence', 'Evidence retained in ' + id + ' \u00b7 durable.');
  phase = 'EXPORT'; const text = await projectText(), project = JSON.parse(text);
  const records = project.revisions.at(-1).document.authoredRecords.filter(row => row.kind === 'retained-chain-evidence');
  check(records.length === 2 && records[0].owner === 'chain-a' && records[1].owner === 'chain-f', 'RECORDS');
  check(new TextEncoder().encode(text).length <= 8 * 1024 * 1024 &&
    records.every(row => new TextEncoder().encode(row.packageText).length <= 2 * 1024 * 1024), 'LIMITS');


  chainAView.setCapture({ schemaVersion: 2, cids: ['13'], records: [{ cid: '13',
    unavailable: { code: 'UNAVAILABLE', message: 'Authored missing fixture.' } }] });
  phase = 'A_NEGATIVE'; await clickStatus(a, 'run', 'Completed 0 of 1 requested records.');
  await clickStatus(a, 'save-evidence', 'Evidence retained in ' + id + ' \u00b7 durable.');
  const z = el('chain-zt-panel'), g = el('chain-a-graph-panel');
  phase = 'ZT_UNKNOWN'; part(z, 'fixture').value = 'phase-mismatch';
  await clickStatus(z, 'run', 'Synthetic handoff retained.');
  await clickStatus(z, 'save-evidence', 'Evidence retained in ' + id + ' \u00b7 durable.');
  phase = 'ZT_KNOWN'; part(z, 'fixture').value = 'reference';
  await clickStatus(z, 'run', 'Synthetic handoff retained.');
  await clickStatus(z, 'save-evidence', 'Evidence retained in ' + id + ' \u00b7 durable.');
  phase = 'GRAPH'; await clickStatus(g, 'run', 'Graph outcomes retained.');
  part(g, 'selection').value = 'leftHist'; part(g, 'selection').dispatchEvent(new Event('change'));
  await clickStatus(g, 'save-evidence', 'Evidence retained in ' + id + ' \u00b7 durable.');
  part(g, 'preset').value = 'range-failure'; await clickStatus(g, 'run', 'Graph outcomes retained.');
  await clickStatus(g, 'save-evidence', 'Evidence retained in ' + id + ' \u00b7 durable.');
  const c = el('chain-ceramic-panel');
  for (const fixture of ['reference','unrelaxed-volume','invalid-unit']) {
    phase = 'CERAMIC_' + fixture; part(c, 'fixture').value = fixture;
    await clickStatus(c, 'run', 'Synthetic handoff retained.');
    await clickStatus(c, 'save-evidence', 'Evidence retained in ' + id + ' \u00b7 durable.');
  }
  const t = el('chain-thermal-panel'), l = el('chain-slme-panel');
  for (const fixture of ['reference','strength-required','bounds-required']) {
    phase = 'THERMAL_' + fixture; part(t, 'fixture').value = fixture;
    await clickStatus(t, 'run', 'Synthetic screen retained.');
    await clickStatus(t, 'save-evidence', 'Evidence retained in ' + id + ' \u00b7 durable.');
  }
  for (const fixture of ['complete','missing-coverage','context-mismatch']) {
    phase = 'SLME_' + fixture; part(l, 'fixture').value = fixture;
    await clickStatus(l, 'run', 'Synthetic screening retained.');
    await clickStatus(l, 'save-evidence', 'Evidence retained in ' + id + ' \u00b7 durable.');
  }
  phase = 'EXPORT'; const finalText = await projectText(), final = JSON.parse(finalText);
  const all = final.revisions.at(-1).document.authoredRecords.filter(row => row.kind === 'retained-chain-evidence');
  check(all.length === 16 && all.slice(0, 3).map(r => r.version).join() === '1,1,2' &&
    all.slice(3).every(r => r.version === 3), 'VERSIONS');
  check(new TextEncoder().encode(finalText).length <= 8388608 &&
    all.every(r => new TextEncoder().encode(r.packageText).length <= 2097152), 'LIMITS');
  sessionStorage.setItem('thermal-slme-retention-fixture', JSON.stringify({ id, revision: final.revision,
    projectSHA256: await sha256Text(finalText), hashes: all.map(r => r.sha256) }));
  location.reload();
}
async function reopened(saved) {
  phase = 'OPEN'; const z = el('chain-zt-panel'), g = el('chain-a-graph-panel');
  check(status(z) === 'Ready for a declared synthetic fixture.' && status(g) === 'Ready.', 'NO_AUTO_RUN');
  el('project-id').value = saved.id; el('open').click();
  await wait(() => el('project-state').textContent.includes('revision ' + saved.revision + ' \u00b7 indexeddb'));
  phase = 'INSPECT'; const before = fetchCount;
  el('inspect-chain-evidence').click(); await wait(() => el('retained-chain-select').options.length === 16);
  const rows = JSON.parse(el('retained-chain-data').textContent);
  check(rows.every((r,i) => r.trust === 'integrity-checked-untrusted' && r.sha256 === saved.hashes[i]) &&
    rows.map(r => r.owner).join() === 'chain-a,chain-f,chain-a,chain-zt,chain-zt,chain-a-graph,chain-a-graph,chain-ceramic,chain-ceramic,chain-ceramic,chain-thermal,chain-thermal,chain-thermal,chain-slme,chain-slme,chain-slme' &&
    rows[2].binding.counts.unavailable === 1 && rows[3].binding.steps[0].receipt.scientificAdmission === false &&
    rows[4].binding.steps[0].status === 'succeeded' && rows[5].binding.selection.node === 'leftHist' &&
    rows[7].owner === 'chain-ceramic' && rows[7].binding.steps.every(s => s.status === 'succeeded') &&
    rows[8].binding.source.fixture === 'unrelaxed-volume' &&
    rows[9].binding.steps.some(s => s.status === 'failed' && s.outputSHA256 === null) &&
    rows[10].binding.source.fixture === 'reference' && rows[11].binding.source.fixture === 'strength-required' &&
    rows[12].binding.source.fixture === 'bounds-required' && rows[13].binding.source.preset === 'complete' &&
    rows[14].binding.source.preset === 'missing-coverage' && rows[15].binding.source.preset === 'context-mismatch' &&
    rows[6].binding.steps.some(s => s.status === 'failed') && rows[6].binding.steps.some(s => s.status === 'skipped'), 'BINDINGS');
  const packages = [];
  for (const i of [3,5,7,10,13]) {
    el('retained-chain-select').value = String(i); el('retained-chain-package').value = '';
    el('show-chain-package').click(); await wait(() => el('retained-chain-package').value.length > 0);
    packages.push(el('retained-chain-package').value);
  }
  phase = 'INERT'; const projectTexts = packages.map(p => JSON.parse(p).entries.find(e => e.id === 'project').data);
  part(z, 'project').value = projectTexts[0]; await clickStatus(z, 'reopen', 'Imported evidence inspected.');
  part(g, 'package').value = projectTexts[1]; await clickStatus(g, 'reopen', 'Graph package checked.');
  const c = el('chain-ceramic-panel');
  part(c, 'project').value = projectTexts[2]; await clickStatus(c, 'reopen', 'Imported evidence inspected.');
  check(part(c, 'save-evidence').disabled, 'CERAMIC_IMPORTED_DISABLED');
  const t = el('chain-thermal-panel'), l = el('chain-slme-panel');
  part(t, 'project').value = projectTexts[3]; await clickStatus(t, 'reopen', 'Imported evidence inspected.');
  part(l, 'project').value = projectTexts[4]; await clickStatus(l, 'reopen', 'Imported evidence inspected.');
  check(part(t, 'save-evidence').disabled && part(l, 'save-evidence').disabled, 'NEW_IMPORTED_DISABLED');
  check(part(z, 'save-evidence').disabled && part(g, 'save-evidence').disabled, 'IMPORTED_DISABLED');
  const backend = new NativeIndexedDbProjectBackend('crystal-project-test-' + nonce);
  const store = createOwnedProjectStore(backend, { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const project = JSON.parse(await projectText());
  check(await sha256Text(await projectText()) === saved.projectSHA256, 'EXACT_EXPORT');
  const raw = project.revisions.at(-1).document.authoredRecords.filter(r => r.kind === 'retained-chain-evidence');
  const tampered = structuredClone(raw[5]); tampered.binding.selection.node = 'not-a-node';
  const { sha256: _old, ...body } = tampered; tampered.sha256 = await sha256Text(canonical(body));
  check(await rejected(() => inspectRetainedChainEvidence(tampered)), 'RESEALED_REJECT');
  check(await rejected(() => inspectRetainedChainEvidence({ ...raw[3], packageText: '{invalid' })), 'MALFORMED_REJECT');
  const name = 'project:stale-evidence';
  await store.create(name, 'Stale test', project.revisions[0].document);
  const session = await WorkbenchProjectSession.open(store, name, '', project.revisions[0].document);
  await session.save({ ...session.document, preferences: { changed: true } });
  let conflict;
  try { await saveRetainedChainEvidence(session, 1, 'chain-zt', projectTexts[0]); } catch (error) { conflict = error.code; }
  check(conflict === 'REVISION_CONFLICT' && session.document.authoredRecords.length === 0, 'STALE_REJECT');
  await backend.close();
  await new Promise((resolve, reject) => { const q = indexedDB.deleteDatabase('crystal-project-test-' + nonce);
    q.onsuccess = resolve; q.onerror = reject; q.onblocked = () => reject(Error('TEST_DB_BLOCKED')); });
  check(fetchCount === before, 'INERT_NETWORK');
  sessionStorage.removeItem('thermal-slme-retention-fixture');
  return { ok: true, revision: saved.revision, projectSHA256: saved.projectSHA256, versions: raw.map(r => r.version),
    owners: rows.map(r => r.owner), hashes: saved.hashes, importedSaveDisabled: true, staleRejected: conflict,
    malformedRejected: true, resealedRejected: true, inertFetchCount: fetchCount - before, testDatabaseRemoved: true,
    substitutions: ['Authored synthetic A capture, fixed F/ZT/graph/thermal/SLME fixtures; real native IndexedDB'] };
}
let report;
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  const saved = JSON.parse(sessionStorage.getItem('thermal-slme-retention-fixture') ?? 'null');
  if (saved) report = await reopened(saved); else await initial();
} catch (error) { report = { ok: false, phase, code: String(error.message).slice(0, 96) }; }
if (report) await fetch('/__thermal_slme_retention_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
