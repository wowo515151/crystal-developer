import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { saveMgoEiaIndustrialPriceReference } from '../apps/headless/src/mgo-eia-reference-save.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { FinancialArithmetic } from '../packages/economics/src/decimal.ts';
import { costDocument, economicContracts } from './cost-provenance/case.mjs';
import { createBlankMgoCostScenarioCases, mgoRouteReferenceId, mgoDolomiteRouteReferenceId,
  mgoEiaIndustrialPriceReferenceId, mgoEiaMassachusettsPriceReferenceId, sealMgoLiteratureRouteReference,
  planMgoPhaseFormObservationAppend, resolveMgoPhaseFormObservations, resolveMgoEiaIndustrialPriceReferences,
  planVerifiedMgoRouteCostScenarioComparisonAppend, sealMgoRouteCostScenarioComparison,
  verifyMgoRouteCostScenarioComparisonHistory } from '../packages/data/src/mgo-process-reference.ts';

const hash = async text => createHash('sha256').update(text, 'utf8').digest('hex');
const assumed = value => ({ status: 'user-assumption', value, rationale: 'Illustrative scenario assumption, not a source measurement or quote.' });
const ref = record => ({ id: record.id, bindingSHA256: record.bindingSHA256 });

test('source-bound powder routes support a conditional scale comparison on explicitly assumed bases', async () => {
  const id = 'project:route-cost-basis';
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash, timestamp: () => '2026-12-18T00:00:00.000Z' });
  const doc = await costDocument(hash, ownedProjectSchemaPins.JsonRecord);
  const session = await WorkbenchProjectSession.open(store, id, 'Route cost basis', doc);
  const routes = await Promise.all([mgoRouteReferenceId, mgoDolomiteRouteReferenceId].map(route => sealMgoLiteratureRouteReference(hash, route)));
  await session.appendAuthoredRecords(session.state.project.revision, routes);
  const phase = await planMgoPhaseFormObservationAppend(session.document.authoredRecords, id, routes[0], hash);
  await session.appendAuthoredRecords(session.state.project.revision, [phase.record]);
  const savePrice = referenceId => saveMgoEiaIndustrialPriceReference({
    referenceId, renderedProjectId: id, renderedProjectRevision: session.state.project.revision,
    getState: () => session.state, getAuthoredRecords: () => session.document.authoredRecords,
    appendAuthoredRecords: (revision, records) => session.appendAuthoredRecords(revision, records),
    refreshReadback: async () => (await resolveMgoEiaIndustrialPriceReferences(session.document.authoredRecords, id, economicContracts, hash)).references,
    contracts: economicContracts, hashText: hash, ensureActive: () => {},
  });
  const prices = [(await savePrice(mgoEiaIndustrialPriceReferenceId)).reference,
    (await savePrice(mgoEiaMassachusettsPriceReferenceId)).reference];
  const cases = createBlankMgoCostScenarioCases().map((scenario, i) => {
    const basis = {
      routeScope: assumed(i ? 'Dolomite ore to MgO powder; hypothetical scale' : 'Batch II fraction II purification to MgO powder; hypothetical scale'),
      batchInputMaterial: assumed(i ? 'Teioualt dolomite ore' : 'Commercial MgO'),
      batchInputQuantity: assumed(i ? '200' : '100'), batchInputUnit: assumed('kg'),
      productForm: assumed('MgO powder'), productGrade: assumed('Hypothetical grade G'),
      qualityBasis: assumed('Hypothetical common acceptance specification Q'),
      scaleBasis: assumed(i ? '200 kg feed per hypothetical batch' : '100 kg feed per hypothetical batch'),
      utilizationBasis: assumed('Hypothetical 50% utilization'),
      yieldBasis: assumed(i ? '20 kg accepted powder per 200 kg feed assumed' : '10 kg accepted powder per 100 kg feed assumed'),
      energyBasis: assumed('1000 kWh per batch assumed at base'),
      annualOutput: { status: 'user-assumption', quantity: i ? '2000' : '1000', unit: 'kg/year', rationale: 'Hypothetical accepted output, 100 batches per year.' },
    };
    const costs = structuredClone(scenario.costs);
    ['input-materials', 'reagents-consumables', 'equipment', 'labor', 'utilities-waste', 'quality-control'].forEach((category, j) => {
      const base = (j + i + 1) * 10;
      for (const [variant, amount] of [['low', base / 2], ['base', base], ['high', base * 1.5]]) costs[category][variant] = assumed(String(amount));
    });
    return { id: scenario.id, routeReference: ref(routes[i]),
      equipmentCapitalAllocationBasis: assumed('Illustrative equipment allocation per declared batch; included once in equipment.'),
      scenario: { ...scenario, label: i ? 'Dolomite hypothetical scale' : 'Batch II hypothetical scale',
        assumptionsNote: 'Source powder descriptions only. All scales, grade, acceptance, costs and performance are hypothetical.',
        basis, costs, assumedAcceptedOutputKg: assumed(i ? '20' : '10') },
      energyBenchmarkUse: { sourceReference: ref(prices[i]),
        currencyMapping: { status: 'user-assumption', targetCurrency: 'USD', sourceCentsPerCurrencyUnit: '100', rationale: 'USD cents conversion.' },
        periodApplicability: assumed('2025 annual average applied hypothetically to this dated scenario.'),
        locationApplicability: assumed('National or Massachusetts average applied hypothetically to Massachusetts.'),
        assumedEnergyKwh: Object.fromEntries([['low', '500'], ['base', '1000'], ['high', '1500']].map(([variant, quantity]) =>
          [variant, { status: 'user-assumption', quantity, unit: 'kWh', rationale: 'Hypothetical batch energy.' }])) } };
  });
  const input = { projectId: id, currency: 'USD', priceDate: '2025-12-31', location: 'Massachusetts, US',
    rationale: 'Illustrative scale scenarios. Source figures are not measured costs, tariffs, or accepted yields.', cases };
  const arithmetic = new FinancialArithmetic();
  const plan = await planVerifiedMgoRouteCostScenarioComparisonAppend(session.document.authoredRecords, id, input, arithmetic, hash, economicContracts);
  assert.equal(plan.created, true);
  const sealed = await sealMgoRouteCostScenarioComparison(input, plan.record.version, arithmetic, hash);
  await session.appendAuthoredRecords(session.state.project.revision, [sealed]);
  const reopened = await WorkbenchProjectSession.open(store, id, 'Unused', doc);
  const verified = await verifyMgoRouteCostScenarioComparisonHistory(reopened.document.authoredRecords, id, arithmetic, hash, economicContracts);
  assert.equal(verified.valid, true);
  assert.equal(verified.comparisons.length, 1);
  const observations = await resolveMgoPhaseFormObservations(reopened.document.authoredRecords, id, verified.routes, hash);
  assert.equal(observations.observations.length, 1);
  assert.equal(observations.observations[0].route.bindingSHA256, routes[0].bindingSHA256);
  assert.equal(observations.observations[0].observation.phase.label, 'periclase');
  assert.equal(observations.observations[0].observation.admission.acceptedYieldOrGrade, 'not-established');
  assert.equal(verified.routes[1].route.oxideOutput.sourceFormLabel, 'powder');
  assert.equal(verified.routes[1].route.oxideOutput.acceptedMass, null);
  assert.equal(verified.routes[0].route.oxideOutput.recoveredMass, null);
  assert.deepEqual(verified.comparisons[0].cases.map(item => item.routeReference), routes.map(ref));
  assert.deepEqual(verified.comparisons[0].cases.map(item => item.scenario.basis.productForm.value), ['MgO powder', 'MgO powder']);
  const summary = verified.summaries[0].summary;
  assert.equal(summary.storedCostTotal, null);
  assert.equal(summary.storedCostPerAcceptedKg, null);
  assert.equal(summary.financiallyRankable, false);
  const projections = summary.conditionalEnergyCostProjections;
  const base = projections.find(item => item.variant === 'base');
  assert.equal(base.status, 'per-user-assumed-output-kg');
  assert.deepEqual(base.cases.map(item => [item.sourceDerivedEnergy, item.enteredNonEnergy, item.conditionalBatchAmount, item.comparisonAmount]),
    [['85.1', '210', '295.1', '29.51'], ['190.4', '270', '460.4', '23.02']]);
  assert.equal(base.differenceBMinusA, '-6.49');
  assert.deepEqual(projections.map(item => item.differenceBMinusA), ['-3.245', '-6.49', '-9.735']);
  assert.ok(arithmetic.operations > 0);
  const again = await planVerifiedMgoRouteCostScenarioComparisonAppend(reopened.document.authoredRecords, id, input, arithmetic, hash, economicContracts);
  assert.equal(again.created, false);
});
