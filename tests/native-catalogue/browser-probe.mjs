import { config } from '/probe-config.mjs';
import { CatalogueRegistry, catalogueSnapshot } from '../../packages/data/src/catalogue.ts';
import { canonicalPackJson } from '../../packages/data/src/pack.ts';
import { bindSharedMaterialStudy } from '../../packages/data/src/shared-material-study.ts';
import { RationalArithmetic } from '../../packages/core/src/rational.ts';
import { FinancialArithmetic } from '../../packages/economics/src/decimal.ts';
import { EconomicsEngine } from '../../packages/economics/src/evaluate.ts';
import { createOwnedProjectStore, ownedCatalogueContracts, ownedProjectSchemaPins } from '../../packages/projects/src/owned-project-contracts.ts';
import { NativeIndexedDbProjectBackend } from '../../packages/projects/src/native-indexeddb.ts';
import { WorkbenchProjectSession } from '../../apps/headless/src/project-session.ts';
import { SharedMaterialStudySession } from '../../apps/headless/src/shared-material-study-session.ts';

const projectId = 'project:catalogue-browser', witnessKey = config.database + ':witness';
const phaseId = 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-116:phase';
const structureId = 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-116:structure';
const selection = { phaseId, structureId };
const budget = { maxRecords: 5000, maxShards: 64, maxBytes: 16 * 1024 * 1024, maxMilliseconds: 30000 };
const hashBytes = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
  .map(byte => byte.toString(16).padStart(2, '0')).join('');
const hashText = text => hashBytes(new TextEncoder().encode(text));
function check(condition, message) { if (!condition) throw new Error(message); }
async function rejected(action, code) {
  try { await action(); } catch (error) {
    if (code) check(error?.code === code, 'Unexpected rejection: ' + String(error?.code));
    return;
  }
  throw new Error('Expected rejection');
}
const pointers = {
  'jarvis-curated@1': {
    id: 'crystal:real:curated-v1', version: 'v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955',
    baseURL: location.origin + '/crystal-developer/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/',
    manifestPath: 'manifest.json', manifestSHA256: '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3',
  },
  'tutorial-solid-state@1': {
    id: 'crystal:synthetic:curated-v1', version: 'v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b',
    baseURL: location.origin + '/crystal-developer/data-packs/packs/synthetic_v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b/',
    manifestPath: 'manifest.json', manifestSHA256: '64dc0a10df82b2471a6eb12a56d08e7b1e8dca402094294ae7ed312d5dc1d1ec',
  },
};
const packURLs = new Map();
for (const [path, digest] of Object.entries(config.packHashes)) {
  const url = new URL('/crystal-developer/data-packs/' + path.slice('apps/web/public/data-packs/'.length), location.origin);
  packURLs.set(url.href, digest);
}
const registry = new CatalogueRegistry(location.origin, pointers, {
  async fetch(url, maxBytes, signal) {
    const expected = packURLs.get(url);
    check(expected && new URL(url).origin === location.origin, 'Unapproved pack resource');
    const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal, cache: 'no-store' });
    check(response.ok && response.body && response.url === url, 'Pack response unavailable');
    const reader = response.body.getReader(), chunks = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > maxBytes) { await reader.cancel(); throw new Error('Pack byte limit exceeded'); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    check(await hashBytes(bytes) === expected, 'Retained pack bytes changed');
    return { status: response.status, url, bytes };
  },
  sha256: hashBytes, hashText, now: () => performance.now(),
  yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)),
  createArithmetic: () => new RationalArithmetic(), createMoney: () => new FinancialArithmetic(),
  referenceAudit: { createEconomics: () => new EconomicsEngine(ownedCatalogueContracts) },
}, ownedCatalogueContracts, { allowLoopbackTestOrigin: true });

