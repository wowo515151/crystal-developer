import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { canonicalPackJson } from '../packages/data/src/pack.ts';
import { bindSharedMaterialStudy, findReusableSharedMaterialStudy, resolveSharedMaterialStudyStructure, sealSharedMaterialStudy, verifySharedMaterialStudyRecord } from '../packages/data/src/shared-material-study.ts';

const here = dirname(fileURLToPath(import.meta.url));
const sourceRoot = resolve(here, '..');
const candidateRoot = resolve(here, '..');
const hashBytes = value => createHash('sha256').update(value).digest('hex');
const hashText = async value => hashBytes(Buffer.from(value, 'utf8'));
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));

async function sourceSnapshot() {
  const publicRoot = resolve(sourceRoot, 'apps/web/public/data-packs');
  const publication = await readJson(resolve(publicRoot, 'index.json'));
  const pointer = publication.packs.find(value => value.id === 'crystal:real:curated-v1' && value.content === 'real');
  assert.ok(pointer, 'registered real pack pointer exists');
  const packRoot = resolve(publicRoot, pointer.basePath);
  const manifestBytes = await readFile(resolve(packRoot, pointer.manifestPath));
  assert.equal(hashBytes(manifestBytes), pointer.manifestSHA256);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const tables = Object.fromEntries(['compositions', 'phases', 'structures', 'properties'].map(kind => [kind, new Map()]));
  for (const kind of Object.keys(tables)) {
    const shard = manifest.shards.find(value => value.kind === kind);
    assert.ok(shard, `registered ${kind} shard exists`);
    const bytes = await readFile(resolve(packRoot, shard.path));
    assert.equal(bytes.length, shard.bytes);
    assert.equal(hashBytes(bytes), shard.sha256);
    const rows = JSON.parse(bytes.toString('utf8'));
    assert.equal(rows.length, shard.records);
    for (const row of rows) tables[kind].set(row.id, row);
  }
  const coverage = { alias: 'jarvis-curated@1', packId: manifest.id, version: manifest.version,
    manifestSHA256: pointer.manifestSHA256, content: 'real', state: 'partial', visitedShards: [], missingShards: [],
    unvisitedKinds: [], records: 0, bytes: 0, scope: 'named-finite-pack', limitations: [] };
  const hash = await hashText(canonicalPackJson({ id: manifest.id, version: manifest.version, manifestSHA256: pointer.manifestSHA256 }));
  return { hash, manifest, coverage, tables };
}

const load = await sourceSnapshot();
const phaseId = 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-116:phase';
const structureId = 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-116:structure';
const otherPhaseId = 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-34228:phase';
const otherStructureId = 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-34228:structure';

async function bind(selection = { phaseId, structureId }) {
  const core = bindSharedMaterialStudy(load, selection);
  const structure = load.tables.structures.get(selection.structureId);
  return sealSharedMaterialStudy(core, await hashText(canonicalPackJson(structure)), hashText);
}
async function reseal(record) {
  const body = JSON.parse(JSON.stringify(record)); delete body.bindingSHA256;
  return { ...body, bindingSHA256: await hashText(canonicalPackJson(body)) };
}

test('source-backed binder consumes exact registered phase, structure and property rows', async () => {
  const value = await bind();
  assert.equal(value.pack.id, 'crystal:real:curated-v1');
  assert.equal(value.material.formulaLabel, 'MgO');
  assert.equal(value.material.sourceRecordIds.structure[0], 'JVASP-116');
  assert.equal(value.material.externalPhaseMapping, 'unresolved');
  assert.equal(value.material.measuredSpecimen.status, 'unknown');
  assert.equal(value.material.physicalProductForm.status, 'unknown');
  assert.ok(value.properties.some(property => property.sourceRecordId.includes(':mbj_bandgap')));
  assert.ok(value.properties.every(property => property.contextComparison === 'source_context_only'));
  assert.ok(value.properties.every(property => property.eligibility.status === 'unknown'));
  for (const domain of ['electronic', 'process', 'cost', 'device']) assert.equal(value.associations[domain].status, 'unknown');
  assert.equal(await verifySharedMaterialStudyRecord(value, hashText), true);
});

