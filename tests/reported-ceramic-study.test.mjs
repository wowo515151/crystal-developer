import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CatalogueRegistry, catalogueSnapshot } from '../packages/data/src/catalogue.ts';
import { bindSharedMaterialStudy, sealSharedMaterialStudy, revalidateSharedMaterialStudy, resolveSharedMaterialStudyStructure } from '../packages/data/src/shared-material-study.ts';
import { RationalArithmetic } from '../packages/core/src/rational.ts';
import { FinancialArithmetic } from '../packages/economics/src/decimal.ts';
import { EconomicsEngine } from '../packages/economics/src/evaluate.ts';
import { createOwnedProjectStore, ownedCatalogueContracts, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { SharedMaterialStudySession } from '../apps/headless/src/shared-material-study-session.ts';
import { replayPortableSourceStudy } from '../apps/headless/src/portable-source-study-replay.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const hash = async text => digest(Buffer.from(text, 'utf8'));
const pack = { id: 'crystal:real:curated-v1', version: 'v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955',
  manifestSHA256: '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3' };
async function openCatalogue() {
  const manifest = JSON.parse(await readFile(resolve(root, 'scripts/owned-workbench-manifest.json'), 'utf8'));
  const assets = new Map(manifest.assets.map(asset => ['/crystal-developer/data-packs/' + asset.path.slice('apps/web/public/data-packs/'.length), asset]));
  const origin = 'https://crystal.invalid', baseURL = origin + '/crystal-developer/data-packs/packs/real_' + pack.version + '/';
  const registry = new CatalogueRegistry(origin, { 'jarvis-curated@1': { ...pack, baseURL, manifestPath: 'manifest.json' } }, {
    async fetch(url, maxBytes, signal) {
      assert.ok(!signal?.aborted && url.startsWith(baseURL));
      const parsed = new URL(url), asset = assets.get(parsed.pathname);
      assert.ok(parsed.origin === origin && !parsed.search && !parsed.hash && asset);
      const bytes = await readFile(resolve(root, asset.path));
      assert.ok(bytes.length <= maxBytes); assert.equal(digest(bytes), asset.sha256);
      return { status: 200, url, bytes: new Uint8Array(bytes) };
    }, sha256: async bytes => digest(bytes), hashText: hash, now: () => performance.now(),
    yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)),
    createArithmetic: () => new RationalArithmetic(), createMoney: () => new FinancialArithmetic(),
    referenceAudit: { createEconomics: () => new EconomicsEngine(ownedCatalogueContracts) },
  }, ownedCatalogueContracts);
  return registry.open('jarvis-curated@1', { budget: { maxRecords: 5000, maxShards: 64, maxBytes: 16 * 1024 * 1024, maxMilliseconds: 30000 } });
}
const phase = n => `literature:ma14247674:phase:hp${n}-spinel`;
const specimen = n => `literature:ma14247674:specimen:hp${n}`;

test('reported ceramic identities survive native project save, reopen and portable read-only replay', async () => {
  const catalogue = await openCatalogue(), snapshot = catalogueSnapshot(catalogue);
  assert.equal(snapshot.tables.specimens.size, 2);
  const inputs = {}, source = '';
  const doc = { source: { documentId: 'doc:ceramic', revision: 1, source, hash: await hash(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs, hash: await hash(JSON.stringify(inputs)) }, packs: [pack], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const backend = new MemoryProjectBackend(), store = createOwnedProjectStore(backend, { hash, timestamp: () => '2026-12-19T00:00:00.000Z' });
  const project = await WorkbenchProjectSession.open(store, 'project:ceramic', 'Ceramic study', doc);
  const session = new SharedMaterialStudySession(project, async () => catalogue, hash, () => {});
  for (const n of [1, 2]) {
    const result = await session.saveSharedMaterialStudy({ phaseId: phase(n), specimenId: specimen(n), requestedConditions: { temperature: { value: 300, unit: 'K' } } }, project.state.project.revision);
    assert.equal(result.record.version, 2); assert.equal(result.record.material.structureId, null);
    assert.equal(result.record.material.atomicStructure.status, 'unknown');
    assert.equal(result.record.material.physicalProductForm.value, 'ceramic-body');
    assert.equal(result.record.material.measuredSpecimen.conditions.chemicalPurity.status, 'unknown');
    assert.equal(result.record.material.measuredSpecimen.conditions.measurementTemperature.status, 'unknown');
    assert.equal(result.record.material.measuredSpecimen.conditions.measurementPressure.status, 'unknown');
    assert.equal(result.record.properties.length, 1);
    assert.equal(result.record.properties[0].sourceRecordId, `literature:ma14247674:density:hp${n}`);
    assert.equal(result.record.properties[0].sources[0].doi, '10.3390/ma14247674');
    assert.equal(result.record.properties[0].sources[0].license, 'CC BY 4.0');
    assert.ok(result.record.properties.every(row => row.subject.kind === 'specimen' && row.subject.id === specimen(n) && row.eligibility.status === 'unknown'));
    await revalidateSharedMaterialStudy(snapshot, result.record, hash);
    await assert.rejects(session.readSharedMaterialStudyStructure('project:ceramic', project.state.project.revision, result.record.bindingSHA256), { code: 'UNAVAILABLE' });
  }
  const reopened = await WorkbenchProjectSession.open(store, 'project:ceramic', 'Ceramic study', doc);
  const before = await reopened.export(), replay = await replayPortableSourceStudy(before, catalogue, hash);
  assert.equal(replay.studies.length, 2); assert.notEqual(replay.studies[0].bindingSHA256, replay.studies[1].bindingSHA256);
  assert.equal(await reopened.export(), before); assert.equal(await backend.get('project:ceramic'), before);
  assert.throws(() => bindSharedMaterialStudy(snapshot, { phaseId: phase(1), specimenId: specimen(2) }), /exact structure-free phase/);
  assert.throws(() => bindSharedMaterialStudy(snapshot, { phaseId: phase(1), specimenId: specimen(1), requestedConditions: { temperature: { value: 300, unit: 'Pa' } } }), /dimension/);
  const original = replay.studies[0], body = JSON.parse(JSON.stringify(original)); delete body.bindingSHA256;
  body.material.physicalProductForm.value = 'powder';
  const tampered = await sealSharedMaterialStudy(body, null, hash);
  await assert.rejects(revalidateSharedMaterialStudy(snapshot, tampered, hash), /exact current source rows/);
  await assert.rejects(resolveSharedMaterialStudyStructure(snapshot, tampered, hash), { code: 'VALIDATION_FAILED' });
  await assert.rejects(resolveSharedMaterialStudyStructure(snapshot, { version: 2 }, hash), { code: 'VALIDATION_FAILED' });
  await assert.rejects(resolveSharedMaterialStudyStructure(undefined, original, hash), { code: 'VALIDATION_FAILED' });
  await assert.rejects(resolveSharedMaterialStudyStructure(snapshot, original, hash), { code: 'UNAVAILABLE' });
});
