import { config } from '/probe-config.mjs';
import { createOptimadeClient, optimadeProviders } from '../../dataviewer/clients/optimade.mjs';
import { cloneFrozenExternalStructureRecord, inspectExternalStructureRecord, resolveExternalStructureReferences, verifyExternalStructureReference } from '../../packages/data/src/external-periodic-structure.ts';
import { saveNomadStructureReference } from '../../apps/headless/src/nomad-structure-reference-save.ts';
import { WorkbenchProjectSession } from '../../apps/headless/src/project-session.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../packages/projects/src/owned-project-contracts.ts';
import { NativeIndexedDbProjectBackend } from '../../packages/projects/src/native-indexeddb.ts';

const entryId = '-0PErIpuBxg6lWmUYMB9KfppzNF5', uploadId = 'JhbxQD1lRlKWk6RvU779Lg';
const projectId = 'project:nomad-browser-fixture', witnessKey = config.database + ':witness';
const hashText = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
  .map(byte => byte.toString(16).padStart(2, '0')).join('');
const services = { hash: hashText, timestamp: () => new Date().toISOString() };
function check(condition, message) { if (!condition) throw new Error(message); }
async function rejects(work, message) {
  let rejected = false;
  try { await work(); } catch { rejected = true; }
  check(rejected, message);
}
async function documentFixture() {
  const source = '// inert selected NOMAD reference browser fixture';
  const inputs = { productSpec: { form: 'fixture' }, conditions: { temperature: null }, economics: {}, constraints: {} };
  return { source: { documentId: 'document:nomad-browser', revision: 1, source, hash: await hashText(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await hashText(JSON.stringify(inputs)) },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
}
function connect() {
  const backend = new NativeIndexedDbProjectBackend(config.database);
  return { backend, store: createOwnedProjectStore(backend, services) };
}
function port(session, captures, captureId, revision) {
  return { captureId, projectId, expectedRevision: revision, getCapture: id => captures.get(id),
    consumeCapture: id => { captures.delete(id); }, getState: () => session.state,
    getAuthoredRecords: () => session.document.authoredRecords,
    appendAuthoredRecords: (expected, records) => session.appendAuthoredRecords(expected, records),
    refreshReadback: async () => (await resolveExternalStructureReferences(session.document.authoredRecords, projectId, hashText)).references,
    hashText };
}
async function load() {
  check(!sessionStorage.getItem(witnessKey), 'This test has already attempted the public retrieval; no retry is permitted.');
  sessionStorage.setItem(witnessKey, JSON.stringify({ phase: 'attempted' }));
  const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
  // One public entry query and one identity-bound read-only Graph query, no credentials.
  const loaded = await client.loadSelectedNomadEntry(entryId, 'ZnO', { expectedUploadId: uploadId });
  const inspected = inspectExternalStructureRecord(loaded);
  check(inspected.id === entryId && inspected.metadata.nativeUploadId === uploadId, 'Selected entry/upload identity mismatch');
  if (!inspected.licenseEligible) return { phase: 'transient-only', entryId, uploadId, rights: inspected.rightsMessage, saved: false };

  const wrongIdentity = structuredClone(loaded);
  wrongIdentity.metadata.nativeEntryId = 'different-entry-00000000001';
  check(!inspectExternalStructureRecord(wrongIdentity).licenseEligible, 'Mismatched native identity allowed retention');
  const noRights = structuredClone(loaded);
  noRights.license = 'Review entry metadata';
  check(!inspectExternalStructureRecord(noRights).licenseEligible, 'Unmatched license allowed retention');

  const { backend, store } = connect();
  try {
    check(await backend.get(projectId) === undefined, 'Test project already exists');
    const session = await WorkbenchProjectSession.open(store, projectId, 'Selected NOMAD browser fixture', await documentFixture());
    const revision = session.state.project.revision, captureId = crypto.randomUUID();
    const capture = { projectId, revision, recordId: entryId, capturedAt: new Date().toISOString(),
      record: cloneFrozenExternalStructureRecord(loaded), licenseEligible: inspected.licenseEligible };
    const captures = new Map([[captureId, capture]]);
    await rejects(() => saveNomadStructureReference(port(session, captures, captureId, revision + 1)), 'Stale capture was accepted');
    const deniedId = crypto.randomUUID();
    captures.set(deniedId, { ...capture, licenseEligible: false });
    await rejects(() => saveNomadStructureReference(port(session, captures, deniedId, revision)), 'Unlicensed capture was accepted');
    check(session.state.project.revision === revision, 'Rejected capture changed project');
    const saved = await saveNomadStructureReference(port(session, captures, captureId, revision));
    check(saved.created && !captures.has(captureId) && saved.state.durability === 'indexeddb' && !saved.state.unsaved,
      'Save was not durable or capture was not consumed');
    const duplicateId = crypto.randomUUID(), nextRevision = session.state.project.revision;
    captures.set(duplicateId, { ...capture, revision: nextRevision });
    const duplicate = await saveNomadStructureReference(port(session, captures, duplicateId, nextRevision));
    check(!duplicate.created && session.state.project.revision === nextRevision && duplicate.record.recordSHA256 === saved.record.recordSHA256,
      'Duplicate changed the retained representation or revision');
    const witness = { phase: 'saved', entryId, uploadId, recordHash: saved.record.recordSHA256,
      dataHash: saved.record.representation.dataSHA256, revision: nextRevision, declaredLicense: saved.record.rights.declaredLicense };
    sessionStorage.setItem(witnessKey, JSON.stringify(witness));
    return { ...witness, staleRejected: true, unlicensedRejected: true, mismatchedIdentityIneligible: true, duplicateUnchanged: true };
  } finally { await backend.close(); }
}
async function reopen() {
  check(performance.getEntriesByType('navigation')[0]?.type === 'reload', 'Reload before reopening');
  const witness = JSON.parse(sessionStorage.getItem(witnessKey) ?? 'null');
  check(witness?.phase === 'saved', 'No successful save to reopen');
  const { backend, store } = connect();
  try {
    const session = await WorkbenchProjectSession.open(store, projectId, 'Unused', await documentFixture());
    check(session.state.durability === 'indexeddb' && !session.state.unsaved && session.state.project.revision === witness.revision,
      'Reopened project is not the saved durable revision');
    const readback = await resolveExternalStructureReferences(session.document.authoredRecords, projectId, hashText);
    check(readback.references.length === 1 && readback.issues.length === 0, 'Reference did not validate after reopen');
    const record = readback.references[0];
    check(record.providerRecordId === entryId && record.representation.metadata.nativeUploadId === uploadId
      && record.recordSHA256 === witness.recordHash && record.representation.dataSHA256 === witness.dataHash,
      'Reopened source identity or hashes changed');
    const tampered = structuredClone(record);
    tampered.representation.data += '\n';
    check(!await verifyExternalStructureReference(tampered, projectId, hashText), 'Tampered data passed verification');
    check(!await verifyExternalStructureReference(record, 'project:other', hashText), 'Cross-project reference passed verification');
    return { ...witness, phase: 'reopened', tamperRejected: true, crossProjectRejected: true };
  } finally { await backend.close(); }
}
async function cleanup() {
  check(/^crystal-project-test-nomad-[a-f0-9-]{36}$/.test(config.database), 'Unexpected database name');
  await new Promise((resolve, reject) => {
    const deletion = indexedDB.deleteDatabase(config.database);
    deletion.onsuccess = resolve;
    deletion.onerror = () => reject(deletion.error ?? new Error('Test database deletion failed'));
    deletion.onblocked = () => reject(new Error('Test database deletion blocked'));
  });
  sessionStorage.removeItem(witnessKey);
  return { phase: 'test-database-deleted' };
}
const result = document.getElementById('result');
let busy = false;
async function run(action) {
  if (busy) return;
  busy = true;
  try { result.textContent = JSON.stringify({ ok: true, ...await action(), sourceHashes: config.sourceHashes,
    servedHashes: config.servedHashes, scope: 'Selected NOMAD reference custody only; no scientific admission or full R1.' }, null, 2); }
  catch (error) { result.textContent = JSON.stringify({ ok: false, error: String(error?.message ?? error), kind: error?.kind ?? error?.code ?? null }, null, 2); }
  finally { busy = false; }
}
document.getElementById('load').addEventListener('click', () => void run(load));
document.getElementById('reload').addEventListener('click', () => { if (!busy) location.reload(); });
document.getElementById('reopen').addEventListener('click', () => void run(reopen));
document.getElementById('cleanup').addEventListener('click', () => void run(cleanup));
