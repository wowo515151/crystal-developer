import type { PlanningAuditServices } from '../../packages/data/src/planning-reference-audit.ts';
import { buildPlanningReferenceInputs, runPlanningReferenceAudit } from '../../packages/data/src/planning-reference-audit.ts';
import { buildPropertyReference, readPropertyReference } from '../../packages/data/src/property-reference.ts';
import { buildLiteratureDataset, type AdoptedLiteraturePin } from '../../packages/data/src/literature-reference.ts';
import { assessPropertyApplicability, convertQuantity } from '../../packages/core/src/properties.ts';
import { evaluateMaterialFlow } from '../../packages/core/src/material-flow.ts';
import { validateReaction } from '../../packages/core/src/reaction.ts';
import { FinancialArithmetic } from '../../packages/economics/src/decimal.ts';
import type { DeepMutable } from '../../packages/economics/src/scenario.ts';
import adopted from '../../reference-pipeline/adopted-pins.json' with { type: 'json' };
import hpAdopted from '../../literature-pipeline/adopted-pin.json' with { type: 'json' };
import assumptions from '../../reference-pipeline/planning-assumptions.json' with { type: 'json' };

function check(value: unknown): asserts value { if (!value) throw new Error('REFERENCE_FIXTURE_ASSERTION'); }
function equal(actual: unknown, expected: unknown): void { check(JSON.stringify(actual) === JSON.stringify(expected)); }
function rejects(action: () => unknown): void {
  let rejected = false;
  try { action(); } catch { rejected = true; }
  check(rejected);
}
function clone<T>(value: T): DeepMutable<T> { return JSON.parse(JSON.stringify(value)) as DeepMutable<T>; }