async function openReal() {
  const catalogue = await registry.open('jarvis-curated@1', { budget });
  const snapshot = catalogueSnapshot(catalogue);
  check(snapshot.coverage.state === 'complete-needed-kinds', 'Real catalogue incomplete: ' + JSON.stringify(snapshot.coverage));
  check(snapshot.manifest.id === pointers['jarvis-curated@1'].id
    && snapshot.coverage.manifestSHA256 === pointers['jarvis-curated@1'].manifestSHA256, 'Real pack pin differs');
  return catalogue;
}
async function documentFor() {
  const source = { documentId: 'document:catalogue-browser', revision: 1, source: '// catalogue browser custody fixture', hash: '' };
  source.hash = await hashText(source.source);
  const { id, version, manifestSHA256 } = pointers['jarvis-curated@1'];
  return { source, input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: ownedProjectSchemaPins.JsonRecord, inputs: {}, hash: await hashText('{}') },
    packs: [{ id, version, manifestSHA256 }], priceOverrides: {}, authoredRecords: [], preferences: {} };
}
function connect() {
  const backend = new NativeIndexedDbProjectBackend(config.database);
  return { backend, store: createOwnedProjectStore(backend, { hash: hashText, timestamp: () => new Date().toISOString() }) };
}
function custody(session, catalogue) {
  return new SharedMaterialStudySession(session, async () => catalogue, hashText, () => {});
}
async function project(store, id, doc) {
  return WorkbenchProjectSession.open(store, id, 'Catalogue browser test', doc);
}
async function witness(catalogue, session, record, structure) {
  const snapshot = catalogueSnapshot(catalogue);
  check(record.material.formulaLabel === 'MgO' && record.material.externalPhaseMapping === 'unresolved'
    && record.material.measuredSpecimen.status === 'unknown' && record.material.physicalProductForm.status === 'unknown'
    && record.properties.every(value => value.eligibility.status === 'unknown')
    && structure.provenance.origin === 'first_principles' && structure.provenance.phaseMatch === 'unresolved'
    && structure.provenance.sources[0].license === 'CC BY 4.0'
    && structure.provenance.sources[0].originalRecord === 'JVASP-116', 'Source claims changed');
  return { projectId: session.state.project.id, revision: session.state.project.revision,
    pack: record.pack, phaseId, structureId, bindingSHA256: record.bindingSHA256,
    structureSHA256: await hashText(canonicalPackJson(structure)), catalogueHash: snapshot.hash,
    sourceRecordIds: record.material.sourceRecordIds, origin: structure.provenance.origin,
    phaseMatch: structure.provenance.phaseMatch, license: structure.provenance.sources[0].license,
    measuredSpecimen: 'unknown', physicalProductForm: 'unknown', propertyEligibility: 'unknown',
    propertyCount: record.properties.length, durability: session.state.durability };
}
async function prepare() {
  const catalogue = await openReal();
  const { backend, store } = connect();
  try {
    check(await backend.get(projectId) === undefined, 'Test project already exists');
    const session = await project(store, projectId, await documentFor()), studies = custody(session, catalogue);
    const saved = await studies.saveSharedMaterialStudy(selection, 1);
    check(saved.created && session.state.durability === 'indexeddb' && !session.state.unsaved, 'Study was not durably saved');
    const revision = session.state.project.revision;
    const duplicate = await studies.saveSharedMaterialStudy(selection, revision);
    check(!duplicate.created && duplicate.record.bindingSHA256 === saved.record.bindingSHA256
      && session.state.project.revision === revision && session.document.authoredRecords.length === 1, 'Duplicate was appended');
    await rejected(() => studies.saveSharedMaterialStudy(selection, 1), 'REVISION_CONFLICT');
    const structure = await studies.readSharedMaterialStudyStructure(projectId, revision, saved.record.bindingSHA256);
    const actual = await witness(catalogue, session, saved.record, structure);
    const other = await project(store, 'project:catalogue-other', await documentFor());
    await rejected(() => studies.readSharedMaterialStudyStructure('project:catalogue-other', revision, saved.record.bindingSHA256), 'DEPENDENCY_UNAVAILABLE');
    const changed = structuredClone(saved.record);
    changed.material.formulaLabel = 'not MgO';
    const { bindingSHA256: _old, ...body } = changed;
    changed.bindingSHA256 = await hashText(canonicalPackJson(body));
    await other.appendAuthoredRecords(other.state.project.revision, [changed]);
    await rejected(() => custody(other, catalogue).readSharedMaterialStudyStructure('project:catalogue-other',
      other.state.project.revision, changed.bindingSHA256), 'DEPENDENCY_UNAVAILABLE');
    check(other.document.authoredRecords[0].bindingSHA256 === changed.bindingSHA256, 'Tampered bytes were modified');
    const wrongDoc = await documentFor();
    wrongDoc.packs[0].manifestSHA256 = '0'.repeat(64);
    const wrong = await project(store, 'project:catalogue-wrong-pin', wrongDoc);
    await rejected(() => custody(wrong, catalogue).saveSharedMaterialStudy(selection, 1), 'DEPENDENCY_UNAVAILABLE');
    const synthetic = catalogueSnapshot(await registry.open('tutorial-solid-state@1', { budget }));
    check(synthetic.coverage.state === 'complete-needed-kinds', 'Synthetic catalogue incomplete: ' + JSON.stringify(synthetic.coverage));
    const specimen = synthetic.tables.specimens.get('specimen:synthetic:pellet-a');
    check(specimen?.provenance.origin === 'synthetic_fixture' && synthetic.tables.phases.has(specimen.phaseId)
      && specimen.processingHistoryIds.includes('recipe:densify-a'), 'Synthetic lineage missing');
    let denied = false;
    try { bindSharedMaterialStudy(synthetic, selection); } catch { denied = true; }
    check(denied, 'Synthetic catalogue admitted as real');
    sessionStorage.setItem(witnessKey, JSON.stringify(actual));
    return { phase: 'prepared', ...actual, checks: 'duplicate/stale/cross-project/source-pin/resealed-tamper/synthetic-lineage rejected as applicable' };
  } finally { await backend.close(); }
}
async function reopen() {
  check(performance.getEntriesByType('navigation')[0]?.type === 'reload', 'Reload before reopening');
  const prior = JSON.parse(sessionStorage.getItem(witnessKey) ?? 'null');
  check(prior, 'No prepared witness');
  const catalogue = await openReal();
  const { backend, store } = connect();
  try {
    check(await backend.get(projectId) !== undefined, 'Saved project is absent');
    const session = await project(store, projectId, await documentFor());
    check(session.state.durability === 'indexeddb' && !session.state.unsaved, 'Reopened project is not durable');
    const records = session.document.authoredRecords.filter(value => value.kind === 'shared-material-study');
    check(records.length === 1, 'Expected one saved study');
    const structure = await custody(session, catalogue).readSharedMaterialStudyStructure(projectId,
      session.state.project.revision, records[0].bindingSHA256);
    const actual = await witness(catalogue, session, records[0], structure);
    check(JSON.stringify(actual) === JSON.stringify(prior), 'Source custody changed across reload');
    return { phase: 'reopened', ...actual };
  } finally { await backend.close(); }
}
async function cleanup() {
  check(/^crystal-project-test-catalogue-[a-f0-9-]{36}$/.test(config.database), 'Unexpected database name');
  await new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(config.database);
    request.onsuccess = resolve;
    request.onerror = () => reject(request.error ?? new Error('Deletion failed'));
    request.onblocked = () => reject(new Error('Deletion blocked'));
  });
  sessionStorage.removeItem(witnessKey);
  return { phase: 'test-database-deleted' };
}
const result = document.getElementById('result');
let busy = false;
async function run(action) {
  if (busy) return;
  busy = true;
  result.textContent = 'Working';
  try { result.textContent = JSON.stringify({ ok: true, ...await action(), sourceHashes: config.sourceHashes,
    servedHashes: config.servedHashes, packHashes: config.packHashes }, null, 2); }
  catch (error) { result.textContent = JSON.stringify({ ok: false, error: String(error?.message ?? error) }, null, 2); }
  finally { busy = false; }
}
document.getElementById('prepare').addEventListener('click', () => void run(prepare));
document.getElementById('reload').addEventListener('click', () => { if (!busy) location.reload(); });
document.getElementById('reopen').addEventListener('click', () => void run(reopen));
document.getElementById('cleanup').addEventListener('click', () => void run(cleanup));
