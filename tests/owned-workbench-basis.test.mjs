import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { applyCostForm, basisFields, createCostDraft, nonEnergyCategories, variants } from '../apps/web/owned-workbench/cost-draft.mjs';
import { createOwnedProjectStore, ownedCatalogueContracts, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { FinancialArithmetic } from '../packages/economics/src/decimal.ts';
import {
  mgoRouteReferenceId, mgoDolomiteRouteReferenceId, mgoEiaIndustrialPriceReferenceId, mgoEiaMassachusettsPriceReferenceId,
  sealMgoLiteratureRouteReference, sealMgoEiaIndustrialPriceReference, planVerifiedMgoRouteCostScenarioComparisonAppend,
  sealMgoRouteCostScenarioComparison, verifyMgoRouteCostScenarioComparisonHistory,
} from '../packages/data/src/mgo-process-reference.ts';

const hash = async text => createHash('sha256').update(text).digest('hex');
test('blank workbench draft retains exact bindings and abstains until assumptions are supplied', async () => {
  const id = 'project:workbench-basis', source = '', inputs = {};
  const doc = { source: { documentId: 'document:workbench', revision: 1, source, hash: await hash(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs, hash: await hash(JSON.stringify(inputs)) }, packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash, timestamp: () => '2026-12-18T00:00:00.000Z' });
  const session = await WorkbenchProjectSession.open(store, id, 'Basis test', doc);
  const routes = await Promise.all([mgoRouteReferenceId, mgoDolomiteRouteReferenceId].map(key => sealMgoLiteratureRouteReference(hash, key)));
  const prices = await Promise.all([mgoEiaIndustrialPriceReferenceId, mgoEiaMassachusettsPriceReferenceId]
    .map(key => sealMgoEiaIndustrialPriceReference(id, ownedCatalogueContracts, hash, key)));
  await session.appendAuthoredRecords(session.state.project.revision, [...routes, ...prices]);
  const draft = createCostDraft(id, routes.map((route, index) => ({ route, price: prices[index] })));
  assert.equal(draft.currency, null);
  assert.equal(draft.cases[0].scenario.assumedAcceptedOutputKg.status, 'unknown');
  assert.equal(draft.cases[1].energyBenchmarkUse.assumedEnergyKwh.base.status, 'unknown');
  assert.equal(draft.cases[1].routeReference.bindingSHA256, routes[1].bindingSHA256);
  assert.equal(draft.cases[0].energyBenchmarkUse.sourceReference.bindingSHA256, prices[0].bindingSHA256);
  assert.throws(() => createCostDraft(id, [{ route: routes[0], price: prices[0] }]), /both route and price/);
  const money = new FinancialArithmetic();
  const plan = value => planVerifiedMgoRouteCostScenarioComparisonAppend(session.document.authoredRecords, id, value, money, hash, ownedCatalogueContracts);
  await assert.rejects(() => plan(draft));
  Object.assign(draft, { currency: 'USD', priceDate: '2025-12-31', location: 'Synthetic study location', rationale: 'Conditional test only.' });
  const wrong = structuredClone(draft); wrong.cases[0].routeReference.bindingSHA256 = '0'.repeat(64);
  await assert.rejects(() => plan(wrong));
  const planned = await plan(draft);
  const record = await sealMgoRouteCostScenarioComparison(draft, planned.record.version, money, hash);
  await session.appendAuthoredRecords(session.state.project.revision, [record]);
  const reopened = await WorkbenchProjectSession.open(store, id, 'Basis test', doc);
  const read = await verifyMgoRouteCostScenarioComparisonHistory(reopened.document.authoredRecords, id, money, hash, ownedCatalogueContracts);
  assert.equal(read.valid, true);
  assert.equal(read.comparisons[0].bindingSHA256, record.bindingSHA256);
  assert.equal(read.summaries[0].summary.storedCostTotal, null);
  assert.equal(read.summaries[0].summary.financiallyRankable, false);
  assert.ok(read.summaries[0].summary.conditionalEnergyCostProjections.every(item => item.status === 'abstained'));
  assert.equal((await plan(draft)).created, false);

  // Explicit synthetic form entries, with the independently checked accounting reference.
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
  const selected = routes.map((route, index) => ({ route, price: prices[index] }));
  const explicit = applyCostForm(createCostDraft(id, selected), fields);
  const incomplete = structuredClone(explicit); incomplete.cases[0].scenario.basis.productGrade.rationale = '';
  await assert.rejects(() => plan(incomplete));
  const next = await plan(explicit);
  const saved = await sealMgoRouteCostScenarioComparison(explicit, next.record.version, money, hash);
  await session.appendAuthoredRecords(session.state.project.revision, [saved]);
  const reread = await verifyMgoRouteCostScenarioComparisonHistory(session.document.authoredRecords, id, money, hash, ownedCatalogueContracts);
  const base = reread.summaries[1].summary.conditionalEnergyCostProjections.find(item => item.variant === 'base');
  assert.equal(base.status, 'per-user-assumed-output-kg');
  assert.deepEqual(base.cases.map(item => item.conditionalBatchAmount), ['295.1', '460.4']);
  assert.deepEqual(base.cases.map(item => item.comparisonAmount), ['29.51', '23.02']);
  assert.equal(base.differenceBMinusA, '-6.49');
  assert.equal(reread.summaries[1].summary.storedCostTotal, null);
  assert.equal(reread.summaries[1].summary.financiallyRankable, false);
});