test('resolved structure is the exact source-bound row and a defensive copy, including distinct MgO identities', async () => {
  const firstStudy = await bind();
  const secondStudy = await bind({ phaseId: otherPhaseId, structureId: otherStructureId });
  assert.equal(firstStudy.material.formulaLabel, 'MgO'); assert.equal(secondStudy.material.formulaLabel, 'MgO');
  assert.notEqual(firstStudy.material.phaseId, secondStudy.material.phaseId);
  assert.notEqual(firstStudy.material.structureId, secondStudy.material.structureId);
  const first = await resolveSharedMaterialStudyStructure(load, firstStudy, hashText);
  const second = await resolveSharedMaterialStudyStructure(load, secondStudy, hashText);
  assert.equal(first.id, structureId); assert.equal(first.phaseId, phaseId);
  assert.equal(second.id, otherStructureId); assert.equal(second.phaseId, otherPhaseId);
  assert.deepEqual(first, load.tables.structures.get(structureId));
  first.sites[0].fractional[0] = 0.75;
  assert.notEqual(load.tables.structures.get(structureId).sites[0].fractional[0], 0.75);
});

test('structure resolution abstains for a stale catalogue pin or a rehashed mismatched phase/structure relation', async () => {
  const value = await bind();
  const stale = { ...value, pack: { ...value.pack, manifestSHA256: '0'.repeat(64) } };
  await assert.rejects(resolveSharedMaterialStudyStructure(load, await reseal(stale), hashText), /current registered catalogue/);
  const mismatched = { ...value, material: { ...value.material, structureId: otherStructureId } };
  await assert.rejects(resolveSharedMaterialStudyStructure(load, await reseal(mismatched), hashText), /phase\/structure relation|source rows/);
  const changedCatalogue = { ...load, coverage: { ...load.coverage, manifestSHA256: '1'.repeat(64) } };
  await assert.rejects(resolveSharedMaterialStudyStructure(changedCatalogue, value, hashText), /current registered catalogue/);
});

