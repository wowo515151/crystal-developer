import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { ownedElementOrder, ownedProjectSchemaPins, ownedReactionContracts, validateOwnedComposition } from '../../packages/projects/src/owned-project-contracts.ts';
import { normalizeComposition } from '../../packages/core/src/composition.ts';
import { RationalArithmetic } from '../../packages/core/src/rational.ts';
import { EconomicsEngine } from '../../packages/economics/src/evaluate.ts';
import { costScenario, flowFixture, contextFixture, userEvidence, quote } from './fixtures.ts';
import { syntheticProvenance } from '../composition/fixtures.ts';
import { processEvidence } from '../process/fixtures.ts';

test('owned composition matches pinned schema vocabulary and rejects malformed fields', async () => {
  for (const name of ['Composition', 'Element', 'PositiveRational', 'Identifier', 'Provenance', 'SourceRef']) {
    const text = (await readFile(new URL('../../packages/contracts/schemas/v1/' + name + '.schema.json', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
    assert.equal(createHash('sha256').update(text).digest('hex'), ownedProjectSchemaPins[name], name);
    if (name === 'Element') assert.deepEqual([...ownedElementOrder], JSON.parse(text).enum);
  }
  const composition = { id: 'composition:test', kind: 'composition', formulaLabel: 'H',
    basis: 'nominal formula unit', basisStatus: 'exact', elements: [{ element: 'H', amount: '1' }], provenance: syntheticProvenance };
  assert.equal(validateOwnedComposition(composition), true);
  for (const change of [
    { id: 'invalid/id' }, { kind: 'other' }, { formulaLabel: '' }, { basis: '' }, { basisStatus: 'measured' },
    { elements: [] }, { elements: [{ element: 'Xx', amount: '1' }] },
    { elements: [{ element: 'H', amount: '0' }] }, { elements: [{ element: 'H', amount: '1.5' }] },
    { elements: [{ element: 'H', amount: '1/0' }] }, { elements: [{ element: 'H', amount: '1'.repeat(41) }] },
    { elements: [{ element: 'H', amount: '1', extra: true }] }, { provenance: { ...syntheticProvenance, review: 'invented' } },
    { extra: true },
  ]) assert.equal(validateOwnedComposition({ ...composition, ...change }), false, JSON.stringify(change));
  const { basis: _basis, ...missing } = composition;
  assert.equal(validateOwnedComposition(missing), false);
  assert.equal(validateOwnedComposition({ ...composition, formulaLabel: '😀'.repeat(256),
    elements: [{ element: 'Og', amount: '9'.repeat(40) + '/' + '9'.repeat(40) }] }), true);
  assert.equal(validateOwnedComposition({ ...composition, formulaLabel: '😀'.repeat(257) }), false);
  assert.equal(validateOwnedComposition({ ...composition, elements: Array(119).fill(composition.elements[0]) }), false);
  const duplicate = { ...composition, elements: [...composition.elements, ...composition.elements] };
  assert.equal(validateOwnedComposition(duplicate), true);
  assert.throws(() => normalizeComposition(duplicate, ownedReactionContracts, new RationalArithmetic()), /duplicate/);
  const reduced = normalizeComposition({ ...composition, elements: [{ element: 'O', amount: '2/4' }, { element: 'H', amount: '1' }] },
    ownedReactionContracts, new RationalArithmetic());
  assert.deepEqual(reduced.elements, [{ element: 'H', amount: '1' }, { element: 'O', amount: '1/2' }]);
});

test('synthetic consumed value, minimum-order cash, inventory and owned stock remain distinct', async () => {
  const engine = new EconomicsEngine(ownedReactionContracts), flow = flowFixture();
  const result = await engine.evaluate(costScenario(), flow, contextFixture(flow));
  // H2 2*2 + O2 1*3; purchase H2 5*2 + O2 1*3; equipment 1, labor 2, overhead 10.
  assert.equal(result.consumedMaterialValue.value, '7');
  assert.equal(result.purchaseCashOutlay.value, '13');
  assert.equal(result.remainingInventoryValue.value, '6');
  assert.equal(result.batchCost.value, '20');
  assert.equal(result.acceptedMassKg.value, '0.036');
  assert.equal(result.materials[0].orderGross, '5');
  assert.equal(result.materials[0].unusedGross, '3');
  flow.stocks[0].origin = 'stock';
  const owned = await engine.evaluate(costScenario(), flow, contextFixture(flow));
  assert.equal(owned.consumedMaterialValue.value, '7');
  assert.equal(owned.purchaseCashOutlay.value, '3');
  assert.equal(owned.batchCost.value, '20');
});

test('unused owned lot retains inventory valuation without charging the selected study', async () => {
  const engine = new EconomicsEngine(ownedReactionContracts), flow = flowFixture(), scenario = costScenario();
  const idle = structuredClone(flow.stocks[0]); idle.id = 'stock:idle-h2'; idle.origin = 'stock'; flow.stocks.push(idle);
  const price = { ...structuredClone(scenario.stockPrices[0]), stockId: idle.id,
    replacement: { ...structuredClone(scenario.stockPrices[0].replacement), value: '7' } };
  scenario.stockPrices.push(price);
  const context = contextFixture(flow), valued = await engine.evaluate(scenario, flow, context);
  // Ten unused owned mol at 7 each plus the 6 of purchased surplus.
  assert.equal(valued.remainingInventoryValue.value, '76');
  assert.equal(valued.consumedMaterialValue.value, '7');
  assert.equal(valued.purchaseCashOutlay.value, '13'); assert.equal(valued.batchCost.value, '20');
  assert.deepEqual(valued.materials.find(row => row.stockId === idle.id), {
    stockId: idle.id, origin: 'stock', unit: 'mol', basis: price.quantityBasis,
    consumedGross: '0', orderGross: '0', unusedGross: '10', valuationPolicy: 'replacement',
    consumedValue: '0', cashOutlay: '0', unusedPolicy: 'carry-recoverable',
  });
  price.replacement = { status: 'unknown', reasons: ['No valuation for idle lot'] };
  const unknown = await engine.evaluate(scenario, flow, context);
  assert.equal(unknown.remainingInventoryValue.status, 'unknown');
  assert.equal(unknown.batchCost.value, '20'); assert.equal(unknown.financiallyRankable, true);
  price.replacement = { ...structuredClone(scenario.stockPrices[0].replacement), currency: 'USD' };
  const noFx = await engine.evaluate(scenario, flow, context);
  assert.equal(noFx.remainingInventoryValue.status, 'unknown'); assert.equal(noFx.batchCost.value, '20');
  price.valuation = 'historical';
  const historical = await engine.evaluate(scenario, flow, context);
  assert.equal(historical.remainingInventoryValue.value, '16');
});

test('legacy mol-active-equivalent offers retain gross pricing and separately apply assay', async () => {
  const engine = new EconomicsEngine(ownedReactionContracts), flow = flowFixture(), scenario = costScenario();
  const idle = structuredClone(flow.stocks[0]); idle.id = 'stock:idle-assayed'; idle.origin = 'stock';
  idle.offered.value = '5'; idle.state.purity.value = '0.8'; flow.stocks.push(idle);
  const price = { ...structuredClone(scenario.stockPrices[0]), stockId: idle.id };
  price.replacement.value = '7'; scenario.stockPrices.push(price);
  const context = contextFixture(flow), result = await engine.evaluate(scenario, flow, context);
  // Protocol: 5 gross formula-equivalent offered × 0.8 = 4 active mol.
  assert.equal(result.flow.lots.find(lot => lot.id === idle.id).available.value, '4');
  assert.equal(result.materials.find(row => row.stockId === idle.id).unusedGross, '5');
  assert.equal(result.remainingInventoryValue.value, '41'); // 5 × 7 + 6 purchased surplus
  assert.equal(result.batchCost.value, '20'); assert.equal(result.purchaseCashOutlay.value, '13');
  idle.state.purity = { status: 'unknown', reasons: ['Assay unavailable'] };
  const unknownAssay = await engine.evaluate(scenario, flow, context);
  assert.equal(unknownAssay.flow.lots.find(lot => lot.id === idle.id).available, null);
  assert.equal(unknownAssay.remainingInventoryValue.value, '41'); // Gross offer needs no assay conversion.
  assert.equal(unknownAssay.batchCost.value, '20');
  price.unit = 'kg'; price.replacement.value = '700';
  const massPriced = await engine.evaluate(scenario, flow, context);
  // Five gross formula equivalents × 0.002 kg/mol × 700/kg, plus 6 surplus.
  assert.equal(massPriced.remainingInventoryValue.value, '13');
  const missingMass = { ...context, molarMasses: context.molarMasses.filter(model => model.speciesId !== 'h2') };
  const noMass = await engine.evaluate(scenario, flow, missingMass);
  assert.equal(noMass.remainingInventoryValue.status, 'unknown'); assert.equal(noMass.batchCost.value, '20');
});

test('missing price and energy remain unknown and equipment inclusions are charged once', async () => {
  const engine = new EconomicsEngine(ownedReactionContracts), flow = flowFixture(), context = contextFixture(flow);
  const missingPrice = costScenario();
  missingPrice.stockPrices[0].replacement = { status: 'unknown', reasons: ['No synthetic price declared'] };
  const price = await engine.evaluate(missingPrice, flow, context);
  assert.equal(price.batchCost.status, 'unknown');
  assert.equal(price.financiallyRankable, false);
  const noEnergy = flowFixture();
  noEnergy.operations[0].recipe.steps[0].resources = [{ id: 'resource:power', kind: 'energy',
    amount: { status: 'unknown', reasons: ['No operating model'] }, evidence: structuredClone(noEnergy.operations[0].recipe.evidence) }];
  const energy = await engine.evaluate(costScenario(), noEnergy, contextFixture(noEnergy));
  assert.equal(energy.batchCost.status, 'unknown');
  assert.ok(energy.missing.some(reason => reason.includes('resource-unpriced')));
  const included = costScenario(), equipment = included.categories.find(item => item.category === 'equipment');
  equipment.rates[0].quote.value = '0.3';
  equipment.rates[0].includes = ['labor'];
  const labor = included.categories.find(item => item.category === 'labor');
  labor.status = 'included'; labor.rateIds = ['rate:equipment']; labor.evidence = userEvidence; delete labor.rates;
  const result = await engine.evaluate(included, flow, context);
  assert.equal(result.batchCost.value, '20');
  assert.equal(result.categories.find(item => item.category === 'equipment').cost, '3');
  assert.equal(result.categories.find(item => item.category === 'labor').state, 'included-in-equipment');
  const duplicate = structuredClone(included);
  duplicate.categories[duplicate.categories.findIndex(item => item.category === 'labor')] =
    costScenario().categories.find(item => item.category === 'labor');
  await assert.rejects(() => engine.evaluate(duplicate, flow, context), /double charged|inclusion/);
});

test('conversion, assay and scale renew actual flow and capacity checks', async () => {
  const engine = new EconomicsEngine(ownedReactionContracts), flow = flowFixture(), context = contextFixture(flow);
  const conversion = await engine.vary(costScenario(), flow, context,
    { id: 'scenario:yield', kind: 'conversion', operationId: 'make', value: '0.5' });
  assert.equal(conversion.projectedFlow.operations[0].extent.value, '2');
  assert.equal(conversion.consumedMaterialValue.value, '14');
  assert.equal(conversion.batchCost.value, '29');
  assert.equal(conversion.acceptedMassKg.value, '0.036');
  assert.equal(conversion.financiallyRankable, false);
  const assay = await engine.vary(costScenario(), flow, context,
    { id: 'scenario:assay', kind: 'assay', stockId: 'stock:h2', value: '0.5' });
  assert.equal(assay.materials[0].consumedGross, '4');
  assert.equal(assay.consumedMaterialValue.value, '11');
  assert.ok(assay.flow.checks.balance.reasons.some(reason => reason.code === 'IMPURITY_COMPOSITION_UNKNOWN'));
  const scale = await engine.vary(costScenario(), flow, context, { id: 'scenario:scale', kind: 'scale', value: '2' });
  assert.equal(scale.acceptedMassKg.value, '0.072');
  assert.equal(scale.consumedMaterialValue.value, '14');
  assert.equal(scale.batchCost.value, '29');
  const constrained = structuredClone(context);
  constrained.equipment.value[0].capacity.value.upper.value = 4;
  const limited = await engine.vary(costScenario(), flow, constrained, { id: 'scenario:capacity', kind: 'scale', value: '2' });
  assert.equal(limited.financiallyRankable, false);
  assert.ok(limited.flow.checks.process.reasons.some(reason => reason.code === 'CAPACITY_EXCEEDED'));
});

test('resource tariffs convert explicit energy and amount units without changing their basis', async () => {
  const engine = new EconomicsEngine(ownedReactionContracts);
  const evaluate = async (kind, value, unit, tariffUnit, rate, basis = 'fixture:resource', tariffBasis = basis) => {
    const flow = flowFixture(), scenario = costScenario(), step = flow.operations[0].recipe.steps[0];
    step.resources.push({ id: 'resource:declared', kind, amount: { status: 'known', value: { value, unit, basis } }, evidence: structuredClone(processEvidence) });
    const category = kind === 'energy' ? 'energy' : 'consumables';
    const plan = scenario.categories.find(item => item.category === category);
    plan.status = 'rates'; delete plan.evidence;
    plan.rates = [{ id: 'rate:resource', operationId: 'make', quote: quote(rate),
      driver: { kind: 'resource', resourceId: 'resource:declared', unit: tariffUnit, basis: tariffBasis }, includes: [] }];
    return engine.evaluate(scenario, flow, contextFixture(flow));
  };
  // Exact SI eV=1.602176634e-19 J. 10^15 eV at 10^6 CAD/J.
  const joule = await evaluate('energy', 1e15, 'eV', 'J', '1000000');
  assert.equal(joule.categories.find(c => c.category === 'energy').cost, '160.2176634');
  assert.equal(joule.batchCost.value, '180.2176634');
  // 3.6e6 J per kWh; compare independent equivalent representations.
  const kwh = await evaluate('energy', 1e15, 'eV', 'kWh', '3600000000000');
  const inJ = await evaluate('energy', 0.0001602176634, 'J', 'kWh', '3600000000000');
  assert.equal(kwh.categories.find(c => c.category === 'energy').cost, '160.2176634');
  assert.equal(inJ.categories.find(c => c.category === 'energy').cost, '160.2176634');
  const mmol = await evaluate('consumable', 250, 'mmol', 'mol', '8');
  assert.equal(mmol.categories.find(c => c.category === 'consumables').cost, '2');
  assert.equal(mmol.batchCost.value, '22');
  const incompatible = await evaluate('consumable', 250, 'mmol', 'kg', '8');
  assert.equal(incompatible.batchCost.status, 'unknown');
  assert.ok(incompatible.missing.some(reason => reason.includes('unsupported-resource-unit-conversion')));
  const wrongBasis = await evaluate('consumable', 250, 'mmol', 'mol', '8', 'fixture:resource', 'fixture:other');
  assert.equal(wrongBasis.batchCost.status, 'unknown');
  assert.ok(wrongBasis.missing.some(reason => reason.includes('resource-basis-mismatch')));
  const small = await evaluate('energy', 1e-80, 'eV', 'J', '1');
  assert.equal(small.categories.find(c => c.category === 'energy').cost, '0.' + '0'.repeat(98) + '1602176634');
  const zero = await evaluate('energy', 0, 'eV', 'J', '1');
  assert.equal(zero.categories.find(c => c.category === 'energy').cost, '0');
  await assert.rejects(() => evaluate('energy', 1e-82, 'eV', 'J', '1'), { code: 'RESOURCE_LIMIT' });
});

test('pooled accepted cost requires the same declared product quality while preserving batch spending', async () => {
  const engine = new EconomicsEngine(ownedReactionContracts);
  const fixture = () => {
    const flow = flowFixture(), scenario = costScenario(), first = flow.targets[0], second = structuredClone(first);
    first.spec.acceptedQuantity.value.value = 0.5; first.withdrawals[0].amount.value = '0.5';
    second.id = 'target:water-second'; second.spec.id = 'spec:water-second';
    second.spec.acceptedQuantity.value.value = 1.5; second.withdrawals[0].amount.value = '1.5';
    flow.targets.push(second); scenario.acceptedTargetIds.push(second.id);
    const output = flow.operations[0].recipe.states.find(state => state.id === flow.operations[0].outputs[0].stateId);
    output.propertyConditions = { temperature: { value: 300, unit: 'K' } };
    const length = { axis: 'length', range: {
      lower: { value: 1, unit: 'm', basis: 'fixture:length' }, upper: { value: 2, unit: 'm', basis: 'fixture:length' },
    } };
    const width = { axis: 'width', range: {
      lower: { value: 1, unit: 'm', basis: 'fixture:width' }, upper: { value: 2, unit: 'm', basis: 'fixture:width' },
    } };
    output.dimensions = { status: 'known', value: [length, width] };
    return { flow, scenario, second };
  };
  const same = fixture(), original = JSON.stringify(same.flow);
  const pooled = await engine.evaluate(same.scenario, same.flow, contextFixture(same.flow));
  assert.equal(pooled.batchCost.value, '20'); assert.equal(pooled.acceptedMassKg.value, '0.036');
  assert.equal(pooled.costPerKgAccepted.status, 'known');
  assert.deepEqual(pooled.flow.targets.map(t => t.acceptedMass.value), ['9/1000', '27/1000']);
  assert.equal(JSON.stringify(same.flow), original);
  const ordered = fixture(), dims = ordered.flow.operations[0].recipe.states.find(s => s.id === ordered.flow.operations[0].outputs[0].stateId).dimensions.value;
  ordered.flow.targets[0].spec.dimensions = structuredClone(dims);
  ordered.second.spec.dimensions = structuredClone(dims).reverse();
  ordered.second.spec.minimumPurity = '1.0';
  assert.equal((await engine.evaluate(ordered.scenario, ordered.flow, contextFixture(ordered.flow))).acceptedMassKg.value, '0.036');
  const noMass = fixture(), incompleteContext = contextFixture(noMass.flow);
  incompleteContext.molarMasses = incompleteContext.molarMasses.filter(model => model.speciesId !== 'water');
  const unquantified = await engine.evaluate(noMass.scenario, noMass.flow, incompleteContext);
  assert.equal(unquantified.batchCost.value, '20'); assert.equal(unquantified.acceptedMassKg.status, 'unknown');
  assert.equal(unquantified.costPerKgAccepted.status, 'unknown'); assert.equal(unquantified.financiallyRankable, false);
  assert.ok(unquantified.missing.some(reason => reason.endsWith(':accepted-mass-unknown')));
  for (const change of [
    spec => { spec.minimumPurity = '0.99'; },
    spec => { spec.propertyConditions = { temperature: { value: 300, unit: 'K' } }; },
    spec => { spec.dimensions = [{ axis: 'length', range: { lower: { value: 0.5, unit: 'm', basis: 'fixture:length' }, upper: { value: 3, unit: 'm', basis: 'fixture:length' } } }]; },
  ]) {
    const f = fixture(); change(f.second.spec);
    const result = await engine.evaluate(f.scenario, f.flow, contextFixture(f.flow));
    assert.equal(result.batchCost.status, 'known'); assert.equal(result.batchCost.value, '20');
    assert.equal(result.acceptedMassKg.status, 'unknown'); assert.equal(result.costPerKgAccepted.status, 'unknown');
    assert.equal(result.financiallyRankable, false); assert.ok(result.missing.includes('accepted-products-incompatible-basis'));
    assert.deepEqual(result.flow.targets.map(t => t.acceptedMass.value), ['9/1000', '27/1000']);
    assert.ok(result.flow.targets.every(t => Object.values(t.checks).every(c => c.status === 'pass')));
  }
});
