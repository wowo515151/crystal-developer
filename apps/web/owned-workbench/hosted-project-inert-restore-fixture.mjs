import { createOwnedProjectStore } from '/packages/projects/src/owned-project-contracts.js';
import { NativeIndexedDbProjectBackend } from '/packages/projects/src/native-indexeddb.js';
import { restoreOwnedProjectResearchPackageInert } from '/apps/headless/src/project-research-package.js';
import { ResearchImportStaging } from '/apps/headless/src/research-import-staging.js';
import { sealResearchPackage } from '/packages/projects/src/research-package.js';
import { sha256Text } from '/packages/chains/src/sha256.js';

const codes = ['TIMEOUT','STUDY','CREATE','SAVE','INSPECT','RESTORE','OPEN','IDENTITY','TAMPER','COLLISION','PACK','SCHEMA','CANCEL','ABSENT','LIMIT','STAGING','RIGHTS'];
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
  phase = 'CREATE'; document.getElementById('title').value = 'Authored é inert restore source';
  document.getElementById('create').click();
  await wait(() => document.getElementById('status').textContent === 'Completed.' && document.getElementById('project-id').value);
  check(part('restore').disabled && part('open').disabled && part('cancel').disabled, 'IDENTITY');
  const originalId = document.getElementById('project-id').value;
  phase = 'SAVE'; detector('project-save').click();
  await wait(() => detector('project-status').textContent.startsWith('Retained caller-unverified observation'));
  detector('project-export').click();
  await wait(() => detector('project-status').textContent.startsWith('Project package ready to copy.'));
  const packageText = detector('project-text').value, stagedText = packageText + ' '.repeat(70000);
  check(new TextEncoder().encode(stagedText).byteLength > stagedText.length && stagedText.length < 2097152, 'INSPECT');
  backend = new NativeIndexedDbProjectBackend();
  let store = createOwnedProjectStore(backend, { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const original = await store.open(originalId), doc = original.project.revisions.at(-1).document;
  phase = 'INSPECT'; part('text').value = stagedText; part('text').dispatchEvent(new Event('input')); part('inspect').click();
  await wait(() => part('status').textContent.startsWith('{'));
  const inspection = JSON.parse(part('status').textContent);
  check(inspection.originalProjectId === originalId && inspection.executed === false && inspection.replayPerformed === false
    && !part('restore').disabled && part('open').disabled, 'INSPECT');
  check(doc.packs.length > 0 && Array.isArray(inspection.declaredNativeIdentities)
    && doc.packs.every(pack => inspection.declaredNativeIdentities.some(row => row.kind === 'data' && row.id === pack.id
      && row.version === pack.version && row.declared.some(pin => pin.basis === 'pack-manifest' && pin.sha256 === pack.manifestSHA256)))
    && inspection.identityScope.includes('Untrusted'), 'IDENTITY');
  const inspectedStatus = part('status').textContent;
  part('text').value = '{}'; part('restore').click();
  check(part('status').textContent === inspectedStatus && part('open').disabled, 'INSPECT');
  part('text').value = stagedText;
  phase = 'RESTORE';
  const cas = NativeIndexedDbProjectBackend.prototype.compareAndSwap; let cancelledWrites = 0;
  NativeIndexedDbProjectBackend.prototype.compareAndSwap = function (...args) { cancelledWrites++; return cas.apply(this, args); };
  try {
    part('restore').click(); check(part('restore').disabled && !part('cancel').disabled, 'RESTORE');
    part('cancel').click(); await wait(() => part('status').textContent.includes('Restore cancelled before commit'));
    check(cancelledWrites === 0, 'CANCEL');
  } finally { NativeIndexedDbProjectBackend.prototype.compareAndSwap = cas; }
  // Cancel after the real write request has succeeded, while its transaction
  // is still active. A cancellation banner alone cannot prove rollback.
  const put = IDBObjectStore.prototype.put;
  let pendingId, abortObserved = false, writes = 0;
  IDBObjectStore.prototype.put = function (row, ...args) {
    const request = put.call(this, row, ...args);
    if (this.name === 'projects' && this.transaction.mode === 'readwrite' &&
        typeof row?.id === 'string' && row.id !== originalId && row.revision === original.project.revision) {
      writes++;
      pendingId = row.id;
      this.transaction.addEventListener('abort', () => { abortObserved = true; }, { once: true });
      request.addEventListener('success', () => part('cancel').click(), { once: true });
    }
    return request;
  };
  try {
    part('restore').click();
    await wait(() => part('status').textContent.includes('Restore cancelled before commit') ||
      part('status').textContent.includes('Committed as a new project') ||
      part('status').textContent.includes('Restore not confirmed'));
  } finally { IDBObjectStore.prototype.put = put; }
  check(writes === 1 && abortObserved && part('open').disabled && !part('restore').disabled
    && part('status').textContent.includes('Restore cancelled before commit'), 'CANCEL');
  // Use a fresh connection to exclude both optimistic state and a memory fallback.
  await backend.close();
  backend = new NativeIndexedDbProjectBackend();
  store = createOwnedProjectStore(backend, { hash: sha256Text, timestamp: () => new Date().toISOString() });
  check(await rejected(() => store.open(pendingId), 'NOT_FOUND') &&
    (await store.open(originalId)).project.revision === original.project.revision &&
    document.getElementById('project-id').value === originalId, 'ABSENT');

  // Simulate a dropped acknowledgement after durable success, then withdraw
  // the view before the rejected storage promise reaches the staging service.
  let unconfirmedId;
  NativeIndexedDbProjectBackend.prototype.compareAndSwap = async function (...args) {
    const committed = await cas.apply(this, args);
    if (committed && args[1] === null && args[0] !== originalId) {
      unconfirmedId = args[0];
      part('cancel').click();
      throw Error('Fixture lost the storage acknowledgement.');
    }
    return committed;
  };
  try {
    part('restore').click();
    await wait(() => part('status').textContent.includes('Restore not confirmed') ||
      part('status').textContent.includes('Restore cancelled before commit') ||
      part('status').textContent.includes('Committed as a new project'));
  } finally { NativeIndexedDbProjectBackend.prototype.compareAndSwap = cas; }
  check(unconfirmedId && unconfirmedId !== pendingId && part('open').disabled &&
    part('status').textContent.includes('Restore not confirmed') &&
    part('status').textContent.endsWith('Target: ' + unconfirmedId), 'CANCEL');
  await backend.close();
  backend = new NativeIndexedDbProjectBackend();
  store = createOwnedProjectStore(backend, { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const unconfirmed = await store.open(unconfirmedId);
  check(unconfirmed.durability === 'indexeddb' &&
    JSON.stringify(unconfirmed.project.revisions) === JSON.stringify(original.project.revisions) &&
    document.getElementById('project-id').value === originalId && part('open').disabled, 'IDENTITY');

  const writeChunk = ResearchImportStaging.prototype.writeImportChunk, offsets = [];
  ResearchImportStaging.prototype.writeImportChunk = function (request) { offsets.push(request.offsetUTF16); return writeChunk.call(this, request); };
  try {
    part('restore').click(); await wait(() => part('status').textContent.includes('Committed as a new project'));
  } finally { ResearchImportStaging.prototype.writeImportChunk = writeChunk; }
  check(offsets.length >= 2 && offsets[0] === 0 && offsets[1] > 0, 'RESTORE');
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
  const stage = new ResearchImportStaging(sha256Text, async () => { throw Error('Unexpected restore'); }, () => 'authored-stage', () => 1);
  try {
    check(await rejected(() => stage.stageImport({ format: 'crystal-research-package', version: 1,
      bytes: 2097153, sha256: '0'.repeat(64) }), 'RESOURCE_LIMIT'), 'LIMIT');
    const handle = stage.stageImport({ format: 'crystal-research-package', version: 1, bytes: 2, sha256: '0'.repeat(64) }).handle;
    check(await rejected(() => stage.writeImportChunk({ handle, offsetUTF16: 1, text: '{}' }), 'REVISION_CONFLICT'), 'STAGING');
    stage.writeImportChunk({ handle, offsetUTF16: 0, text: '{}' });
    check(await rejected(() => stage.importResearchPackage({ handle }), 'VALIDATION_FAILED'), 'STAGING');
  } finally { stage.close(); }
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
  // An included license body does not establish rights. Preserve the body and
  // report the named unresolved rights dependency after the real inert restore.
  phase = 'RIGHTS';
  const manifest = JSON.parse(packageText);
  const entries = manifest.entries.map(({ sha256, bytes, ...entry }) => entry);
  const dependencies = manifest.dependencies.map(dependency => {
    if (dependency.availability === 'reference-only') return dependency;
    const { sha256, bytes, ...draft } = dependency; return draft;
  });
  entries.push({ id: 'entry:fixture-license', kind: 'dependency', dependencyKind: 'license',
    path: 'dependencies/fixture-license.json', required: false, availability: 'included', data: { fixture: 'synthetic notice' } });
  dependencies.push({ kind: 'license', id: 'license:fixture-unresolved', version: '1', availability: 'included',
    entryId: 'entry:fixture-license', rightsStatus: 'unresolved' });
  for (const kind of ['data', 'model', 'license']) dependencies.push({ kind, id: kind + ':fixture-restricted', version: '1',
    availability: 'unavailable', unavailableReason: 'not-redistributable', ...(kind === 'license' ? { rightsStatus: 'unresolved' } : {}) });
  const rightsPackage = await sealResearchPackage({ packageId: 'research:fixture-rights', createdAt: manifest.createdAt,
    producer: manifest.producer, completeness: { requestedState: 'incomplete', dependencyInventory: 'unknown', reasons: [] },
    replayCompatibility: { state: 'requires-dependencies' }, entries, dependencies }, sha256Text);
  check(rightsPackage.manifest.formatCapability === 'unavailable-reason:not-redistributable@1', 'RIGHTS');
  const unsupported = JSON.parse(rightsPackage.text); unsupported.formatCapability = 'unavailable-reason:future@1';
  part('text').value = JSON.stringify(unsupported); part('text').dispatchEvent(new Event('input')); part('inspect').click();
  await wait(() => part('status').textContent.includes('could not be validated'));
  check(part('restore').disabled && (await store.open(originalId)).project.revision === original.project.revision, 'RIGHTS');
  part('text').value = rightsPackage.text; part('text').dispatchEvent(new Event('input')); part('inspect').click();
  await wait(() => part('status').textContent.startsWith('{'));
  const inspectedRights = JSON.parse(part('status').textContent), declared = inspectedRights.dependencies;
  check(inspectedRights.formatCapability === rightsPackage.manifest.formatCapability, 'RIGHTS');
  check(declared.some(d => d.id === 'license:fixture-unresolved' && d.rightsStatus === 'unresolved')
    && ['data', 'model', 'license'].every(kind => declared.some(d => d.kind === kind && d.id === kind + ':fixture-restricted'
      && d.unavailableReason === 'not-redistributable')), 'RIGHTS');
  part('restore').click(); await wait(() => part('status').textContent.includes('Committed as a new project'));
  const rightsResult = JSON.parse(part('status').textContent);
  const named = rightsResult.missingDependencies.find(d => d.id === 'license:fixture-unresolved');
  check(named?.availability === 'included' && named.rightsStatus === 'unresolved' && named.entryId === 'entry:fixture-license'
    && ['data', 'model', 'license'].every(kind => rightsResult.missingDependencies.some(d => d.kind === kind
      && d.id === kind + ':fixture-restricted' && d.availability === 'unavailable' && d.unavailableReason === 'not-redistributable'
      && d.sha256 === null && d.bytes === null))
    && rightsResult.replayBlockers.includes('RIGHTS_EVIDENCE_MISSING') && !rightsResult.executed
    && !rightsResult.replayPerformed && (await store.open(rightsResult.projectId)).project.revision === rightsResult.revision, 'RIGHTS');
  report = { ok: true, explicitInspectRestoreOpen: true, durableReopen: true, inert: true, unchangedOriginal: true,
    stagedMultiChunk: true, utf8: true, cancelNoCommit: true, pendingWriteRolledBack: true, lostAcknowledgementIdentified: true, stagingLimits: true,
    tamper: true, collision: true, pack: true, schema: true, cancel: true, noMutation: true, namedRights: true };
} catch (error) { report = { ok: false, phase, code: codes.includes(error?.code) ? error.code : 'UNCLASSIFIED' }; }
finally { if (backend) await backend.close(); }
await fetch('/__project_inert_restore_result', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
