import { deriveApplicationProductCostContext } from '../../packages/applications/src/product-form-cost-context.ts';
import { EconomicsEngine } from '../../packages/economics/src/evaluate.ts';
import type { DecimalConstructor } from '../../packages/economics/src/decimal.ts';
import type { FractionConstructor } from '../../packages/core/src/rational.ts';
import type { ReactionContracts } from '../../packages/core/src/reaction.ts';
import type { ProcessContracts } from '../../packages/core/src/process.ts';
import type { FlowOperation } from '../../packages/core/src/material-flow.ts';
import { speciesAmountBasis } from '../../packages/core/src/material-flow.ts';
import { costScenario, flowFixture, contextFixture, clone } from '../economics/fixtures.ts';
import { stock, water } from '../material-flow/fixtures.ts';
import { processEvidence } from '../process/fixtures.ts';
import type { SupportedProductMeasure } from '../../packages/applications/src/product-cost.ts';

type Check = (name: string, action: () => unknown | Promise<unknown>) => Promise<void>;
function assert(value: unknown): asserts value { if (!value) throw new Error('Expected assertion to pass'); }
function rejects(work: () => unknown): void { try { work(); } catch { return; } throw new Error('Expected rejection'); }
function productFlow(operation: FlowOperation['recipe']['steps'][number]['operation'], form: string) {
  const flow = flowFixture(), produced = flow.operations[0].outputs[0];
  flow.operations[0].recipe.steps[0].operation = operation;
  flow.operations[0].recipe.states.find(state => state.id === produced.stateId)!.form = { status: 'known', value: form };
  flow.targets[0].spec.form = { status: 'known', value: form };
  return flow;
}
function thermoelectricLegFlow(options: { cutting?: boolean; mixedStock?: boolean } = {}) {
  const flow = flowFixture(), operation = flow.operations[0], terminal = operation.outputs[0];
  const conversionStep = clone(operation.recipe.steps[0]), intermediate = clone(operation.recipe.states.find(state => state.id === terminal.stateId)!);
  const preform = clone(intermediate); preform.id = 'make:state:leg-preform'; preform.form = { status: 'known', value: 'thermoelectric-leg-preform' };
  const leg = clone(intermediate); leg.id = 'make:state:thermoelectric-leg'; leg.form = { status: 'known', value: 'thermoelectric-leg' };
  const densification = clone(conversionStep); densification.id = 'step:densification'; densification.operation = 'densification'; delete densification.reactionId;
  densification.inputs = [{ stateId: intermediate.id, amount: clone(conversionStep.outputs[0].amount) }];
  densification.outputs = [{ stateId: preform.id, amount: clone(conversionStep.outputs[0].amount) }];
  const cutting = clone(conversionStep); cutting.id = 'step:cutting'; cutting.operation = 'cutting'; delete cutting.reactionId;
  cutting.inputs = [{ stateId: preform.id, amount: clone(conversionStep.outputs[0].amount) }];
  cutting.outputs = [{ stateId: leg.id, amount: clone(conversionStep.outputs[0].amount) }];
  operation.recipe.states.push(preform, leg);
  operation.recipe.steps.push(densification);
  if (options.cutting !== false) operation.recipe.steps.push(cutting);
  operation.recipe.outputs = [options.cutting === false ? preform.id : leg.id];
  terminal.stateId = options.cutting === false ? preform.id : leg.id;
  flow.targets[0].spec.form = { status: 'known', value: options.cutting === false ? 'thermoelectric-leg-preform' : 'thermoelectric-leg' };
  if (options.mixedStock) {
    const unprocessedLot = clone(stock(water, '1')); unprocessedLot.state.form = { status: 'known', value: 'thermoelectric-leg' };
    flow.stocks.push(unprocessedLot);
    flow.targets[0].withdrawals = [
      { lotId: terminal.lotId, amount: { value: '1', unit: 'mol', basis: speciesAmountBasis(water) } },
      { lotId: unprocessedLot.id, amount: { value: '1', unit: 'mol', basis: speciesAmountBasis(water) } }
    ];
  }
  return flow;
}
export async function runProductFormCostContextChecks(input: {
  Decimal: DecimalConstructor; Fraction: FractionConstructor;
  contracts: ReactionContracts & Pick<ProcessContracts, 'validateProvenance'>; check: Check;
}): Promise<void> {
  const { Decimal, Fraction, contracts, check } = input, engine = new EconomicsEngine(Decimal, Fraction, contracts), scenario = costScenario();
  const knownMeasure = (value: string, unit: SupportedProductMeasure['unit']): SupportedProductMeasure => ({ value, unit,
    basis: 'accepted-target:target:water', context: {}, evidence: clone(processEvidence) });
  const evaluate = async (flow: ReturnType<typeof productFlow>) => engine.evaluate(scenario, flow, contextFixture(flow));
  const filmFlow = productFlow('growth', 'film'), filmEvaluation = await evaluate(filmFlow);
  const ceramicFlow = productFlow('densification', 'dense-ceramic'), ceramicEvaluation = await evaluate(ceramicFlow);
  const legEvaluation = await evaluate(thermoelectricLegFlow());

  await check('target-linked-film-growth-and-supported-measures-produce-accepted-area-cost', () => {
    const result = deriveApplicationProductCostContext({ profile: 'absorber-film', evaluation: filmEvaluation, targetId: 'target:water',
      density: knownMeasure('500', 'kg/m3'), thickness: knownMeasure('0.001', 'm') },
    { economics: engine, Decimal, processContracts: contracts });
    assert(result.status === 'known' && result.routeStatus === 'matched' && result.basis?.unit === 'CAD/m2');
    assert(result.routeOperationIds.length === 1 && result.candidatePropertyPairing === 'unavailable');
  });

  await check('dense-ceramic-piece-cost-requires-target-linked-densification-and-count', () => {
    const mass = deriveApplicationProductCostContext({ profile: 'densified-ceramic-mass', evaluation: ceramicEvaluation,
      targetId: 'target:water' }, { economics: engine, Decimal, processContracts: contracts });
    const result = deriveApplicationProductCostContext({ profile: 'densified-ceramic-piece', evaluation: ceramicEvaluation,
      targetId: 'target:water', count: knownMeasure('3', 'piece') }, { economics: engine, Decimal, processContracts: contracts });
    assert(result.status === 'known' && result.routeStatus === 'matched' && result.basis?.unit === 'CAD/piece');
    assert(mass.status === 'known' && mass.routeStatus === 'matched' && mass.basis?.unit === 'CAD/kg');
    assert(result.routeOperationIds.length === 1 && result.basis.productForm === 'dense-ceramic');
  });

  await check('matching-form-alone-does-not-prove-required-manufacturing-operation', async () => {
    const noGrowth = productFlow('chemical-conversion', 'film'), evaluation = await evaluate(noGrowth);
    const result = deriveApplicationProductCostContext({ profile: 'absorber-film', evaluation, targetId: 'target:water',
      density: knownMeasure('500', 'kg/m3'), thickness: knownMeasure('0.001', 'm') }, { economics: engine, Decimal, processContracts: contracts });
    assert(result.status === 'unknown' && result.basis === null && result.routeStatus === 'unknown');
    assert(result.reasons.includes('TARGET_LINKED_GROWTH_STEP_NOT_FOUND'));
    const wrongCeramicRoute = deriveApplicationProductCostContext({ profile: 'densified-ceramic-piece', evaluation: filmEvaluation,
      targetId: 'target:water', count: knownMeasure('3', 'piece') }, { economics: engine, Decimal, processContracts: contracts });
    assert(wrongCeramicRoute.status === 'unknown' && wrongCeramicRoute.reasons.includes('TARGET_LINKED_DENSIFICATION_STEP_NOT_FOUND'));
  });

  await check('missing-measure-or-unresolved-product-form-stays-unknown', async () => {
    const missingFilmMeasures = deriveApplicationProductCostContext({ profile: 'absorber-film', evaluation: filmEvaluation, targetId: 'target:water' },
      { economics: engine, Decimal, processContracts: contracts });
    assert(missingFilmMeasures.status === 'unknown' && missingFilmMeasures.routeStatus === 'matched');
    assert(missingFilmMeasures.basis?.reasons.includes('Independently supported density is missing'));
    const wrongFormFlow = productFlow('densification', 'powder'), wrongFormEvaluation = await evaluate(wrongFormFlow);
    const wrongForm = deriveApplicationProductCostContext({ profile: 'densified-ceramic-piece', evaluation: wrongFormEvaluation,
      targetId: 'target:water', count: knownMeasure('3', 'piece') }, { economics: engine, Decimal, processContracts: contracts });
    assert(wrongForm.status === 'unknown' && wrongForm.basis === null);
    assert(wrongForm.reasons.includes('DECLARED_TARGET_FORM_DOES_NOT_MATCH_APPLICATION_PRODUCT'));
  });

  await check('bounded-processed-leg-template-needs-densification-cutting-every-target-lot-and-count', async () => {
    const positive = deriveApplicationProductCostContext({ profile: 'processed-thermoelectric-leg', evaluation: legEvaluation,
      targetId: 'target:water', count: knownMeasure('3', 'piece') }, { economics: engine, Decimal, processContracts: contracts });
    assert(positive.status === 'known' && positive.routeStatus === 'matched' && positive.basis?.unit === 'CAD/piece');
    assert(positive.candidatePropertyPairing === 'unavailable' && positive.routeOperationIds.includes('make'));
    const missingCuttingEvaluation = await evaluate(thermoelectricLegFlow({ cutting: false }));
    const missingCutting = deriveApplicationProductCostContext({ profile: 'processed-thermoelectric-leg', evaluation: missingCuttingEvaluation,
      targetId: 'target:water', count: knownMeasure('3', 'piece') }, { economics: engine, Decimal, processContracts: contracts });
    assert(missingCutting.status === 'unknown' && missingCutting.reasons.includes('TARGET_LINKED_CUTTING_STEP_NOT_FOUND'));
    const mixedEvaluation = await evaluate(thermoelectricLegFlow({ mixedStock: true }));
    const mixed = deriveApplicationProductCostContext({ profile: 'processed-thermoelectric-leg', evaluation: mixedEvaluation,
      targetId: 'target:water', count: knownMeasure('3', 'piece') }, { economics: engine, Decimal, processContracts: contracts });
    assert(mixed.status === 'unknown' && mixed.reasons.includes('TARGET_WITHDRAWAL_HAS_NO_NATIVE_PRODUCER_ROUTE'));
    rejects(() => deriveApplicationProductCostContext({ profile: 'processed-thermoelectric-leg', evaluation: legEvaluation,
      targetId: 'target:water', count: knownMeasure('3', 'piece'), routeComplete: true }, { economics: engine, Decimal, processContracts: contracts }));
  });
}
