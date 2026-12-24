import { mountOrbitalSource } from '/apps/web/orbital-source/view.mjs';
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
async function lifecycle() {
  phase = 'LIFECYCLE';
  const panel = document.createElement('section'); panel.hidden = true; document.body.append(panel);
  let pending;
  const deferred = () => new Promise((resolve, reject) => { pending = { resolve, reject }; });
  const view = mountOrbitalSource(panel, { save: () => {}, inspectSaved: deferred, exportPackage: deferred, inspectPackage: deferred });
  const part = name => panel.querySelector('[data-part="' + name + '"]');
  const edit = (name, event) => part(name).dispatchEvent(new Event(event, { bubbles: true }));
  const saved = part('saved').onclick();
  edit('indices', 'input'); pending.resolve({ stale: true }); await saved;
  check(part('raw').textContent === '' && part('status').textContent.startsWith('Selection changed'), 'STALE_SAVED');
  part('package').value = 'current';
  const reopened = part('reopen').onclick();
  edit('package', 'input'); pending.resolve({ stale: true }); await reopened;
  check(part('raw').textContent === '' && part('status').textContent.startsWith('Package changed'), 'STALE_REOPEN');
  const exported = part('export').onclick();
  check(!part('cancel').disabled, 'CANCEL_ENABLED');
  part('cancel').click(); check(part('cancel').disabled, 'CANCEL_DISABLED');
  pending.resolve('obsolete'); await exported;
  check(part('package').value === 'current' && part('status').textContent === 'Inspection cancelled.', 'STALE_EXPORT');
  const valid = part('export').onclick(); pending.resolve('valid'); await valid;
  check(part('package').value === 'valid' && part('status').textContent.startsWith('Project package exported')
    && part('cancel').disabled, 'ACTIVE_EXPORT');
  const older = part('export').onclick(), first = pending;
  const newer = part('export').onclick(), second = pending;
  second.resolve('newest'); await newer;
  check(!part('cancel').disabled && part('package').value === 'newest', 'OVERLAP_PENDING');
  first.resolve('older'); await older;
  check(part('cancel').disabled && part('package').value === 'newest', 'OVERLAP_SETTLED');
  const active = part('reopen').onclick(); pending.resolve({ authority: 'none' }); await active;
  check(JSON.parse(part('raw').textContent).authority === 'none', 'ACTIVE_REOPEN');
  const late = part('saved').onclick(); check(!part('cancel').disabled, 'SAVED_CANCEL_ENABLED');
  view.dispose(); const status = part('status').textContent;
  pending.resolve({ stale: true }); await late;
  check(part('raw').textContent === '' && part('status').textContent === status && part('saved').onclick === null, 'DISPOSED');
  panel.remove();
}
async function validation() {
  phase = 'VALIDATION';
  const before = orbitalFetches;
  const linked = name => {
    const input = part(name), feedback = part(name + '-error');
    return input.getAttribute('aria-describedby') === feedback.id && document.getElementById(feedback.id) === feedback;
  };
  const edit = name => part(name).dispatchEvent(new Event('input', { bubbles: true }));
  check(linked('indices') && linked('package') && part('indices-error').id !== part('package-error').id, 'ERROR_LINKS');
  const other = document.createElement('section'); document.body.append(other);
  const otherView = mountOrbitalSource(other, { save: () => {}, inspectSaved: () => {}, exportPackage: () => {} });
  check(other.querySelector('[data-part="indices-error"]').id !== part('indices-error').id
    && other.querySelector('[data-part="package-error"]').id !== part('package-error').id, 'ERROR_UNIQUE');
  otherView.dispose(); other.remove();
  part('indices').value = '0,1'; part('inspect').click();
  check(status().startsWith('Load and select an installed dataset and field')
    && part('indices').getAttribute('aria-invalid') === 'false' && part('indices-error').textContent === ''
    && document.activeElement === part('list') && part('cancel').disabled, 'SELECTION_REQUIRED');
  part('package').value = '{'; part('reopen').click();
  await wait(() => part('package').getAttribute('aria-invalid') === 'true' || status() === 'Package inspection is unavailable.');
  check(part('package').getAttribute('aria-invalid') === 'true' && part('package-error').textContent.length > 0
    && document.activeElement === part('package'), 'PACKAGE_FOCUS');
  part('package').value = ''; edit('package');
  check(part('package').getAttribute('aria-invalid') === 'false' && part('package-error').textContent === '', 'PACKAGE_CLEAR');
  check(orbitalFetches === before, 'VALIDATION_NO_FETCH');
}
async function initial() {
  await lifecycle();
  await validation();
  phase = 'CREATE'; el('title').value = 'Orbital evidence qualification'; el('create').click();
  await wait(() => el('project-state').textContent.includes('indexeddb'));
  const id = el('project-id').value;
  phase = 'LIST'; await click('list', 'Manifest fields listed');
  keyboardSelect(part('dataset'), 'water-b3lyp-631gstar');
  keyboardSelect(part('field'), 'mo4');
  part('indices').value = '1,1'; part('inspect').click();
  check(part('indices').getAttribute('aria-invalid') === 'true' && part('indices-error').textContent.length > 0
    && document.activeElement === part('indices'), 'INDEX_FOCUS');
  const waterIndices = Array.from({ length: 32 }, (_, index) => index).join(',');
  part('indices').value = waterIndices; part('indices').dispatchEvent(new Event('input', { bubbles: true }));
  check(part('indices').getAttribute('aria-invalid') === 'false' && part('indices-error').textContent === '', 'INDEX_CLEAR');
  part('inspect').click(); part('cancel').click();
  check(status() === 'Inspection cancelled.' && part('save').disabled, 'CANCELLED');
  phase = 'INSPECT'; await click('inspect', 'orbital ·');
  const observation = JSON.parse(part('raw').textContent);
  check(observation.host === 'owned-workbench-archived-orbital@1' && observation.samples.length === 32 &&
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
    && record.observation.field.id === 'density' && record.observation.samples.length === 32, 'SAVED_IDENTITY');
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
    staleRevisionRejected: true, lifecycle: true, validation: true, inertSourceFetches: 0, browserIdentity: 'browser-build', packageInspected: true };
}
let report;
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  const saved = JSON.parse(sessionStorage.getItem('orbital-fixture') ?? 'null');
  if (saved) report = await reopened(saved); else await initial();
} catch (e) { report = { ok: false, phase, code: String(e.message).slice(0, 96) }; }
if (report) await fetch('/__orbital_evidence_result', { method: 'POST', headers: {
  'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
