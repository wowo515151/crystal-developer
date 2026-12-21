import { createOwnedProjectStore } from '/packages/projects/src/owned-project-contracts.js';
import { NativeIndexedDbProjectBackend } from '/packages/projects/src/native-indexeddb.js';
import { restoreOwnedProjectResearchPackageInert } from '/apps/headless/src/project-research-package.js';
import { sha256Text } from '/packages/chains/src/sha256.js';

const codes = ['TIMEOUT','STUDY','CREATE','SAVE','INSPECT','RESTORE','OPEN','IDENTITY','TAMPER','COLLISION','PACK','SCHEMA','CANCEL','ABSENT'];
const check = (condition, code) => { if (!condition) throw Object.assign(Error(), { code }); };
const part = name => document.querySelector('#project-restore-panel [data-part="' + name + '"]');
const detector = name => document.querySelector('#declared-detector-panel [data-part="' + name + '"]');
async function wait(predicate) {
  const end = performance.now() + 20000;
  while (!predicate()) { check(performance.now() < end, 'TIMEOUT'); await new Promise(resolve => setTimeout(resolve, 25)); }
}
const rejected = async (action, code) => { try { await action(); return false; } catch (error) { return error?.code === code; } };
const nonce = new URL(location.href).searchParams.get('nonce');
let backend, phase = 'STUDY', report;
try {
  await wait(() => detector('request')?.value && document.getElementById('status').textContent !== 'Working…');
  detector('run').click();
  await wait(() => detector('status').textContent.startsWith('Declared study complete.'));
  phase = 'CREATE'; document.getElementById('title').value = 'Authored inert restore source';
  document.getElementById('create').click();
  await wait(() => document.getElementById('status').textContent === 'Completed.' && document.getElementById('project-id').value);
  check(part('restore').disabled && part('open').disabled && part('cancel').disabled, 'IDENTITY');
  const originalId = document.getElementById('project-id').value;
  phase = 'SAVE'; detector('project-save').click();
  await wait(() => detector('project-status').textContent.startsWith('Retained caller-unverified observation'));
  detector('project-export').click();
  await wait(() => detector('project-status').textContent.startsWith('Project package ready to copy.'));
  const packageText = detector('project-text').value;
  backend = new NativeIndexedDbProjectBackend();
  let store = createOwnedProjectStore(backend, { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const original = await store.open(originalId), doc = original.project.revisions.at(-1).document;
  phase = 'INSPECT'; part('text').value = packageText; part('text').dispatchEvent(new Event('input')); part('inspect').click();
  await wait(() => part('status').textContent.startsWith('{'));
  const inspection = JSON.parse(part('status').textContent);
  check(inspection.originalProjectId === originalId && inspection.executed === false && inspection.replayPerformed === false
    && !part('restore').disabled && part('open').disabled, 'INSPECT');
  const inspectedStatus = part('status').textContent;
  part('text').value = '{}'; part('restore').click();
  check(part('status').textContent === inspectedStatus && part('open').disabled, 'INSPECT');
  part('text').value = packageText;
  phase = 'RESTORE'; part('restore').click();
  await wait(() => part('status').textContent.includes('Committed as a new project'));
  const restored = JSON.parse(part('status').textContent);
  check(restored.projectId !== originalId && restored.durability === 'indexeddb' && restored.importedInert && !restored.executed
    && !restored.replayPerformed && restored.scientificQualification === 'not-assessed'
    && document.getElementById('project-id').value === originalId, 'RESTORE');
  await backend.close(); backend = new NativeIndexedDbProjectBackend();
  store = createOwnedProjectStore(backend, { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const reopened = await store.open(restored.projectId);
  check(reopened.project.revision === restored.revision && JSON.stringify(reopened.project.revisions) === JSON.stringify(original.project.revisions)
    && reopened.project.revisions.at(-1).document.authoredRecords.length === 1, 'IDENTITY');
  phase = 'OPEN'; part('open').click();
  await wait(() => document.getElementById('status').textContent === 'Completed.' &&
    document.getElementById('project-state').textContent.startsWith(restored.projectId));
  check(part('restore').disabled && !part('open').disabled && part('cancel').disabled, 'IDENTITY');
  phase = 'TAMPER'; const tampered = JSON.parse(packageText); tampered.integrity.sha256 = '0'.repeat(64);
  part('text').value = JSON.stringify(tampered); part('text').dispatchEvent(new Event('input')); part('inspect').click();
  await wait(() => part('status').textContent.includes('could not be validated'));
  check(part('restore').disabled && part('open').disabled, 'TAMPER');
  const options = { newProjectId: originalId, packs: doc.packs, input: doc.input, signal: new AbortController().signal };
  phase = 'GUARDS';
  check(await rejected(() => restoreOwnedProjectResearchPackageInert(store, packageText, options, sha256Text), 'REVISION_CONFLICT'), 'COLLISION');
  const target = 'project:authored-restore-guard';
  check(await rejected(() => restoreOwnedProjectResearchPackageInert(store, packageText, { ...options, newProjectId: target,
    packs: [{ ...doc.packs[0], manifestSHA256: '0'.repeat(64) }] }, sha256Text), 'DEPENDENCY_UNAVAILABLE'), 'PACK');
  check(await rejected(() => restoreOwnedProjectResearchPackageInert(store, packageText, { ...options, newProjectId: target,
    input: { ...doc.input, schemaHash: '0'.repeat(64) } }, sha256Text), 'DEPENDENCY_UNAVAILABLE'), 'SCHEMA');
  const aborted = new AbortController(); aborted.abort();
  check(await rejected(() => restoreOwnedProjectResearchPackageInert(store, packageText, { ...options, newProjectId: target,
    signal: aborted.signal }, sha256Text), 'CANCELLED'), 'CANCEL');
  check(await rejected(() => store.open(target), 'NOT_FOUND') && (await store.open(originalId)).project.revision === original.project.revision, 'ABSENT');
  report = { ok: true, explicitInspectRestoreOpen: true, durableReopen: true, inert: true, unchangedOriginal: true,
    tamper: true, collision: true, pack: true, schema: true, cancel: true, noMutation: true };
} catch (error) { report = { ok: false, phase, code: codes.includes(error?.code) ? error.code : 'UNCLASSIFIED' }; }
finally { if (backend) await backend.close(); }
await fetch('/__project_inert_restore_result', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
