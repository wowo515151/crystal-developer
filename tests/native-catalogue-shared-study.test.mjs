import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { CatalogueRegistry, catalogueSnapshot } from '../packages/data/src/catalogue.ts';
import { bindSharedMaterialStudy } from '../packages/data/src/shared-material-study.ts';
import { canonicalPackJson } from '../packages/data/src/pack.ts';
import { validateStructure } from '../packages/core/src/structures.ts';
import { RationalArithmetic } from '../packages/core/src/rational.ts';
import { FinancialArithmetic } from '../packages/economics/src/decimal.ts';
import { EconomicsEngine } from '../packages/economics/src/evaluate.ts';
import { createOwnedProjectStore, ownedCatalogueContracts, ownedProjectSchemaPins, validateOwnedComposition, validateOwnedPhase, validateOwnedProvenance, validateOwnedSpecimen, validateOwnedStructure } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { SharedMaterialStudySession } from '../apps/headless/src/shared-material-study-session.ts';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const hashText = async text => digest(text);
const root = new URL('../apps/web/public/data-packs/', import.meta.url);
const pointers = {
  'jarvis-curated@1': {
    id: 'crystal:real:curated-v1',
    version: 'v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955',
    baseURL: 'https://catalogue.invalid/crystal-developer/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/',
    manifestPath: 'manifest.json',
    manifestSHA256: '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3',
  },
  'tutorial-solid-state@1': {
    id: 'crystal:synthetic:curated-v1',
    version: 'v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b',
    baseURL: 'https://catalogue.invalid/crystal-developer/data-packs/packs/synthetic_v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b/',
    manifestPath: 'manifest.json',
    manifestSHA256: '64dc0a10df82b2471a6eb12a56d08e7b1e8dca402094294ae7ed312d5dc1d1ec',
  },
};
const phaseId = 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-116:phase';
const structureId = 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-116:structure';
const selection = { phaseId, structureId };
let registryPromise;
function registry() {
  return registryPromise ??= (async () => {
    // Fixed, checked local fixture bytes only. No network requests are made.
    const files = new Map();
    for (const pointer of Object.values(pointers)) {
      const base = new URL('packs/' + new URL(pointer.baseURL).pathname.split('/').at(-2) + '/', root);
      const bytes = await readFile(new URL(pointer.manifestPath, base));
      assert.equal(digest(bytes), pointer.manifestSHA256);
      const manifest = JSON.parse(bytes);
      assert.equal(manifest.id, pointer.id);
      assert.equal(manifest.version, pointer.version);
      files.set(new URL(pointer.manifestPath, pointer.baseURL).href, bytes);
      for (const shard of manifest.shards) {
        assert.match(shard.path, /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.json$/);
        const data = await readFile(new URL(shard.path, base));
        assert.equal(digest(data), shard.sha256);
        files.set(new URL(shard.path, pointer.baseURL).href, data);
      }
    }
    return new CatalogueRegistry('https://catalogue.invalid', pointers, {
      async fetch(url, maxBytes, signal) {
        assert.ok(!signal?.aborted);
        const bytes = files.get(url);
        assert.ok(bytes, 'Only retained pinned pack files are allowed');
        assert.ok(bytes.length <= maxBytes);
        return { status: 200, url, bytes: new Uint8Array(bytes) };
      },
      sha256: async bytes => digest(bytes), hashText,
      now: () => performance.now(), yieldControl: async () => { await new Promise(resolve => setTimeout(resolve, 0)); },
      createArithmetic: () => new RationalArithmetic(), createMoney: () => new FinancialArithmetic(),
      referenceAudit: { createEconomics: () => new EconomicsEngine(ownedCatalogueContracts) },
    }, ownedCatalogueContracts);
  })();
}
let realPromise;
function real() {
  return realPromise ??= (async () => {
    const catalogue = await (await registry()).open('jarvis-curated@1');
    const coverage = catalogueSnapshot(catalogue).coverage;
    assert.equal(coverage.state, 'complete-needed-kinds', JSON.stringify(coverage));
    return catalogue;
  })();
}
async function document() {
  const source = { documentId: 'document:catalogue-study', revision: 1, source: '// catalogue custody fixture', hash: '' };
  source.hash = await hashText(source.source);
  const inputs = {};
  const { id, version, manifestSHA256 } = pointers['jarvis-curated@1'];
  return { source, input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await hashText('{}') },
    packs: [{ id, version, manifestSHA256 }], priceOverrides: {}, authoredRecords: [], preferences: {} };
}
async function project(store, id, initial = undefined) {
  return WorkbenchProjectSession.open(store, id, 'Catalogue study fixture', initial ?? await document());
}
function studies(session, catalogue) {
  return new SharedMaterialStudySession(session, async () => catalogue, hashText, () => {});
}

