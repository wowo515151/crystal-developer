import { validateOwnedProvenance } from '../../packages/projects/src/owned-project-contracts.ts';
import { FinancialArithmetic } from '../../packages/economics/src/decimal.ts';
import { saveMgoEiaIndustrialPriceReference } from '../../apps/headless/src/mgo-eia-reference-save.ts';
import { createBlankMgoCostScenarioCases, mgoEiaIndustrialPriceReferenceId, mgoEiaMassachusettsPriceReferenceId,
  mgoRouteReferenceId, mgoDolomiteRouteReferenceId, planVerifiedMgoRouteCostScenarioComparisonAppend,
  resolveMgoEiaIndustrialPriceReferences, sealMgoLiteratureRouteReference, sealMgoRouteCostScenarioComparison,
  verifyMgoEiaIndustrialPriceReference,
  verifyMgoRouteCostScenarioComparisonHistory } from '../../packages/data/src/mgo-process-reference.ts';

export const economicContracts = Object.freeze({ validateProvenance: validateOwnedProvenance });
function check(condition, message) { if (!condition) throw new Error(message); }
const reference = value => ({ id: value.id, bindingSHA256: value.bindingSHA256 });
const assumption = value => ({ status: 'user-assumption', value, rationale: 'Synthetic applicability for this test only.' });
function energyUse(value) {
  return { sourceReference: reference(value),
    currencyMapping: { status: 'user-assumption', targetCurrency: 'USD', sourceCentsPerCurrencyUnit: '100', rationale: 'Synthetic unit mapping.' },
    periodApplicability: assumption('Hypothetical use of the 2025 annual average.'),
    locationApplicability: assumption('Hypothetical application to the synthetic location.'),
    assumedEnergyKwh: Object.fromEntries(['low', 'base', 'high'].map((key, i) => [key,
      { status: 'user-assumption', quantity: ['500', '1000', '1500'][i], unit: 'kWh', rationale: 'Synthetic energy assumption.' }])) };
}
function completeScenario(scenario, index) {
  const basis = Object.fromEntries(Object.entries(scenario.basis).map(([key, value]) => [key,
    key === 'annualOutput' ? { status: 'one-off', rationale: 'Synthetic one-off study.' } :
      assumption(key === 'batchInputQuantity' ? '1' : key === 'routeScope' ? 'Synthetic route ' + index : 'Synthetic ' + key)]));
  const categories = ['input-materials', 'reagents-consumables', 'equipment', 'labor', 'utilities-waste', 'quality-control'];
  const costs = structuredClone(scenario.costs);
  categories.forEach((category, categoryIndex) => {
    for (const variant of ['low', 'base', 'high']) costs[category][variant] = assumption(String((categoryIndex + index + 1) * 10));
  });
  return { ...scenario, basis, costs, assumedAcceptedOutputKg: assumption(index === 0 ? '10' : '20') };
}
function inputFor(projectId, routes, prices) {
  return { projectId, currency: 'USD', priceDate: '2025-12-31', location: 'Synthetic scenario location',
    rationale: 'Conditional accounting test; no measured process or actual tariff is asserted.',
    cases: createBlankMgoCostScenarioCases().map((scenario, i) => ({ id: scenario.id, scenario: completeScenario(scenario, i),
      routeReference: reference(routes[i]), equipmentCapitalAllocationBasis: assumption('Synthetic capital allocation per declared batch.'),
      energyBenchmarkUse: energyUse(prices[i]) })) };
}
export async function prepareCostProject(session, hashText) {
  const projectId = session.state.project.id, arithmetic = new FinancialArithmetic();
  const savePrice = referenceId => saveMgoEiaIndustrialPriceReference({
    referenceId, renderedProjectId: projectId, renderedProjectRevision: session.state.project.revision,
    getState: () => session.state, getAuthoredRecords: () => session.document.authoredRecords,
    appendAuthoredRecords: (revision, records) => session.appendAuthoredRecords(revision, records),
    refreshReadback: async () => (await resolveMgoEiaIndustrialPriceReferences(
      session.document.authoredRecords, projectId, economicContracts, hashText)).references,
    contracts: economicContracts, hashText, ensureActive: () => {},
  });
  const national = (await savePrice(mgoEiaIndustrialPriceReferenceId)).reference;
  const state = (await savePrice(mgoEiaMassachusettsPriceReferenceId)).reference;
  check(!(await savePrice(mgoEiaMassachusettsPriceReferenceId)).created, 'Duplicate price was appended');
  const routes = await Promise.all([mgoRouteReferenceId, mgoDolomiteRouteReferenceId].map(id => sealMgoLiteratureRouteReference(hashText, id)));
  await session.appendAuthoredRecords(session.state.project.revision, routes);
  const input = inputFor(projectId, routes, [national, state]);
  const plan = await planVerifiedMgoRouteCostScenarioComparisonAppend(session.document.authoredRecords,
    projectId, input, arithmetic, hashText, economicContracts);
  check(plan.created, 'Expected a new comparison');
  const sealed = await sealMgoRouteCostScenarioComparison(input, plan.record.version, arithmetic, hashText);
  await session.appendAuthoredRecords(session.state.project.revision, [sealed]);
  return readCostProject(session, hashText);
}
export async function readCostProject(session, hashText) {
  const projectId = session.state.project.id, arithmetic = new FinancialArithmetic();
  const verified = await verifyMgoRouteCostScenarioComparisonHistory(session.document.authoredRecords,
    projectId, arithmetic, hashText, economicContracts);
  check(verified.valid && verified.comparisons.length === 1 && verified.priceReferences.length === 2, 'Cost history failed verification');
  const summary = verified.summaries[0].summary;
  check(arithmetic.operations > 0, 'Native accounting did not run');
  const amounts = summary.sourceEnergyEstimates.map(item => item.variants.base.amount);
  check(amounts[0] === '85.1' && amounts[1] === '190.4', 'Conditional source amounts changed');
  check(!summary.financiallyRankable && summary.storedCostTotal === null, 'Unknown costs became a ranking');
  const projection = summary.conditionalEnergyCostProjections.find(item => item.variant === 'base');
  check(projection.status === 'per-user-assumed-output-kg', 'Expected conditional output basis');
  check(projection.cases[0].conditionalBatchAmount === '295.1' && projection.cases[1].conditionalBatchAmount === '460.4'
    && projection.cases[0].comparisonAmount === '29.51' && projection.cases[1].comparisonAmount === '23.02'
    && projection.differenceBMinusA === '-6.49', 'Conditional projection changed');
  const tampered = structuredClone(verified.priceReferences[1]);
  tampered.value = '19.05';
  check(!await verifyMgoEiaIndustrialPriceReference(tampered, economicContracts, hashText), 'Altered source value passed');
  return { projectId, revision: session.state.project.revision, amounts, projection, comparisonHash: verified.comparisons[0].bindingSHA256,
    priceHashes: verified.priceReferences.map(value => value.bindingSHA256), financiallyRankable: false,
    storedCostTotal: null, nativeAccounting: arithmetic.operations > 0 };
}
export async function costDocument(hashText, schemaHash) {
  const source = '// inert cost provenance test', inputs = { productSpec: { form: 'fixture' }, conditions: { temperature: null }, economics: {}, constraints: {} };
  return { source: { documentId: 'document:cost-provenance', revision: 1, source, hash: await hashText(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1', schemaHash, inputs, hash: await hashText(JSON.stringify(inputs)) },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
}
