import type { DecimalConstructor } from '../../packages/economics/src/decimal.ts';
import type { FractionConstructor } from '../../packages/core/src/rational.ts';
import type { ReactionContracts } from '../../packages/core/src/reaction.ts';
import type { ProcessContracts } from '../../packages/core/src/process.ts';
import { EconomicsEngine } from '../../packages/economics/src/evaluate.ts';
import { deriveProductCostBasis, type ProductCostBasisRequest, type SupportedProductMeasure } from '../../packages/applications/src/product-cost.ts';
import { costScenario, flowFixture, contextFixture, clone } from '../economics/fixtures.ts';
import { processEvidence } from '../process/fixtures.ts';

type Check = (name: string, action: () => unknown | Promise<unknown>) => Promise<void>;
function equal(actual: unknown, expected: unknown): void { if (!Object.is(actual, expected)) throw new Error(`Expected ${String(expected)}, received ${String(actual)}`); }
function deepEqual(actual: unknown, expected: unknown): void { if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('Structured values differ'); }
function ok(value: unknown): void { if (!value) throw new Error('Expected condition to be true'); }
function throws(action: () => unknown): void { try { action(); } catch { return; } throw new Error('Expected action to reject input'); }
export async function runProductCostChecks(input: { Decimal: DecimalConstructor; Fraction: FractionConstructor; contracts: ReactionContracts & Pick<ProcessContracts, 'validateProvenance'>; check: Check }): Promise<void> {
  const { Decimal, Fraction, contracts, check } = input;
  const engine = new EconomicsEngine(Decimal, Fraction, contracts);
  const flow = flowFixture(), scenario = costScenario(), context = contextFixture(flow);
  const evaluation = await engine.evaluate(scenario, flow, context);
  if (evaluation.costPerKgAccepted.status !== 'known' || evaluation.batchCost.status !== 'known') throw new Error('Synthetic finance fixture must produce known basis values');
  const request: ProductCostBasisRequest = { targetId: 'target:water', productForm: 'powder', context: {}, basis: { kind: 'kg-accepted' } };
  const derive = (value: unknown, result = evaluation) => deriveProductCostBasis(engine, result, value, Decimal, contracts);
  const evaluateFilm = async () => {
    const filmFlow = flowFixture(), output = filmFlow.operations[0].outputs[0];
    filmFlow.operations[0].recipe.states.find(state => state.id === output.stateId)!.form = { status: 'known', value: 'film' };
    filmFlow.targets[0].spec.form = { status: 'known', value: 'film' };
    return engine.evaluate(costScenario(), filmFlow, contextFixture(filmFlow));
  };
  const knownMeasure = (value: string, unit: SupportedProductMeasure['unit']): SupportedProductMeasure => ({
    value, unit, basis: 'accepted-target:target:water', context: {}, evidence: clone(processEvidence),
  });

  await check('product-cost-integrates-with-issued-native-finance-evaluation', () => {
    const result = derive(request);
    if (evaluation.costPerKgAccepted.status !== 'known') throw new Error('Synthetic finance fixture must produce known cost per kilogram');
    equal(result.status, 'known');
    equal(result.value, evaluation.costPerKgAccepted.value);
    equal(result.unit, 'CAD/kg');
    equal(result.scenarioHash, evaluation.scenarioHash);
    equal(result.outputHash, evaluation.outputHash);
    equal(result.priceDate, evaluation.priceDate);
    equal(result.batchCost, evaluation.batchCost);
    equal(result.consumedMaterialValue, evaluation.consumedMaterialValue);
    equal(result.purchaseCashOutlay, evaluation.purchaseCashOutlay);
    equal(Object.isFrozen(result.basisEvidence), true);
    ok(result.limitations.some(item => item.includes('does not establish')));
  });

  await check('missing-film-measures-stay-unknown-not-zero', async () => {
    const filmFlow = flowFixture();
    const output = filmFlow.operations[0].outputs[0];
    const productState = filmFlow.operations[0].recipe.states.find(state => state.id === output.stateId)!;
    productState.form = { status: 'known', value: 'film' };
    filmFlow.targets[0].spec.form = { status: 'known', value: 'film' };
    const filmEvaluation = await engine.evaluate(costScenario(), filmFlow, contextFixture(filmFlow));
    if (filmEvaluation.costPerKgAccepted.status !== 'known') throw new Error('Synthetic film fixture cost must be known');
    const result = derive({ ...request, productForm: 'film', basis: { kind: 'm2-accepted' } }, filmEvaluation);
    equal(result.status, 'unknown');
    equal(result.value, null);
    deepEqual(result.reasons, ['Independently supported density is missing', 'Independently supported thickness is missing']);
    equal(result.scope, 'process-scenario-cost-basis');
  });

  await check('unmatched-accepted-form-or-process-coverage-disables-cost-basis', async () => {
    const incompleteFlow = flowFixture();
    incompleteFlow.targets[0].spec.form = { status: 'known', value: 'film' };
    const incompleteEvaluation = await engine.evaluate(costScenario(), incompleteFlow, contextFixture(incompleteFlow));
    const result = derive({ ...request, productForm: 'film' }, incompleteEvaluation);
    equal(result.status, 'unknown');
    equal(result.value, null);
    ok(result.reasons.includes('Target process, form, or quality coverage is unresolved'));
  });

  await check('film-area-uses-independent-density-and-thickness', async () => {
    const filmEvaluation = await evaluateFilm();
    if (filmEvaluation.costPerKgAccepted.status !== 'known') throw new Error('Synthetic film fixture cost must be known');
    const basis = { kind: 'm2-accepted', density: knownMeasure('500', 'kg/m3'), thickness: knownMeasure('0.001', 'm') } as const;
    const result = derive({ ...request, productForm: 'film', basis }, filmEvaluation);
    equal(result.status, 'known');
    // Independent fixture arithmetic: (20 CAD / 0.036 kg) * 500 kg/m3 * 0.001 m = 2500/9 CAD/m2.
    equal(result.value, '277.77777777777777777777777777777777777777777777777777777777777777777777777777778');
    equal(result.unit, 'CAD/m2');
    equal(result.scope, 'process-scenario-cost-basis');
  });

  await check('piece-basis-needs-explicit-compatible-count', () => {
    const missing = derive({ ...request, basis: { kind: 'piece-accepted' } });
    equal(missing.status, 'unknown');
    equal(missing.value, null);
    ok(missing.reasons.includes('Explicit accepted-piece quantity is missing'));
    const result = derive({ ...request, basis: { kind: 'piece-accepted', count: knownMeasure('3', 'piece') } });
    equal(result.status, 'known');
    // Independent fixture arithmetic: 20 CAD / 3 accepted pieces = 20/3 CAD/piece.
    equal(result.value, '6.6666666666666666666666666666666666666666666666666666666666666666666666666666667');
    equal(result.unit, 'CAD/piece');
  });

  await check('wrong-measure-units-context-and-forged-qualification-flags-reject', async () => {
    const filmEvaluation = await evaluateFilm(), filmRequest = { ...request, productForm: 'film' };
    const wrongUnit = knownMeasure('500', 'm');
    throws(() => derive({ ...filmRequest, basis: { kind: 'm2-accepted', density: wrongUnit, thickness: knownMeasure('0.001', 'm') } }, filmEvaluation));
    throws(() => derive({ ...request, basis: { kind: 'piece-accepted', count: { ...knownMeasure('3', 'piece'), context: { form: 'other' } } } }));
    throws(() => derive({ ...request, costQualifies: true }));
    throws(() => derive({ ...request, basis: { kind: 'piece-accepted', count: knownMeasure('0', 'piece') } }));
    const malformedSource = clone(processEvidence);
    (malformedSource.provenance as unknown as { sources: unknown[] }).sources = [null];
    const badSourceMeasure = { ...knownMeasure('500', 'kg/m3'), evidence: malformedSource };
    throws(() => derive({ ...filmRequest, basis: { kind: 'm2-accepted', density: badSourceMeasure, thickness: knownMeasure('0.001', 'm') } }, filmEvaluation));
    const missingHash = clone(processEvidence);
    delete (missingHash.provenance.sources[0] as unknown as Record<string, unknown>).snapshotHash;
    const badHashMeasure = { ...knownMeasure('500', 'kg/m3'), evidence: missingHash };
    throws(() => derive({ ...filmRequest, basis: { kind: 'm2-accepted', density: badHashMeasure, thickness: knownMeasure('0.001', 'm') } }, filmEvaluation));
  });

  await check('forged-finance-result-handle-is-rejected', () => {
    const forged = { ...evaluation };
    throws(() => derive(request, forged as typeof evaluation));
  });

  await check('schema-valid-unreviewed-provenance-does-not-support-product-measure', async () => {
    const filmEvaluation = await evaluateFilm(), evidence = clone(processEvidence);
    evidence.provenance.review = 'unreviewed';
    equal(contracts.validateProvenance(evidence.provenance), true);
    const density = { ...knownMeasure('500', 'kg/m3'), evidence };
    throws(() => derive({ ...request, productForm: 'film', basis: { kind: 'm2-accepted', density, thickness: knownMeasure('0.001', 'm') } }, filmEvaluation));
  });

  await check('schema-valid-unresolved-phase-does-not-support-product-measure', async () => {
    const filmEvaluation = await evaluateFilm(), evidence = clone(processEvidence);
    evidence.provenance.phaseMatch = 'unresolved';
    equal(contracts.validateProvenance(evidence.provenance), true);
    const density = { ...knownMeasure('500', 'kg/m3'), evidence };
    throws(() => derive({ ...request, productForm: 'film', basis: { kind: 'm2-accepted', density, thickness: knownMeasure('0.001', 'm') } }, filmEvaluation));
  });

  await check('schema-valid-empty-provenance-sources-do-not-support-product-measure', async () => {
    const filmEvaluation = await evaluateFilm(), evidence = clone(processEvidence);
    evidence.provenance.sources = [];
    equal(contracts.validateProvenance(evidence.provenance), true);
    const density = { ...knownMeasure('500', 'kg/m3'), evidence };
    throws(() => derive({ ...request, productForm: 'film', basis: { kind: 'm2-accepted', density, thickness: knownMeasure('0.001', 'm') } }, filmEvaluation));
  });
}
