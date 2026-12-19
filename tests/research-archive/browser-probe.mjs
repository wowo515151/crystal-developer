import { config } from '/probe-config.mjs';
import * as validators from '../../packages/contracts/generated/validators.mjs';
import { ArtifactStore } from '../../packages/artifacts/src/store.ts';
import { IndexedDbArtifactBackend } from '../../packages/artifacts/src/indexeddb.ts';
import { sealResearchPackage } from '../../packages/projects/src/research-package.ts';
import { ResearchPackageArchive, IndexedDbResearchPackageArchiveBackend } from '../../apps/headless/src/import-package-archive.ts';

// Only the fresh random database named by the loopback server is ever opened.
if (!/^crystal-test-research-archive-[a-f0-9-]{36}$/.test(config.database)) throw Error('Invalid test namespace');
const projectId = 'project:archive-probe', artifactId = 'artifact:archive-probe', runId = 'run:archive-probe';
const artifactDB = config.database + '-artifacts', archiveDB = config.database + '-packages';
const witnessKey = config.database + ':witness';
const hash = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256',
  typeof value === 'string' ? new TextEncoder().encode(value) : value))].map(x => x.toString(16).padStart(2, '0')).join('');
const check = (value, message) => { if (!value) throw Error(message); };
async function rejects(work, code) {
  try { await work(); } catch (error) { check(error.code === code, 'Unexpected failure code: ' + error.code); return; }
  throw Error('Expected rejection: ' + code);
}
function connect() {
  const artifacts = new IndexedDbArtifactBackend(artifactDB);
  const store = new ArtifactStore({ projectId, backend: artifacts, validators, id: () => artifactId,
    authorizeSelection: () => true, digest: hash });
  const archive = new ResearchPackageArchive(new IndexedDbResearchPackageArchiveBackend(archiveDB), hash);
  return { artifacts, store, archive };
}
async function prepare() {
  const { artifacts, store, archive } = connect();
  try {
    const sourceText = '// Synthetic inert browser storage probe.\n';
    const source = { documentId: 'document:archive-probe', revision: 1, source: sourceText, hash: await hash(sourceText) };
    const provenance = { origin: 'synthetic_fixture', extraction: 'derived', review: 'unreviewed', phaseMatch: 'unresolved',
      sources: [], methodId: 'probe:archive', methodVersion: '1', inputIds: [], limitations: ['Synthetic storage test only.'] };
    const run = store.openRun({ runId, source, provenance });
    await run.commit({ kind: 'json', name: 'Synthetic archive probe', value: { outcome: 'partial', unknown: null, note: '😀' } });
    const [summary] = await run.finish('failed');
    const artifactText = await artifacts.get(store.key(artifactId));
    const packaged = await sealResearchPackage({ packageId: 'package:archive-probe', createdAt: '2026-12-19T00:00:00.000Z',
      producer: { id: 'probe:archive', version: '1' }, completeness: { requestedState: 'incomplete', dependencyInventory: 'unknown', reasons: [] },
      replayCompatibility: { state: 'not-assessed' }, entries: [
        { id: 'source:probe', kind: 'source', path: 'source.json', required: true, availability: 'included', data: source },
        { id: 'input:probe', kind: 'inputs', path: 'inputs.json', required: true, availability: 'included', data: { unknown: null } },
        { id: 'events:probe', kind: 'events', path: 'events.json', required: true, availability: 'unavailable', unavailableReason: 'not-retained' },
        { id: 'artifact:probe', kind: 'artifact-data', path: 'artifact.json', required: false, availability: 'included', data: artifactText }
      ], dependencies: [] }, hash);
    const revisionHash = await hash('synthetic revision');
    check(await archive.saveImported({ projectId, revisionHash, text: packaged.text }), 'Archive already exists');
    const witness = { artifactText, artifactHash: summary.hash, packageText: packaged.text, packageHash: await hash(packaged.text), revisionHash };
    sessionStorage.setItem(witnessKey, JSON.stringify(witness));
    return { phase: 'prepared', artifactHash: summary.hash, packageHash: witness.packageHash, database: config.database };
  } finally { await artifacts.close(); await archive.close(); }
}
async function corruptArchiveRecord(change) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(archiveDB, 1);
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('packages', 'readwrite'), table = tx.objectStore('packages'), get = table.get(projectId);
      let previous;
      get.onsuccess = () => { previous = get.result; check(previous, 'Missing test archive'); table.put(change(previous)); };
      tx.oncomplete = () => resolve(previous); tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}