test('retained source-bound MgO study survives native save/reopen without physical or property admission', async () => {
  const catalogue = await real(), snapshot = catalogueSnapshot(catalogue);
  const phase = snapshot.tables.phases.get(phaseId), structure = snapshot.tables.structures.get(structureId);
  assert.ok(phase && structure);
  assert.equal(phase.formulaLabel, 'MgO');
  assert.equal(structure.provenance.origin, 'first_principles');
  assert.equal(structure.provenance.phaseMatch, 'unresolved');
  assert.equal(structure.provenance.sources[0].license, 'CC BY 4.0');
  assert.equal(structure.provenance.sources[0].originalRecord, 'JVASP-116');
  assert.equal(validateOwnedComposition(snapshot.tables.compositions.get(phase.compositionId)), true);
  assert.equal(validateOwnedPhase(phase), true);
  assert.equal(validateOwnedStructure(structure), true);
  assert.equal(validateOwnedProvenance(structure.provenance), true);
  const malformed = structuredClone(structure);
  malformed.sites[0].species[0].occupancy = 2;
  assert.equal(validateOwnedStructure(malformed), false);
  malformed.sites[0].species[0].occupancy = 1;
  malformed.lattice.vectors[0] = [0, 0];
  assert.equal(validateOwnedStructure(malformed), false);
  const singular = structuredClone(structure);
  singular.lattice.vectors[0] = [0, 0, 0];
  assert.equal(validateOwnedStructure(singular), true);
  assert.throws(() => validateStructure(singular, ownedCatalogueContracts));
  const badProvenance = structuredClone(structure.provenance);
  badProvenance.sources[0].snapshotHash = 'wrong';
  assert.equal(validateOwnedProvenance(badProvenance), false);

  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: hashText, timestamp: () => '2026-12-18T13:00:00Z' });
  const session = await project(store, 'project:catalogue-a');
  const custody = studies(session, catalogue);
  const saved = await custody.saveSharedMaterialStudy(selection, 1);
  assert.equal(saved.created, true);
  const record = saved.record;
  assert.equal(record.material.measuredSpecimen.status, 'unknown');
  assert.equal(record.material.physicalProductForm.status, 'unknown');
  assert.equal(record.material.externalPhaseMapping, 'unresolved');
  assert.equal(record.properties.length, 2);
  assert.ok(record.properties.every(property => property.eligibility.status === 'unknown'));
  assert.equal(record.result.state, 'identity_bound_only');
  const revision = session.state.project.revision;
  const duplicate = await custody.saveSharedMaterialStudy(selection, revision);
  assert.equal(duplicate.created, false);
  assert.equal(duplicate.record.bindingSHA256, record.bindingSHA256);
  assert.equal(session.document.authoredRecords.length, 1);
  await assert.rejects(custody.saveSharedMaterialStudy(selection, 1), { code: 'REVISION_CONFLICT' });
  const reopened = await project(store, 'project:catalogue-a');
  const restored = await studies(reopened, catalogue).readSharedMaterialStudyStructure('project:catalogue-a', reopened.state.project.revision, record.bindingSHA256);
  assert.deepEqual(restored, structure);
  await assert.rejects(studies(reopened, catalogue).readSharedMaterialStudyStructure('project:catalogue-b', reopened.state.project.revision, record.bindingSHA256), { code: 'DEPENDENCY_UNAVAILABLE' });
  await assert.rejects(studies(reopened, catalogue).readSharedMaterialStudyStructure('project:catalogue-a', 1, record.bindingSHA256), { code: 'DEPENDENCY_UNAVAILABLE' });

  const other = await project(store, 'project:catalogue-b');
  await assert.rejects(studies(other, catalogue).readSharedMaterialStudyStructure('project:catalogue-b', 1, record.bindingSHA256));
  const wrong = await document();
  wrong.packs[0].manifestSHA256 = '0'.repeat(64);
  const wrongPin = await project(store, 'project:wrong-pin', wrong);
  await assert.rejects(studies(wrongPin, catalogue).saveSharedMaterialStudy(selection, 1), { code: 'DEPENDENCY_UNAVAILABLE' });

  const tampered = structuredClone(record);
  tampered.material.formulaLabel = 'not MgO';
  const { bindingSHA256: _oldHash, ...body } = tampered;
  tampered.bindingSHA256 = await hashText(canonicalPackJson(body));
  await other.appendAuthoredRecords(1, [tampered]);
  const badCustody = studies(other, catalogue);
  await assert.rejects(badCustody.readSharedMaterialStudyStructure('project:catalogue-b', other.state.project.revision, tampered.bindingSHA256));
  assert.equal(other.document.authoredRecords[0].bindingSHA256, tampered.bindingSHA256);
});

test('synthetic specimen lineage stays synthetic and invalid structures remain rejected', async () => {
  const catalogue = await (await registry()).open('tutorial-solid-state@1');
  const snapshot = catalogueSnapshot(catalogue);
  assert.equal(snapshot.coverage.state, 'complete-needed-kinds', JSON.stringify(snapshot.coverage));
  const specimen = snapshot.tables.specimens.get('specimen:synthetic:pellet-a');
  assert.ok(specimen);
  assert.equal(validateOwnedSpecimen(specimen), true);
  assert.equal(specimen.provenance.origin, 'synthetic_fixture');
  assert.ok(snapshot.tables.phases.has(specimen.phaseId));
  assert.deepEqual(specimen.processingHistoryIds, ['recipe:densify-a']);
  const changed = structuredClone(specimen);
  changed.form = 'measured-pellet';
  assert.equal(validateOwnedSpecimen(changed), false);
  assert.throws(() => bindSharedMaterialStudy(snapshot, selection));
});

test('owned structural validator pins exactly the retained schema text', async () => {
  for (const name of ['Phase', 'Structure', 'Specimen', 'Site', 'Lattice', 'Vec3', 'Composition', 'Element', 'PositiveRational', 'Identifier', 'Hash', 'JsonRecord', 'JsonValue', 'Provenance', 'SourceRef']) {
    const text = (await readFile(new URL('../packages/contracts/schemas/v1/' + name + '.schema.json', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
    assert.equal(digest(text), ownedProjectSchemaPins[name], name);
  }
});