test('active-project and UI path use the exact readback resolver with no alternate structure source', async () => {
  const [r1, studySession, session, panel, main] = await Promise.all([
    readFile(resolve(candidateRoot, 'apps/headless/src/r1-workbench.ts'), 'utf8'),
    readFile(resolve(candidateRoot, 'apps/headless/src/shared-material-study-session.ts'), 'utf8'),
    readFile(resolve(candidateRoot, 'apps/headless/src/workbench-session.ts'), 'utf8'),
    readFile(resolve(candidateRoot, 'apps/web/src/shared-material-study.tsx'), 'utf8'),
    readFile(resolve(candidateRoot, 'apps/web/src/main.tsx'), 'utf8'),
  ]);
  assert.match(r1, /this\.#sharedStudySession\(\)\.readSharedMaterialStudyStructure\(projectId, expectedRevision, bindingSHA256\)/u);
  assert.match(studySession, /this\.project\.document\.authoredRecords\.filter\(value => value\.kind === 'shared-material-study'/u);
  assert.match(studySession, /expectedRevision !== before\.revision/u);
  assert.match(studySession, /resolveSharedMaterialStudyStructure\(snapshot, study, this\.hashText\)/u);
  assert.match(studySession, /this\.readSharedMaterialStudy\(projectId, expectedRevision, bindingSHA256\)/u);
  assert.match(session, /readSharedMaterialStudyStructure\(projectId: string, expectedRevision: number, bindingSHA256: string\)/u);
  assert.match(panel, /session\.readSharedMaterialStudyStructure\(project\.id, project\.revision, bindingSHA256\)/u);
  assert.match(panel, /structureReadback\.revision === project\.revision/u);
  assert.match(panel, /renderStructure\(structureReadback\.structure\)/u);
  assert.match(panel, /SharedMaterialStudy\(\{ session, project, busy, renderStructure \}/u);
  assert.match(panel, /Physical specimen and product form remain unknown/u);
  assert.match(panel, /structureSourceIds\[0\]/u);
  assert.match(main, /renderSharedStudyStructure/);
});

test('rejects cross-phase and cross-structure bindings', () => {
  assert.throws(() => bindSharedMaterialStudy(load, { phaseId: otherPhaseId, structureId }), /exact source-linked identity/);
  assert.throws(() => bindSharedMaterialStudy(load, { phaseId, structureId: otherStructureId }), /exact source-linked identity/);
});

test('requested form and unreported conditions remain unknown in property applicability', async () => {
  const pellet = await bind({ phaseId, structureId, requestedConditions: { form: 'pellet' } });
  assert.ok(pellet.properties.every(property => property.contextComparison === 'unknown_requested_context_mismatch_or_unreported'));
  assert.equal(pellet.properties[0].recordedConditions.form, 'computed periodic bulk');
  const hot = await bind({ phaseId, structureId, requestedConditions: { temperatureK: 300 } });
  assert.ok(hot.properties.every(property => property.contextComparison === 'unknown_requested_context_mismatch_or_unreported'));
});

test('rejects mutated saved binding records', async () => {
  const value = await bind();
  const mutated = JSON.parse(JSON.stringify(value));
  mutated.material.physicalProductForm = { status: 'known', value: 'pellet' };
  assert.equal(await verifySharedMaterialStudyRecord(mutated, hashText), false);
});

test('deduplicates exact bindings and rejects duplicate or colliding hashes', async () => {
  const value = await bind();
  assert.equal(await findReusableSharedMaterialStudy([value], value, hashText), value);
  await assert.rejects(findReusableSharedMaterialStudy([value, value], value, hashText), { code: 'DATA_CORRUPT' });
  const constantHash = async () => 'a'.repeat(64);
  const structureHash = await hashText(canonicalPackJson(load.tables.structures.get(structureId)));
  const firstCore = bindSharedMaterialStudy(load, { phaseId, structureId });
  const otherCore = bindSharedMaterialStudy(load, { phaseId, structureId, requestedConditions: { form: 'pellet' } });
  const first = await sealSharedMaterialStudy(firstCore, structureHash, constantHash);
  const collision = await sealSharedMaterialStudy(otherCore, structureHash, constantHash);
  await assert.rejects(findReusableSharedMaterialStudy([first], collision, constantHash), /collision/);
});

test('saves and reopens the source-bound study through the maintained ProjectStore revision path', async () => {
  const [{ ProjectStore, MemoryProjectBackend }, { WorkbenchProjectSession }] = await Promise.all([
    import('../packages/projects/src/store.ts'),
    import('../apps/headless/src/project-session.ts'),
  ]);
  const emptyHash = await hashText('{}');
  const input = { revision: 1, schemaId: 'inputs:shared-study-test', schemaVersion: '1.0.0', schemaHash: emptyHash, inputs: {}, hash: emptyHash };
  const sourceText = 'export default async function main() {}';
  const source = { documentId: 'document:shared-study-test', revision: 1, source: sourceText, hash: await hashText(sourceText) };
  const contracts = {
    validateIdentifier: value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,199}$/.test(value),
    validateInputSnapshot: value => value?.schemaId === input.schemaId && value?.hash === emptyHash,
    validateSourceSnapshot: value => value?.documentId === source.documentId && value?.hash === source.hash,
  };
  const backend = new MemoryProjectBackend();
  const store = new ProjectStore(backend, { hash: hashText, timestamp: () => '2026-12-13T00:00:00Z', contracts });
  const pack = { id: load.manifest.id, version: load.manifest.version, manifestSHA256: load.coverage.manifestSHA256 };
  const initial = { source, input, packs: [pack], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const first = await WorkbenchProjectSession.open(store, 'project:shared-study0-test', 'Shared Study fixture', initial);
  const value = await bind();
  const saved = await first.appendAuthoredRecords(first.state.project.revision, [value]);
  assert.equal(saved.state.project.revision, 2);
  const reopened = await WorkbenchProjectSession.open(store, 'project:shared-study0-test', 'Shared Study fixture', initial);
  assert.equal(reopened.document.authoredRecords.length, 1);
  assert.equal(await verifySharedMaterialStudyRecord(reopened.document.authoredRecords[0], hashText), true);
  assert.equal(reopened.state.project.revisions.at(-1).hash, saved.state.project.revisions.at(-1).hash);
  await assert.rejects(first.appendAuthoredRecords(1, []), { code: 'REVISION_CONFLICT' });
  const second = await WorkbenchProjectSession.open(store, 'project:shared-study0-other', 'Other project', initial);
  await second.appendAuthoredRecords(second.state.project.revision, [value]);
  const firstAgain = await WorkbenchProjectSession.open(store, 'project:shared-study0-test', 'Shared Study fixture', initial);
  assert.equal(firstAgain.document.authoredRecords.length, 1, 'stale/project-switch path does not append into another project');
  assert.equal((await store.open('project:shared-study0-other')).project.revisions.at(-1).document.authoredRecords.length, 1);
});
