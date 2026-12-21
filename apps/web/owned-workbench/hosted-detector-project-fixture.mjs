import { inspectDetectorObservations, saveDetectorObservation, inspectDetectorObservationPackage } from '/apps/web/owned-workbench/declared-detector-project.js';
import { createOwnedProjectStore } from '/packages/projects/src/owned-project-contracts.js';
import { NativeIndexedDbProjectBackend } from '/packages/projects/src/native-indexeddb.js';
import { WorkbenchProjectSession } from '/apps/headless/src/project-session.js';
import { sha256Text } from '/packages/chains/src/sha256.js';

const check = (condition, code) => { if (!condition) throw Object.assign(Error(), { fixtureCode: code }); };
const rejects = async action => { try { await action(); return false; } catch { return true; } };
const rejectsCode = async (action, code) => { try { await action(); return false; } catch (error) { return error?.code === code; } };
const part = name => document.querySelector('#declared-detector-panel [data-part="' + name + '"]');
const status = () => part('project-status').textContent;
async function wait(predicate) {
  const end = performance.now() + 20000;
  while (!predicate()) { check(performance.now() < end, 'TIMEOUT'); await new Promise(resolve => setTimeout(resolve, 25)); }
}
async function click(name, prefix) {
  part(name).click(); await wait(() => status().startsWith(prefix) || status().includes('could not') || status().includes('not retained'));
  check(status().startsWith(prefix), 'ACTION');
}
async function create(title) {
  document.getElementById('title').value = title;
  document.getElementById('create').click();
  await wait(() => document.getElementById('status').textContent === 'Completed.' && document.getElementById('project-id').value);
  return document.getElementById('project-id').value;
}
const nonce = new URL(location.href).searchParams.get('nonce');
let backend, phase = 'MOUNT', report;
try {
  await wait(() => part('request')?.value && document.getElementById('status').textContent !== 'Working…');
  part('run').click();
  await wait(() => part('status').textContent.startsWith('Declared study complete.'));
  part('export').click();
  const study = part('portable').value, first = JSON.parse(study);
  check(first.result.scientificAdmission === false && first.result.current.status === 'unknown', 'STUDY');
  phase = 'CREATE';
  const id = await create('Synthetic detector custody');
  phase = 'SAVE';
  await click('project-save', 'Retained caller-unverified observation');
  backend = new NativeIndexedDbProjectBackend();
  const store = createOwnedProjectStore(backend, { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const initial = await store.open(id), revision = initial.project.revision;
  const stale = await WorkbenchProjectSession.open(store, id, initial.project.title, initial.project.revisions.at(-1).document);
  const checked = await inspectDetectorObservations(stale.document.authoredRecords);
  check(checked.authority === 'none' && !checked.executed && checked.entries.length === 1 &&
    checked.entries[0].status === 'integrity-checked-caller-unverified' &&
    checked.entries[0].record.study.resultSHA256 === first.resultSHA256, 'READBACK');
  check(await rejects(() => saveDetectorObservation(stale, study, id, revision, () => false)), 'SELECTION');
  phase = 'SECOND';
  part('project-save').click();
  check(part('project-save').disabled && status().startsWith('Retaining caller-unverified'), 'SAVE_PENDING');
  await wait(() => status().startsWith('Retained caller-unverified observation'));
  const settled = await store.open(id);
  check(settled.project.revision === revision + 1 && settled.project.revisions.at(-1).document.authoredRecords.length === 2, 'SAVE_SETTLED');
  check(await rejectsCode(() => stale.appendAuthoredRecords(revision, []), 'REVISION_CONFLICT'), 'STALE_CAS');
  phase = 'REOPEN';
  await create('Separate detector project');
  document.getElementById('project-id').value = id;
  document.getElementById('open').click();
  await wait(() => document.getElementById('status').textContent === 'Completed.' && document.getElementById('project-state').textContent.startsWith(id));
  await click('project-list', '2 caller-unverified observations');
  part('project-select').selectedIndex = 1;
  part('project-open').click();
  await wait(() => part('status').textContent.startsWith('Imported study inspected.'));
  check(part('project-save').disabled && part('identity').textContent.startsWith('Imported, integrity checked only'), 'INERT');
  part('export').click(); check(part('portable').value === study, 'STUDY_IDENTITY');
  phase = 'PACKAGE';
  await click('project-export', 'Project package ready to copy.');
  const text = part('project-text').value, pack = await inspectDetectorObservationPackage(text);
  check(pack.projectId === id && pack.revision === revision + 1 && pack.authority === 'none' && !pack.executed &&
    pack.observations.entries.length === 2, 'PACKAGE');
  part('project-inspect').click(); await wait(() => status().startsWith('Package '));
  check(status().includes(pack.packageSHA256), 'PACKAGE_IDENTITY');
  phase = 'TAMPER';
  const tampered = structuredClone(checked.entries[0].record); tampered.study.result.scientificAdmission = true;
  check((await inspectDetectorObservations([tampered])).entries[0].status === 'invalid', 'TAMPER');
  phase = 'READBACK_FAILURE';
  await backend.close();
  let committed = false, faulted = false;
  class FaultAfterCommitBackend extends NativeIndexedDbProjectBackend {
    async compareAndSwap(...args) {
      const result = await super.compareAndSwap(...args);
      if (result) committed = true;
      return result;
    }
  }
  backend = new FaultAfterCommitBackend();
  const faultStore = createOwnedProjectStore(backend, { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const beforeFault = await faultStore.open(id);
  const faultSession = await WorkbenchProjectSession.open(faultStore, id, beforeFault.project.title,
    beforeFault.project.revisions.at(-1).document);
  const subtle = crypto.subtle, ownDigest = Object.getOwnPropertyDescriptor(subtle, 'digest');
  const realDigest = subtle.digest.bind(subtle);
  let outcome;
  Object.defineProperty(subtle, 'digest', { configurable: true, value: async (...args) => {
    if (committed) { faulted = true; throw Error('Authored post-commit digest fault'); }
    return realDigest(...args);
  } });
  try {
    outcome = await saveDetectorObservation(faultSession, study, id, beforeFault.project.revision, () => true);
  } finally {
    if (ownDigest) Object.defineProperty(subtle, 'digest', ownDigest);
    else delete subtle.digest;
  }
  check(committed && faulted && outcome.projectId === id && outcome.revision === beforeFault.project.revision + 1 &&
    outcome.accepted === 'durable' && outcome.readback === 'unavailable' && outcome.publicationAllowed, 'COMMITTED_UNAVAILABLE');
  const reconciled = await faultStore.open(id);
  const reconciledEvidence = await inspectDetectorObservations(reconciled.project.revisions.at(-1).document.authoredRecords);
  check(reconciled.project.revision === outcome.revision && reconciledEvidence.entries.some(entry =>
    entry.status === 'integrity-checked-caller-unverified' && entry.record.sha256 === outcome.sha256), 'RECONCILED');
  report = { ok: true, durableReopen: true, callerUnverified: true, staleCAS: true, selectionGuard: true,
    inertPackage: true, tamperRejected: true, committedReadbackUnavailable: true, reconciled: true,
    studySHA256: first.resultSHA256, packageSHA256: pack.packageSHA256 };
} catch (error) {
  const codes = ['TIMEOUT','ACTION','STUDY','READBACK','SELECTION','STALE_CAS','INERT','STUDY_IDENTITY','PACKAGE','PACKAGE_IDENTITY',
    'TAMPER','COMMITTED_UNAVAILABLE','RECONCILED'];
  report = { ok: false, phase, code: codes.includes(error?.fixtureCode) ? error.fixtureCode : 'UNCLASSIFIED' };
} finally { if (backend) await backend.close(); }
await fetch('/__detector_project_result', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce },
  body: JSON.stringify(report) });
