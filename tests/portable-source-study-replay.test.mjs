import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CatalogueRegistry } from '../packages/data/src/catalogue.ts';
import { canonicalPackJson } from '../packages/data/src/pack.ts';
import { RationalArithmetic } from '../packages/core/src/rational.ts';
import { FinancialArithmetic } from '../packages/economics/src/decimal.ts';
import { EconomicsEngine } from '../packages/economics/src/evaluate.ts';
import { createOwnedProjectStore, ownedCatalogueContracts, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend, validatePortableProject } from '../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { SharedMaterialStudySession } from '../apps/headless/src/shared-material-study-session.ts';
import { replayPortableSourceStudy } from '../apps/headless/src/portable-source-study-replay.ts';
import { applyCostForm, basisFields, createCostDraft, nonEnergyCategories, variants } from '../apps/web/owned-workbench/cost-draft.mjs';
import {
  mgoRouteReferenceId, mgoDolomiteRouteReferenceId, mgoEiaIndustrialPriceReferenceId, mgoEiaMassachusettsPriceReferenceId,
  sealMgoLiteratureRouteReference, sealMgoEiaIndustrialPriceReference, planVerifiedMgoRouteCostScenarioComparisonAppend,
  sealMgoRouteCostScenarioComparison, verifyMgoRouteCostScenarioComparisonHistory,
} from '../packages/data/src/mgo-process-reference.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const hash = async text => digest(Buffer.from(text, 'utf8'));
const services = { hash, timestamp: () => '2026-12-18T00:00:00.000Z' };
const pack = { id: 'crystal:real:curated-v1',
  version: 'v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955',
  manifestSHA256: '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3' };
const phaseId = 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-116:phase';
const structureId = 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-116:structure';

async function openCatalogue() {
  const manifest = JSON.parse(await readFile(resolve(root, 'scripts/owned-workbench-manifest.json'), 'utf8'));
  const assets = new Map(manifest.assets.map(asset => [
    '/crystal-developer/data-packs/' + asset.path.slice('apps/web/public/data-packs/'.length), asset,
  ]));
  const origin = 'https://crystal.invalid';
  const baseURL = origin + '/crystal-developer/data-packs/packs/real_' + pack.version + '/';
  const registry = new CatalogueRegistry(origin, { 'jarvis-curated@1': { ...pack, baseURL, manifestPath: 'manifest.json' } }, {
    async fetch(url, maxBytes, signal) {
      assert.ok(!signal?.aborted && url.startsWith(baseURL));
      const parsed = new URL(url), asset = assets.get(parsed.pathname);
      assert.ok(parsed.origin === origin && !parsed.search && !parsed.hash && asset);
      const bytes = await readFile(resolve(root, asset.path));
      assert.ok(bytes.length <= maxBytes);
      assert.equal(digest(bytes), asset.sha256);
      return { status: 200, url, bytes: new Uint8Array(bytes) };
    },
    sha256: async bytes => digest(bytes), hashText: hash, now: () => performance.now(),
    yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)),
    createArithmetic: () => new RationalArithmetic(), createMoney: () => new FinancialArithmetic(),
    referenceAudit: { createEconomics: () => new EconomicsEngine(ownedCatalogueContracts) },
  }, ownedCatalogueContracts);
  return registry.open('jarvis-curated@1', {
    budget: { maxRecords: 5000, maxShards: 64, maxBytes: 16 * 1024 * 1024, maxMilliseconds: 30000 },
  });
}

async function fixture() {
  const catalogue = await openCatalogue(), id = 'project:portable-replay', inputs = {};
  const document = { source: { documentId: 'document:portable', revision: 1, source: '', hash: await hash('') },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await hash(JSON.stringify(inputs)) },
    packs: [pack], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const backend = new MemoryProjectBackend(), store = createOwnedProjectStore(backend, services);
  const session = await WorkbenchProjectSession.open(store, id, 'Portable test', document);
  const study = new SharedMaterialStudySession(session, async () => catalogue, hash, () => {});
  const savedStudy = await study.saveSharedMaterialStudy({ phaseId, structureId, requestedConditions: {} }, session.state.project.revision);
  const routes = await Promise.all([mgoRouteReferenceId, mgoDolomiteRouteReferenceId].map(key => sealMgoLiteratureRouteReference(hash, key)));
  const prices = await Promise.all([mgoEiaIndustrialPriceReferenceId, mgoEiaMassachusettsPriceReferenceId]
    .map(key => sealMgoEiaIndustrialPriceReference(id, ownedCatalogueContracts, hash, key)));
  await session.appendAuthoredRecords(session.state.project.revision, [...routes, ...prices]);
  const fields = { currency: 'USD', priceDate: '2025-12-31', location: 'Synthetic location', rationale: 'Synthetic study only.' };
  for (const [index, prefix] of ['a.', 'b.'].entries()) {
    const put = (key, value) => { fields[prefix + key] = value; };
    for (const [key] of basisFields) {
      put('basis.' + key, key === 'batchInputQuantity' ? '1' : 'Synthetic ' + key);
      put('basis.' + key + '.reason', 'Synthetic basis.');
    }
    put('annual.status', 'one-off'); put('annual.reason', 'Synthetic one-off.');
    put('output', index ? '20' : '10'); put('output.reason', 'Synthetic output.');
    put('capital', 'Per batch'); put('capital.reason', 'Synthetic allocation.');
    put('mapping.cents', '100'); put('mapping.reason', 'Synthetic USD mapping.');
    put('period', 'Hypothetical period'); put('period.reason', 'Synthetic applicability.');
    put('location', 'Hypothetical location'); put('location.reason', 'Synthetic applicability.');
    for (const variant of variants) put('energy.' + variant, '1000');
    put('energy.reason', 'Synthetic kWh.');
    nonEnergyCategories.forEach((category, categoryIndex) => {
      for (const variant of variants) put('cost.' + category + '.' + variant, String((categoryIndex + index + 1) * 10));
      put('cost.' + category + '.reason', 'Synthetic amount.');
    });
  }
  const money = new FinancialArithmetic();
  const input = applyCostForm(createCostDraft(id, routes.map((route, index) => ({ route, price: prices[index] }))), fields);
  const plan = await planVerifiedMgoRouteCostScenarioComparisonAppend(session.document.authoredRecords, id, input, money, hash, ownedCatalogueContracts);
  const comparison = await sealMgoRouteCostScenarioComparison(input, plan.record.version, money, hash);
  await session.appendAuthoredRecords(session.state.project.revision, [comparison]);
  return { catalogue, id, backend, store, session, savedStudy: savedStudy.record, routes, prices, comparison };
}