async function verify() {
  check(performance.getEntriesByType('navigation')[0]?.type === 'reload', 'Reload before verifying');
  const witness = JSON.parse(sessionStorage.getItem(witnessKey) ?? 'null');
  check(witness, 'No prepared witness');
  const { artifacts, store, archive } = connect();
  try {
    const text = await artifacts.get(store.key(artifactId));
    check(text === witness.artifactText, 'Artifact bytes changed after reload');
    const selection = await store.select(artifactId);
    check(store.inspect(selection).summary.hash === witness.artifactHash, 'Artifact hash changed');
    const request = { activeProjectId: projectId, revisionHashes: [witness.revisionHash] };
    const packageText = await archive.readVerifiedText(request);
    check(packageText === witness.packageText && await hash(packageText) === witness.packageHash, 'Archive bytes changed');
    await rejects(() => archive.readVerifiedText({ ...request, activeProjectId: 'project:foreign' }), 'UNAVAILABLE');
    await rejects(() => archive.readVerifiedText({ ...request, revisionHashes: ['0'.repeat(64)] }), 'VALIDATION_FAILED');
    const foreign = new ArtifactStore({ projectId: 'project:foreign', backend: artifacts, validators, authorizeSelection: () => true, digest: hash });
    await rejects(() => foreign.select(artifactId), 'ARTIFACT_NOT_FOUND');
    const changed = JSON.parse(text); changed.payload.value.note = 'corrupted';
    await artifacts.put([{ key: store.key(artifactId), text: JSON.stringify(changed) }]);
    try { await rejects(() => store.select(artifactId), 'VALIDATION_FAILED'); }
    finally { await artifacts.put([{ key: store.key(artifactId), text }]); }
    const previous = await corruptArchiveRecord(row => ({ ...row, sha256: '0'.repeat(64) }));
    try { await rejects(() => archive.readVerifiedText(request), 'INTEGRITY_MISMATCH'); }
    finally { await corruptArchiveRecord(() => previous); }
    check(await archive.readVerifiedText(request) === packageText, 'Archive restoration failed');
    return { phase: 'verified-after-reload', artifactHash: witness.artifactHash, packageHash: witness.packageHash,
      artifactBytesUnchanged: true, archiveBytesUnchanged: true, namespaceDenial: true, corruptionRejected: true,
      database: config.database };
  } finally { await artifacts.close(); await archive.close(); }
}
async function concurrent() {
  const name = config.database + '-concurrent-packages';
  const first = new ResearchPackageArchive(new IndexedDbResearchPackageArchiveBackend(name), hash);
  const second = new ResearchPackageArchive(new IndexedDbResearchPackageArchiveBackend(name), hash);
  const makePackage = async label => (await sealResearchPackage({
    packageId: 'package:' + label, createdAt: '2026-12-19T00:00:00.000Z', producer: { id: 'probe:archive', version: '1' },
    completeness: { requestedState: 'incomplete', dependencyInventory: 'unknown', reasons: [] },
    replayCompatibility: { state: 'not-assessed' }, entries: [
      { id: 'source:probe', kind: 'source', path: 'source.json', required: true, availability: 'included', data: 'synthetic ' + label },
      { id: 'input:probe', kind: 'inputs', path: 'inputs.json', required: true, availability: 'included', data: { unknown: null } },
      { id: 'events:probe', kind: 'events', path: 'events.json', required: true, availability: 'unavailable', unavailableReason: 'not-retained' }
    ], dependencies: []
  }, hash)).text;
  try {
    const a = await makePackage('a'), b = await makePackage('b');
    const revisionA = await hash('revision-a'), revisionB = await hash('revision-b');
    const identical = { projectId: 'project:identical', revisionHash: revisionA, text: a };
    const same = await Promise.all([first.saveImported(identical), second.saveImported(identical)]);
    check(same.filter(Boolean).length === 1 && same.filter(value => !value).length === 1, 'Identical saves did not insert exactly once');
    check(await second.readVerifiedText({ activeProjectId: identical.projectId, revisionHashes: [revisionA] }) === a, 'Identical bytes changed');
    const candidates = [
      { projectId: 'project:conflict', revisionHash: revisionA, text: a },
      { projectId: 'project:conflict', revisionHash: revisionB, text: b }
    ];
    const conflicting = await Promise.all([first.saveImported(candidates[0]), second.saveImported(candidates[1])]);
    check(conflicting.filter(Boolean).length === 1 && conflicting.filter(value => !value).length === 1, 'Conflicting saves did not insert exactly once');
    const winner = candidates[conflicting[0] ? 0 : 1], loser = candidates[conflicting[0] ? 1 : 0];
    check(await first.readVerifiedText({ activeProjectId: winner.projectId, revisionHashes: [winner.revisionHash] }) === winner.text, 'Winning bytes changed');
    await rejects(() => second.readVerifiedText({ activeProjectId: loser.projectId, revisionHashes: [loser.revisionHash] }), 'VALIDATION_FAILED');
    check(!await second.saveImported(loser), 'Existing archive was overwritten');
    const retained = [identical, winner];
    for (let i = 0; i < 29; i++) {
      const record = { projectId: 'project:capacity-' + i, revisionHash: revisionA, text: a };
      check(await (i % 2 ? first : second).saveImported(record), 'Unexpected existing capacity record');
      retained.push(record);
    }
    const last = [0, 1].map(i => ({ projectId: 'project:last-' + i, revisionHash: revisionA, text: b }));
    const race = await Promise.allSettled([first.saveImported(last[0]), second.saveImported(last[1])]);
    check(race.filter(row => row.status === 'fulfilled' && row.value === true).length === 1
      && race.filter(row => row.status === 'rejected' && row.reason?.code === 'RESOURCE_LIMIT').length === 1,
      'Concurrent final slot did not enforce the record cap');
    const lastIndex = race[0].status === 'fulfilled' ? 0 : 1;
    retained.push(last[lastIndex]);
    await rejects(() => first.readVerifiedText({ activeProjectId: last[1 - lastIndex].projectId, revisionHashes: [revisionA] }), 'UNAVAILABLE');
    await rejects(() => second.saveImported({ projectId: 'project:overflow', revisionHash: revisionA, text: a }), 'RESOURCE_LIMIT');
    check(retained.length === 32, 'Unexpected retained count');
    for (const record of retained) {
      const text = await second.readVerifiedText({ activeProjectId: record.projectId, revisionHashes: [record.revisionHash] });
      check(text === record.text, 'An earlier archive changed or was evicted');
    }
    return { phase: 'concurrent-verified', database: name, identicalInsertCount: 1, conflictInsertCount: 1,
      conflictingWinnerSHA256: await hash(winner.text), finalSlotInsertCount: 1, retainedCount: retained.length,
      exactBytesPreserved: true, overflowRejected: true, noImplicitEviction: true };
  } finally { await first.close(); await second.close(); }
}
const result = document.getElementById('result');
let busy = false;
async function run(action) {
  if (busy) return;
  busy = true;
  try { result.textContent = JSON.stringify({ ok: true, ...await action(), sourceHashes: config.sourceHashes, servedHashes: config.servedHashes }, null, 2); }
  catch (error) { result.textContent = JSON.stringify({ ok: false, error: String(error?.message ?? error) }, null, 2); }
  finally { busy = false; }
}
document.getElementById('prepare').addEventListener('click', () => void run(prepare));
document.getElementById('reload').addEventListener('click', () => { if (!busy) location.reload(); });
document.getElementById('verify').addEventListener('click', () => void run(verify));
document.getElementById('concurrent').addEventListener('click', () => void run(concurrent));
