import { prepareWorkbenchOrbitalEvidence } from '/apps/headless/src/workbench-orbital-source.js';
import { saveNativeOrbitalEvidence } from '/apps/headless/src/workbench-orbital-evidence.js';
import { WorkbenchProjectSession } from '/apps/headless/src/project-session.js';
import { createOwnedProjectStore } from '/packages/projects/src/owned-project-contracts.js';
import { NativeIndexedDbProjectBackend } from '/packages/projects/src/native-indexeddb.js';
import { sha256Text } from '/packages/chains/src/sha256.js';

const el = id => document.getElementById(id);
const root = el('orbital-source-panel');
const part = name => root.querySelector('[data-part="' + name + '"]');
const nonce = new URL(location.href).searchParams.get('nonce');
let phase = 'IMPORT', orbitalFetches = 0;
const fetchOriginal = globalThis.fetch.bind(globalThis);
globalThis.fetch = (url, ...args) => {
  if (String(url).includes('/orbital-source-assets/')) orbitalFetches++;
  return fetchOriginal(url, ...args);
};
const check = (ok, code) => { if (!ok) throw Error(code); };
async function wait(predicate) {
  const end = performance.now() + 20000;
  while (!predicate()) {
    if (performance.now() > end) throw Error('DOM_TIMEOUT_' + phase);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}
const status = () => part('status').textContent;
async function click(name, prefix) {
  part(name).click(); await wait(() => status().startsWith(prefix) || status().startsWith('Project package unavailable'));
  check(status().startsWith(prefix), status().startsWith('Project package unavailable') ? status().split(' · ')[1] : 'STATUS');
}
async function rejected(fn, code) { try { await fn(); return false; } catch (e) { return e.code === code; } }
function keyboardSelect(select, value) {
  select.focus(); check(document.activeElement === select, 'KEYBOARD_FOCUS');
  select.value = value;
  select.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  select.dispatchEvent(new Event('change', { bubbles: true }));
}
async function initial() {
  phase = 'CREATE'; el('title').value = 'Orbital evidence qualification'; el('create').click();
  await wait(() => el('project-state').textContent.includes('indexeddb'));
  const id = el('project-id').value;
  phase = 'LIST'; await click('list', 'Manifest fields listed');
  keyboardSelect(part('dataset'), 'water-b3lyp-631gstar');
  keyboardSelect(part('field'), 'mo4');
  part('inspect').click(); part('cancel').click();
  check(status() === 'Inspection cancelled.' && part('save').disabled, 'CANCELLED');
  phase = 'INSPECT'; await click('inspect', 'orbital ·');
  const observation = JSON.parse(part('raw').textContent);
  check(observation.host === 'owned-workbench-archived-orbital@1' && observation.samples.length === 2 &&
    observation.limits.physicalAccuracy === 'not-qualified', 'OBSERVATION');
  keyboardSelect(part('field'), 'density'); check(part('save').disabled, 'STALE_DISABLED');
  await click('inspect', 'electron-density ·');
  phase = 'SAVE'; await click('save', 'Observation retained in ' + id + ' · durable');
  phase = 'EXPORT'; await click('export', 'Project package exported');
  const packageText = part('package').value;
  await click('reopen', 'Package inspected without execution');
  check(JSON.parse(part('raw').textContent).authority === 'none', 'INERT_PACKAGE');
  sessionStorage.setItem('orbital-fixture', JSON.stringify({ id, packageSHA256: await sha256Text(packageText) }));
  location.reload();
}
async function reopened(saved) {
  phase = 'OPEN'; check(part('save').disabled, 'NO_AUTO_ISSUANCE');
  el('project-id').value = saved.id; el('open').click();
  await wait(() => el('project-state').textContent.includes('revision 2 · indexeddb'));
  const before = orbitalFetches;
  phase = 'SAVED'; await click('saved', 'Saved observations inspected as untrusted');
  const evidence = JSON.parse(part('raw').textContent), record = evidence.entries[0].record;
  check(evidence.authority === 'none' && !evidence.executed && record.plan.dependencies.runtime.id === 'browser'
    && record.observation.field.id === 'density', 'SAVED_IDENTITY');
  check(orbitalFetches === before, 'INERT_NO_SOURCE_FETCH');
  const backend = new NativeIndexedDbProjectBackend();
  const store = createOwnedProjectStore(backend, { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const session = await WorkbenchProjectSession.open(store, saved.id, '', {});
  const forged = JSON.parse(JSON.stringify(record.observation));
  check(await rejected(() => saveNativeOrbitalEvidence(session, forged, saved.id, 2, null, () => true), 'VALIDATION_FAILED'), 'FORGED');
  const live = await prepareWorkbenchOrbitalEvidence({ datasetId: 'water-b3lyp-631gstar', fieldId: 'mo4', indices: [0] });
  check(await rejected(() => saveNativeOrbitalEvidence(session, live, saved.id, 1, null, () => true), 'VALIDATION_FAILED'), 'STALE');
  await backend.close();
  sessionStorage.removeItem('orbital-fixture');
  return { ok: true, durable: true, keyboardFocus: true, staleSelectionDisabled: true, forgedRejected: true,
    staleRevisionRejected: true, inertSourceFetches: 0, browserIdentity: 'browser-build', packageInspected: true };
}
let report;
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  const saved = JSON.parse(sessionStorage.getItem('orbital-fixture') ?? 'null');
  if (saved) report = await reopened(saved); else await initial();
} catch (e) { report = { ok: false, phase, code: String(e.message).slice(0, 96) }; }
if (report) await fetch('/__orbital_evidence_result', { method: 'POST', headers: {
  'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
