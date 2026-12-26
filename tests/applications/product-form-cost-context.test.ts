import { deriveApplicationProductCostContext } from '../../packages/applications/src/product-form-cost-context.ts';
import { EconomicsEngine } from '../../packages/economics/src/evaluate.ts';
import type { DecimalConstructor } from '../../packages/economics/src/decimal.ts';
import type { FractionConstructor } from '../../packages/core/src/rational.ts';
import type { ReactionContracts } from '../../packages/core/src/reaction.ts';
import type { ProcessContracts } from '../../packages/core/src/process.ts';
import type { FlowOperation } from '../../packages/core/src/material-flow.ts';
import { speciesAmountBasis } from '../../packages/core/src/material-flow.ts';
import { costScenario, flowFixture, contextFixture, clone, userEvidence } from '../economics/fixtures.ts';
import { operation, stock, water } from '../material-flow/fixtures.ts';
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
// The composition and mass ledger is deliberately the same synthetic fixture
// as the other profiles. "Wafer" exercises target accounting, not real water processing.
function inspectedWaferFlow() {
  const flow = productFlow('growth', 'wafer');
  const output = flow.operations[0].outputs[0];
  const inspection = clone(operation('inspect', [water], [water]));
  inspection.recipe.steps[0].operation = 'quality-assessment';
  inspection.recipe.steps[0].equipment.classId = 'equipment:inspect';
  inspection.recipe.states.forEach(state => { state.form = { status: 'known', value: 'wafer' }; });
  inspection.feeds[0].lotId = output.lotId;
  inspection.feeds[0].amount.value = '2';
  inspection.extent.value = '2';
  flow.operations.push(inspection);
  flow.targets[0].withdrawals[0].lotId = inspection.outputs[0].lotId;
  return flow;
}
function thermoelectricLegFlow(options: { cutting?: boolean; mixedStock?: boolean; unrelatedCutting?: boolean } = {}) {
  const flow = flowFixture(), conversion = flow.operations[0], terminal = conversion.outputs[0];
  const conversionStep = clone(conversion.recipe.steps[0]), intermediate = clone(conversion.recipe.states.find(state => state.id === terminal.stateId)!);
  const preform = clone(intermediate); preform.id = 'densify:state:leg-preform'; preform.form = { status: 'known', value: 'thermoelectric-leg-preform' };
  const leg = clone(intermediate); leg.id = 'cut:state:thermoelectric-leg'; leg.form = { status: 'known', value: 'thermoelectric-leg' };
  const makeProcessingOperation = (id: string, kind: 'densification' | 'cutting', inputState: typeof intermediate, outputState: typeof intermediate,
    inputLotId: string, outputLotId: string, amount: string): typeof conversion => {
    const recipe = clone(conversion.recipe), step = clone(conversionStep), recipeId = 'recipe:' + id;
    recipe.id = recipeId; recipe.states = [clone(inputState), clone(outputState)]; recipe.inputs = [inputState.id]; recipe.outputs = [outputState.id];
    step.id = 'step:' + id; step.operation = kind; delete step.reactionId;
    const waterAmount = clone(conversionStep.outputs[0].amount);
    step.inputs = [{ stateId: inputState.id, amount: clone(waterAmount) }];
    step.outputs = [{ stateId: outputState.id, amount: waterAmount }];
    step.equipment.classId = 'equipment:' + id;
    if (step.batchLoad.status === 'known') step.batchLoad.value.basis = 'charged:' + recipeId;
    if (step.equipment.capacity.status === 'known') {
      step.equipment.capacity.value.lower.basis = 'charged:' + recipeId;
      step.equipment.capacity.value.upper.basis = 'charged:' + recipeId;
    }
    recipe.steps = [step];
    return { id, recipe, extent: { value: amount, unit: 'mol-reaction', basis: 'processing:' + recipeId },
      feeds: [{ stateId: inputState.id, lotId: inputLotId, amount: { value: amount, unit: 'mol', basis: speciesAmountBasis(water) } }],
      outputs: [{ stateId: outputState.id, lotId: outputLotId, disposition: 'inventory' }], unknownLosses: [] };
  };
  const densification = makeProcessingOperation('densify', 'densification', intermediate, preform, terminal.lotId, 'densify:lot:leg-preform', '2');
  const cutting = makeProcessingOperation('cut', 'cutting', preform, leg, densification.outputs[0].lotId, 'cut:lot:thermoelectric-leg', '2');
  flow.operations.push(densification);
  if (options.cutting !== false) flow.operations.push(cutting);
  const targetLotId = options.cutting === false ? densification.outputs[0].lotId : cutting.outputs[0].lotId;
  flow.targets[0].withdrawals = [{ lotId: targetLotId, amount: { value: '2', unit: 'mol', basis: speciesAmountBasis(water) } }];
  flow.targets[0].spec.form = { status: 'known', value: options.cutting === false ? 'thermoelectric-leg-preform' : 'thermoelectric-leg' };
  if (options.mixedStock) {
    const unprocessedLot = clone(stock(water, '1')); unprocessedLot.state.form = { status: 'known', value: 'thermoelectric-leg' };
    flow.stocks.push(unprocessedLot);
    flow.targets[0].withdrawals = [
      { lotId: targetLotId, amount: { value: '1', unit: 'mol', basis: speciesAmountBasis(water) } },
      { lotId: unprocessedLot.id, amount: { value: '1', unit: 'mol', basis: speciesAmountBasis(water) } }
    ];
  }
  if (options.cutting === false && options.unrelatedCutting) {
    const unrelatedPreform = clone(stock(water, '1')); unrelatedPreform.state.form = { status: 'known', value: 'thermoelectric-leg-preform' };
    flow.stocks.push(unrelatedPreform);
    const unrelatedOutput = clone(leg); unrelatedOutput.id = 'unrelated-cut:state:thermoelectric-leg';
    flow.operations.push(makeProcessingOperation('unrelated-cut', 'cutting', unrelatedPreform.state, unrelatedOutput,
      unrelatedPreform.id, 'unrelated-cut:lot:thermoelectric-leg', '1'));
    // Give the target the declared final form so this case isolates route ancestry,
    // rather than relying on the product-form mismatch to make it unknown.
    const targetPreformState = flow.operations.find(operation => operation.id === 'densify')!.recipe.states.find(state => state.id === preform.id)!;
    targetPreformState.form = { status: 'known', value: 'thermoelectric-leg' };
    flow.targets[0].spec.form = { status: 'known', value: 'thermoelectric-leg' };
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
  const evaluate = async (flow: ReturnType<typeof productFlow>) => {
    const scenarioForFlow = clone(scenario);
    for (const category of scenarioForFlow.categories) if (category.status === 'rates' && (category.category === 'equipment' || category.category === 'labor')) {
      const template = category.rates[0]; if (!template) throw new Error('Expected synthetic operation rate template');
      category.rates = flow.operations.map(operation => ({ ...clone(template), id: `rate:${category.category}:${operation.id}`, operationId: operation.id }));
    }
    scenarioForFlow.operatingModels = flow.operations.map(operation => ({ operationId: operation.id, elapsed: 'fixed-per-batch', labor: 'linear-with-extent', resources: [], evidence: clone(userEvidence) }));
    const baseContext = contextFixture(flow);
    const equipment = flow.operations.map(operation => ({ classId: operation.recipe.steps[0].equipment.classId,
      capacity: clone(operation.recipe.steps[0].equipment.capacity), atmospheres: { status: 'known' as const, value: ['synthetic'] }, evidence: clone(processEvidence) }));
    return engine.evaluate(scenarioForFlow, flow, { ...baseContext, equipment: { status: 'known', value: equipment } });
  };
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

  await check('dense-ceramic-piece-cost-requires-target-linked-densification-and-count', async () => {
    const mass = deriveApplicationProductCostContext({ profile: 'densified-ceramic-mass', evaluation: ceramicEvaluation,
      targetId: 'target:water' }, { economics: engine, Decimal, processContracts: contracts });
    const result = deriveApplicationProductCostContext({ profile: 'densified-ceramic-piece', evaluation: ceramicEvaluation,
      targetId: 'target:water', count: knownMeasure('3', 'piece') }, { economics: engine, Decimal, processContracts: contracts });
    assert(result.status === 'known' && result.routeStatus === 'matched' && result.basis?.unit === 'CAD/piece');
    assert(mass.status === 'known' && mass.routeStatus === 'matched' && mass.basis?.unit === 'CAD/kg');
    assert(result.routeOperationIds.length === 1 && result.basis.productForm === 'dense-ceramic');
    // Preserve the five hosted case names and exercise the second piece route
    // under the same economic service, currency, native issuance and provenance.
    const waferFlow = inspectedWaferFlow();
    const waferEvaluation = await evaluate(waferFlow);
    assert(waferEvaluation.batchCost.status === 'known' && waferEvaluation.financiallyRankable);
    const wafer = {
      lotId: waferFlow.targets[0].withdrawals[0].lotId, grade: 'fixture-grade',
      routeOperationIds: ['make', 'inspect'], priceDate: waferEvaluation.priceDate,
      evaluationId: waferEvaluation.id, inspectionRef: processEvidence.references[0],
      inspectedPieces: '1', acceptedPieces: '1', rejectedPieces: '0', openReworkPieces: '0'
    };
    const lotRequest = { profile: 'accepted-wafer' as const, evaluation: waferEvaluation, targetId: 'target:water',
      count: knownMeasure('1', 'piece'), wafer };
    const services = { economics: engine, Decimal, processContracts: contracts };
    const released = deriveApplicationProductCostContext(lotRequest, services);
    assert(released.status === 'known' && released.routeStatus === 'matched' && released.basis?.unit === 'CAD/piece');
    assert(released.basis.value === waferEvaluation.batchCost.value);
    assert(released.basis.costEvaluationId === waferEvaluation.id && released.candidatePropertyPairing === 'unavailable');
    for (const [change, reason] of [
      [{ lotId: waferFlow.operations[0].outputs[0].lotId }, 'WAFER_LOT_NOT_EXACTLY_TARGETED'],
      [{ routeOperationIds: ['make'] }, 'WAFER_ROUTE_IDENTITY_MISMATCH'],
      [{ acceptedPieces: '0', rejectedPieces: '1' }, 'WAFER_ALL_REJECTED_OR_ACCEPTED_LOT_UNKNOWN'],
      [{ openReworkPieces: '1' }, 'WAFER_UNCLOSED_REJECT_REWORK_OR_INVENTORY']
    ] as const) {
      const denied = deriveApplicationProductCostContext({ ...lotRequest, wafer: { ...wafer, ...change } }, services);
      assert(denied.status === 'unknown' && denied.basis === null && denied.reasons.includes(reason));
    }
    const zero = deriveApplicationProductCostContext({ ...lotRequest, count: knownMeasure('0', 'piece'),
      wafer: { ...wafer, acceptedPieces: '0', rejectedPieces: '1' } }, services);
    assert(zero.status === 'unknown' && zero.basis === null && zero.reasons.includes('WAFER_ALL_REJECTED_OR_ACCEPTED_LOT_UNKNOWN'));
    const absent = deriveApplicationProductCostContext({ profile: lotRequest.profile, evaluation: waferEvaluation,
      wafer, targetId: lotRequest.targetId }, services);
    assert(absent.status === 'unknown' && absent.basis === null && absent.reasons.includes('WAFER_ACCEPTED_PIECE_EVIDENCE_MISMATCH'));
    rejects(() => deriveApplicationProductCostContext({ ...lotRequest, evaluation: clone(waferEvaluation) }, services));
    rejects(() => deriveApplicationProductCostContext({ ...lotRequest, profile: 'densified-ceramic-piece',
      evaluation: ceramicEvaluation }, services));
    const after = deriveApplicationProductCostContext({ profile: 'densified-ceramic-piece', evaluation: ceramicEvaluation,
      targetId: 'target:water', count: knownMeasure('3', 'piece') }, services);
    assert(after.status === 'known' && after.basis?.value === result.basis.value);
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
    assert(positive.candidatePropertyPairing === 'unavailable' && positive.routeOperationIds.length === 3);
    assert(positive.routeOperationIds.includes('make') && positive.routeOperationIds.includes('densify') && positive.routeOperationIds.includes('cut'));
    const missingCuttingEvaluation = await evaluate(thermoelectricLegFlow({ cutting: false }));
    const missingCutting = deriveApplicationProductCostContext({ profile: 'processed-thermoelectric-leg', evaluation: missingCuttingEvaluation,
      targetId: 'target:water', count: knownMeasure('3', 'piece') }, { economics: engine, Decimal, processContracts: contracts });
    assert(missingCutting.status === 'unknown' && missingCutting.reasons.includes('TARGET_LINKED_CUTTING_STEP_NOT_FOUND'));
    const unrelatedCutEvaluation = await evaluate(thermoelectricLegFlow({ cutting: false, unrelatedCutting: true }));
    const unrelatedCut = deriveApplicationProductCostContext({ profile: 'processed-thermoelectric-leg', evaluation: unrelatedCutEvaluation,
      targetId: 'target:water', count: knownMeasure('3', 'piece') }, { economics: engine, Decimal, processContracts: contracts });
    assert(unrelatedCut.status === 'unknown' && unrelatedCut.reasons.length === 1 && unrelatedCut.reasons.includes('TARGET_LINKED_CUTTING_STEP_NOT_FOUND'));
    assert(!unrelatedCut.routeOperationIds.includes('unrelated-cut'));
    const mixedEvaluation = await evaluate(thermoelectricLegFlow({ mixedStock: true }));
    const mixed = deriveApplicationProductCostContext({ profile: 'processed-thermoelectric-leg', evaluation: mixedEvaluation,
      targetId: 'target:water', count: knownMeasure('3', 'piece') }, { economics: engine, Decimal, processContracts: contracts });
    assert(mixed.status === 'unknown' && mixed.reasons.includes('TARGET_WITHDRAWAL_HAS_NO_NATIVE_PRODUCER_ROUTE'));
    rejects(() => deriveApplicationProductCostContext({ profile: 'processed-thermoelectric-leg', evaluation: legEvaluation,
      targetId: 'target:water', count: knownMeasure('3', 'piece'), routeComplete: true }, { economics: engine, Decimal, processContracts: contracts }));
  });
}