/** Observations are fixed case names and pass state only. Full native objects remain in process memory. */
export async function runReferenceExtensionCases(
  services: PlanningAuditServices,
  observe: (row: { name: string; state: 'passed' }) => void,
  checkpoint: (name: string) => void,
): Promise<{ caseCount: number; actualCostFlowEvaluations: number; sourceRecordCount: number }> {
  let count = 0;
  const test = async (name: string, action: () => void | Promise<void>) => {
    checkpoint(name); await action(); count++; observe({ name, state: 'passed' });
  };
  const hpPin: AdoptedLiteraturePin = { ...hpAdopted, schema: 1, state: 'adopted' };
  const dataset = buildLiteratureDataset(hpPin, services.contracts, services.createArithmetic);
  const source = dataset.recipes.find(record => record.sourceLabel === 'HP1');
  check(source);
  const money = new FinancialArithmetic(services.Decimal);
  const property = buildPropertyReference(adopted, services.contracts, services.createArithmetic);

  await test('historical-scalar-and-maximum-interval', () => {
    equal(property.property.unit, 'degC_IPTS1948');
    equal(property.property.value, { kind: 'scalar', value: { status: 'known', value: 2051 } });
    const uncertainty = property.property.uncertainty;
    check(uncertainty.kind === 'reported');
    equal([uncertainty.minus, uncertainty.plus, uncertainty.unit], [6, 6, 'delta_degC_IPTS1948']);
    check(uncertainty.description.includes('maximum') && uncertainty.description.includes('standard deviation unspecified'));
  });
  await test('aggregate-subject-without-invented-specimen-or-structure', () => {
    equal(property.property.subject, { kind: 'phase', id: property.phase.id });
    equal(property.phase.structureIds, []);
    equal(property.phase.compositionId, property.composition.id);
    equal(property.property.provenance.phaseMatch, 'unresolved');
    check(!Object.hasOwn(property, 'specimen'));
    equal(property.reported.subject.nativeSpecimenId, null);
  });
  await test('raw-pressure-and-qualified-conventional-derivation', () => {
    equal(property.pressureDerivation.input, { value: '6.5e-5', unit: 'Torr', qualifier: 'approximate' });
    equal(property.pressureDerivation.output.qualifier, 'derived-approximate');
    check(Math.abs(property.pressureDerivation.output.value - 0.00866595394736842) < 1e-15);
    equal(property.pressureDerivation.uncertainty, 'not-quantified');
    equal(property.reported.reported.container, 'tungsten');
    equal(property.reported.reported.temperatureScale, 'IPTS-1948');
    equal(property.property.conditions.pressure?.value, property.pressureDerivation.output.value);
  });
  await test('source-pins-rights-and-maximum-versus-precision-retained', () => {
    equal(property.source.snapshotHash, '50d1c008aa9666ca41e2a93aca5611f2a2a12c602d66da804f91b7690cf1f7a3');
    equal(property.source.doi, '10.6028/jres.071A.038');
    check(property.source.license.includes('NIST'));
    equal(property.reported.uncertainty.sourcePrecisionSeparately?.plusMinus, '1.5');
    equal(property.reported.uncertainty.standardDeviation, null);
  });
  await test('historical-modern-conversion-rejected-both-directions', () => {
    rejects(() => convertQuantity({ value: 2051, unit: 'degC_IPTS1948' }, 'K'));
    rejects(() => convertQuantity({ value: 2051, unit: 'degC' }, 'degC_IPTS1948'));
    rejects(() => convertQuantity({ value: 6, unit: 'delta_degC_IPTS1948' }, 'delta_K'));
    equal(convertQuantity({ value: 2051, unit: 'degC_IPTS1948' }, 'degC_IPTS1948'), { value: 2051, unit: 'degC_IPTS1948' });
  });
  await test('applicability-keeps-scale-and-phase-reasons', () => {
    const query = { subject: property.property.subject, propertyId: property.property.propertyId, unit: 'K', conditions: property.property.conditions };
    const decision = assessPropertyApplicability(property.property, query, services.contracts);
    equal(decision.status, 'unknown');
    check(decision.reasons.some(reason => reason.field === 'unit'));
    check(decision.reasons.some(reason => reason.field === 'evidence.phaseMatch'));
  });
  await test('other-container-or-pressure-does-not-inherit-property', () => {
    const decision = assessPropertyApplicability(property.property, {
      subject: property.property.subject, propertyId: property.property.propertyId, unit: property.property.unit,
      conditions: { measurementMethod: 'air; platinum; different method', pressure: { value: 101325, unit: 'Pa' } },
    }, services.contracts);
    equal(decision.status, 'unknown');
    check(decision.reasons.some(reason => reason.field === 'conditions.measurementMethod'));
    check(decision.reasons.some(reason => reason.field === 'conditions.pressure'));
  });
  await test('forged-nbs-pin-and-source-data-rejected', () => {
    const badPin = clone(adopted); badPin.sources[0].source.sha256 = 'f'.repeat(64);
    rejects(() => buildPropertyReference(badPin, services.contracts, services.createArithmetic));
    const bad = clone(property); bad.property.unit = 'degC';
    rejects(() => readPropertyReference(bad, adopted, services.contracts, services.createArithmetic));
    equal(readPropertyReference(property, adopted, services.contracts, services.createArithmetic).property.unit, 'degC_IPTS1948');
  });
  await test('property-json-accessors-cycles-and-bounds-rejected', () => {
    let calls = 0;
    const accessor = Object.defineProperty({}, 'source', { enumerable: true, get() { calls++; throw new Error('UNREACHABLE'); } });
    rejects(() => buildPropertyReference(accessor, services.contracts, services.createArithmetic)); equal(calls, 0);
    const cyclic: { self?: unknown } = {}; cyclic.self = cyclic;
    rejects(() => readPropertyReference(cyclic, adopted, services.contracts, services.createArithmetic));
    rejects(() => readPropertyReference({ text: 'x'.repeat(131073) }, adopted, services.contracts, services.createArithmetic));
  });
  await test('property-result-frozen-independent-of-caller-pin', () => {
    const pin = clone(adopted), result = buildPropertyReference(pin, services.contracts, services.createArithmetic);
    pin.sources[0].source.doi = '10.0/changed';
    equal(result.source.doi, '10.6028/jres.071A.038');
    check(Object.isFrozen(result) && Object.isFrozen(result.property.provenance.sources));
  });

  checkpoint('actual-native-nominal-flow-and-cost');
  const audit = await runPlanningReferenceAudit(source, hpPin, assumptions, services);
  await test('independent-decimal-literals', () => {
    equal(audit.independent, { nominalProductKg: '0.142264077', rawPurchaseCAD: '0.912840385' });
    equal(money.add(money.mul('0.040304', '10'), money.mul('0.101960077', '5')), '0.912840385');
  });
  await test('actual-reaction-and-formed-one-mole', () => {
    const operation = audit.inputs.flow.operations[0]; check(operation.reaction);
    equal(validateReaction(operation.reaction, services.contracts, services.createArithmetic()).status, 'nominal-exact');
    const formed = audit.nominalFlow.streams.filter(stream => stream.category === 'formed');
    equal(formed.length, 1); equal(formed[0].amount?.value, '1');
    check(formed[0].mass); equal(money.fromRational(formed[0].mass.value), '0.142264077');
    equal(audit.nominalFlow.checks.balance.status, 'pass');
    equal(audit.nominalFlow.checks.charge.status, 'pass');
    equal(audit.nominalFlow.checks.nominalMass.status, 'pass');
  });
  await test('native-nominal-mass-balance-independent-of-source-specimen', () => {
    equal(audit.nominalFlow.massBalances.length, 1);
    const mass = audit.nominalFlow.massBalances[0]; check(mass.chargedKg && mass.accountedKg);
    equal(money.fromRational(mass.chargedKg), '0.142264077');
    equal(money.fromRational(mass.accountedKg), '0.142264077'); equal(mass.residualKg, '0');
    equal(audit.inputs.source.record.reported, source.reported);
    check(JSON.stringify(source.reported).includes('19.35'));
  });
  await test('actual-cost-engine-raw-subtotal-and-cash-not-full-total', () => {
    equal(audit.cost.knownSubtotal, '0.912840385');
    equal(audit.cost.purchaseCashOutlay, { status: 'known', value: '0.912840385' });
    equal(audit.cost.consumedMaterialValue, { status: 'known', value: '0.912840385' });
    equal(audit.cost.batchCost.status, 'unknown');
    check(audit.cost.actualFlowEvaluations >= 2);
    equal(audit.cost.scenarioId, audit.inputs.scenario.id);
    for (const value of [audit.cost.sourceFlowHash, audit.cost.contextHash, audit.cost.projectedFlowHash, audit.cost.flowResultHash, audit.cost.outputHash]) check(/^[a-f0-9]{64}$/.test(value));
  });
  await test('all-fourteen-process-cost-categories-unknown', () => {
    equal(audit.inputs.scenario.categories.length, 14);
    check(audit.inputs.scenario.categories.every(category => category.status === 'unknown'));
    equal(audit.cost.categories.length, 14);
    check(audit.cost.categories.every(category => category.cost === null));
    check(audit.cost.missing.length >= 14);
  });
  await test('no-target-withdrawals-accepted-mass-or-financial-ranking', () => {
    equal(audit.inputs.flow.targets[0].withdrawals, []);
    equal(audit.nominalFlow.targets[0].acceptedMass, null);
    equal(audit.cost.acceptedMassKg.status, 'unknown'); equal(audit.cost.costPerKgAccepted.status, 'unknown');
    equal(audit.cost.financiallyRankable, false); check(audit.cost.completeness !== 'scenario_total');
    equal(audit.inputs.flow.targets[0].spec.acceptedQuantity.status, 'unknown');
  });
  await test('phase-form-capacity-time-and-quality-remain-unknown', () => {
    const step = audit.inputs.flow.operations[0].recipe.steps[0];
    equal(step.equipment.capacity.status, 'unknown'); equal(step.elapsedSeconds.status, 'unknown'); equal(step.activeLaborSeconds.status, 'unknown');
    for (const name of ['phase', 'form', 'capacity', 'productQuality', 'acceptedQuantity'] as const) equal(audit.inputs.assessment.checks[name].status, 'unknown');
    equal(step.fractions.purity.status, 'unknown'); equal(step.compatibility.status, 'assumed');
  });
  await test('assay-price-grade-packages-are-assumptions-with-separate-identities', () => {
    for (const stock of audit.inputs.flow.stocks) {
      check(stock.id.startsWith(assumptions.id) && stock.species.speciesId.startsWith(assumptions.id));
      check(stock.state.purity.status === 'known'); equal(stock.state.purity.evidence.status, 'assumption');
      equal(stock.state.purity.value, '1');
      equal(stock.state.grade, { status: 'known', value: 'assumed-nominal-formula-feed' });
    }
    for (const price of audit.inputs.scenario.stockPrices) {
      equal(price.minimumOrder, '0'); equal(price.unusedPolicy, 'carry-recoverable');
      check(price.purchase.status === 'known'); equal(price.purchase.evidence.kind, 'user-assumption');
    }
    equal(audit.inputs.context.molarMasses?.length, 3);
    check(audit.inputs.context.molarMasses?.every(model => model.kind === 'user-assumption' && model.uncertainty.status === 'not-quantified'));
  });
  await test('source-rebuild-and-pin-mutation-rejected', () => {
    const bad = clone(source); bad.sourceSnapshotSHA256 = 'a'.repeat(64);
    rejects(() => buildPlanningReferenceInputs(bad, hpPin, assumptions, services));
    const pin = clone(hpPin); pin.source.sha256 = 'b'.repeat(64);
    rejects(() => buildPlanningReferenceInputs(source, pin, assumptions, services));
    const alternate = dataset.recipes.find(record => record.sourceLabel === 'HP2'); check(alternate);
    rejects(() => buildPlanningReferenceInputs(alternate, hpPin, assumptions, services));
  });
  await test('assumption-document-mutation-and-unsupported-model-rejected', () => {
    const changed = clone(assumptions); changed.molarMasses[2].value = '0.2';
    rejects(() => buildPlanningReferenceInputs(source, hpPin, changed, services));
    // JSON cannot insert a new model into this finite profile.
    rejects(() => buildPlanningReferenceInputs(source, hpPin, { ...assumptions, model: 'implicit-atomic-weights' }, services));
  });
  await test('wrong-species-basis-and-negative-model-rejected-by-native-core', () => {
    const inputs = buildPlanningReferenceInputs(source, hpPin, assumptions, services);
    const flow = clone(inputs.flow); flow.operations[0].feeds[0].amount.basis = 'different-formula';
    rejects(() => evaluateMaterialFlow(flow, services.contracts, services.createArithmetic(), inputs.context));
    const models = clone(inputs.context.molarMasses ?? []); models[0].value = '-1';
    rejects(() => evaluateMaterialFlow(inputs.flow, services.contracts, services.createArithmetic(), { ...inputs.context, molarMasses: models }));
  });
  await test('unknown-conditional-fractions-do-not-produce-known-output', async () => {
    const result = await runPlanningReferenceAudit(source, hpPin, assumptions, services, 'unknown-fractions');
    check(result.nominalFlow.streams.some(stream => stream.category === 'formed' && stream.amount === null));
    check(result.nominalFlow.massBalances.some(row => row.accountedKg === null));
    equal(result.cost.acceptedMassKg.status, 'unknown'); equal(result.cost.financiallyRankable, false);
  });
  await test('unknown-input-assay-does-not-become-unity-or-known-consumption', async () => {
    const result = await runPlanningReferenceAudit(source, hpPin, assumptions, services, 'unknown-assay');
    check(result.inputs.flow.stocks.every(stock => stock.state.purity.status === 'unknown'));
    equal(result.nominalFlow.checks.inventory.status, 'unknown');
    equal(result.cost.consumedMaterialValue.status, 'unknown'); equal(result.cost.financiallyRankable, false);
  });
  await test('missing-product-mass-model-preserves-amount-not-mass', async () => {
    const result = await runPlanningReferenceAudit(source, hpPin, assumptions, services, 'missing-product-mass-model');
    const formed = result.nominalFlow.streams.find(stream => stream.category === 'formed'); check(formed);
    equal(formed.amount?.value, '1'); equal(formed.mass, null);
    equal(result.nominalFlow.checks.nominalMass.status, 'unknown'); equal(result.cost.financiallyRankable, false);
  });
  await test('source-and-input-mutation-during-await-cannot-change-audit', async () => {
    const raw = clone(source), pin = clone(hpPin), suppliedAssumptions = clone(assumptions);
    const before = JSON.stringify(raw), pending = runPlanningReferenceAudit(raw, pin, suppliedAssumptions, services);
    raw.sourceSnapshotSHA256 = 'c'.repeat(64); pin.source.sha256 = 'd'.repeat(64); suppliedAssumptions.prices.items[0].value = '999';
    const result = await pending;
    equal(JSON.stringify(result.inputs.source.record), before);
    equal(result.cost.knownSubtotal, '0.912840385'); equal(result.inputs.assumptions.prices.items[0].value, '10');
    equal(JSON.stringify(source), JSON.stringify(dataset.recipes.find(record => record.sourceLabel === 'HP1')));
  });
  await test('audit-results-frozen-and-map-is-native', () => {
    check(audit.inputs.context.reactionRecords instanceof Map);
    check(Object.isFrozen(audit) && Object.isFrozen(audit.inputs.flow.stocks) && Object.isFrozen(audit.cost));
    equal(audit.inputs.source.recipe.steps[0].fractions.conversion.status, 'unknown');
    equal(audit.inputs.source.recipe.steps[0].elapsedSeconds.status, 'unknown');
  });
  return { caseCount: count, actualCostFlowEvaluations: audit.cost.actualFlowEvaluations, sourceRecordCount: dataset.recipes.length };
}