async function changeDocument(text, change) {
  const envelope = JSON.parse(text), revision = envelope.revisions.at(-1);
  await change(revision.document, envelope);
  revision.hash = await hash(JSON.stringify(revision.document));
  return JSON.stringify(envelope);
}

test('replay revalidates real source and original-context conditional cost without writing', async () => {
  const f = await fixture(), before = await f.session.export(), revision = f.session.state.project.revision;
  const result = await replayPortableSourceStudy(before, f.catalogue, hash);
  assert.equal(result.originalProjectId, f.id); assert.equal(result.revision, revision);
  assert.equal(result.studies[0].bindingSHA256, f.savedStudy.bindingSHA256);
  assert.equal(result.studies[0].material.structureId, structureId);
  assert.equal(result.studies[0].material.measuredSpecimen.status, 'unknown');
  assert.deepEqual(result.routes.map(row => row.bindingSHA256).sort(), f.routes.map(row => row.bindingSHA256).sort());
  assert.deepEqual(result.prices.map(row => row.bindingSHA256).sort(), f.prices.map(row => row.bindingSHA256).sort());
  assert.equal(result.comparisons[0].bindingSHA256, f.comparison.bindingSHA256);
  const summary = result.summaries[0].summary, base = summary.conditionalEnergyCostProjections.find(row => row.variant === 'base');
  assert.deepEqual(base.cases.map(row => row.conditionalBatchAmount), ['295.1', '460.4']);
  assert.deepEqual(base.cases.map(row => row.comparisonAmount), ['29.51', '23.02']);
  assert.equal(base.differenceBMinusA, '-6.49');
  assert.equal(summary.storedCostTotal, null); assert.equal(summary.financiallyRankable, false);
  assert.equal(await f.session.export(), before);
  assert.equal(await f.backend.get(f.id), before);
  assert.equal(f.session.state.project.revision, revision);
});

test('replay rejects rehashed source changes, stale pins, duplicates and unsupported records', async () => {
  const f = await fixture(), before = await f.session.export();
  const replay = text => replayPortableSourceStudy(text, f.catalogue, hash);
  await assert.rejects(() => replay('{'));
  await assert.rejects(() => replay('x'.repeat(8 * 1024 * 1024 + 1)));
  const changed = await changeDocument(before, async doc => {
    const study = doc.authoredRecords.find(row => row.kind === 'shared-material-study');
    study.material.formulaLabel = 'Not the registered source';
    delete study.bindingSHA256;
    study.bindingSHA256 = await hash(canonicalPackJson(study));
  });
  await assert.rejects(() => replay(changed));
  for (const change of [
    doc => { doc.packs[0].manifestSHA256 = '0'.repeat(64); },
    doc => { doc.authoredRecords.push(structuredClone(doc.authoredRecords.find(row => row.kind === 'shared-material-study'))); },
    doc => { doc.authoredRecords.push({ kind: 'unsupported-record' }); },
    doc => { doc.authoredRecords.find(row => row.kind === 'mgo-route-cost-scenario-comparison').bindingSHA256 = '0'.repeat(64); },
  ]) await assert.rejects(() => changeDocument(before, change).then(replay));
  assert.equal(await f.session.export(), before);
  assert.equal(await f.backend.get(f.id), before);
});

test('ordinary import keeps a new identity and leaves original cost bindings inactive', async () => {
  const f = await fixture(), before = await f.session.export(), newId = 'project:portable-import';
  const validated = await validatePortableProject(before, { ...services, contracts: f.store.services.contracts });
  assert.equal(validated.id, f.id);
  assert.ok(Object.isFrozen(validated.revisions.at(-1).document.authoredRecords));
  assert.equal(await f.backend.get(newId), undefined);
  const imported = await f.store.import(before, newId);
  assert.equal(imported.project.id, newId);
  const read = await verifyMgoRouteCostScenarioComparisonHistory(imported.project.revisions.at(-1).document.authoredRecords,
    newId, new FinancialArithmetic(), hash, ownedCatalogueContracts);
  assert.equal(read.valid, true); assert.equal(read.summaries.length, 0);
  assert.ok(read.issues.some(issue => issue.status === 'inactive-project'));
  assert.equal(await f.session.export(), before);
  await assert.rejects(() => replayPortableSourceStudy(JSON.stringify(imported.project), f.catalogue, hash));
});
