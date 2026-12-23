import { comparePhotovoltaicCandidates } from '../../packages/applications/src/photovoltaic-comparison.ts';
import { EconomicsEngine } from '../../packages/economics/src/evaluate.ts';
import { prepareHypotheticalFeatures, type NativeFeatures } from '../../packages/models/src/features.ts';
import { candidate, fixture, clone, type Observe as ModelObserve } from '../models/fixtures.ts';
import type { HashText } from '../../packages/models/src/admission.ts';
import type { NativeFeatureServices } from '../models/features.test.ts';
import type { DecimalConstructor } from '../../packages/economics/src/decimal.ts';
import type { FractionConstructor } from '../../packages/core/src/rational.ts';
import type { ReactionContracts } from '../../packages/core/src/reaction.ts';
import type { ProcessContracts } from '../../packages/core/src/process.ts';
import { costScenario, flowFixture, contextFixture } from '../economics/fixtures.ts';
import { processEvidence } from '../process/fixtures.ts';

type Check = ModelObserve;
const SPECTRUM = 'a'.repeat(64);
type PVInputFixture = ReturnType<typeof candidate> & { conditions: Record<string, number>; context: Record<string, string> };
function assert(value: unknown): asserts value { if (!value) throw new Error('Expected assertion to pass'); }
function rejects(work: () => unknown | Promise<unknown>): Promise<void> { return Promise.resolve().then(work).then(() => { throw new Error('Expected rejection'); }, () => undefined); }
function filmFlow() {
  const flow = flowFixture(), output = flow.operations[0].outputs[0];
  flow.operations[0].recipe.states.find(state => state.id === output.stateId)!.form = { status: 'known', value: 'film' };
  flow.targets[0].spec.form = { status: 'known', value: 'film' };
  return flow;
}

export async function runPhotovoltaicComparisonChecks(input: {
  hash: HashText; featureServices: NativeFeatureServices; Decimal: DecimalConstructor; Fraction: FractionConstructor;
  contracts: ReactionContracts & Pick<ProcessContracts, 'validateProvenance'>; check: Check;
}): Promise<void> {
  const { hash, featureServices, Decimal, Fraction, contracts, check } = input;
  let lateMutation: (() => void) | null = null;
  const delayedMutationHash: HashText = async value => { if (lateMutation) { const mutation = lateMutation; lateMutation = null; mutation(); } return hash(value); };
  const fixtureData = await fixture(delayedMutationHash, (m, r, c, table) => {
    m.domain.elements = ['H', 'O']; table.elements = [{ element: 'H', values: [2] }, { element: 'O', values: [8] }];
    m.features.specs.push({ id: 'feature:thickness', kind: 'condition', field: 'thicknessM', unit: 'm' });
    m.features.means.push(0.001); m.features.scales.push(0.001); m.domain.featureBounds.push({ min: 0.001, max: 0.001 });
    m.domain.conditionBounds.temperatureK = { min: 300, max: 300 }; m.domain.conditionBounds.thicknessM = { min: 0.001, max: 0.001 };
    m.domain.context = { ...m.domain.context, direction: 'isotropic-polycrystal', averaging: 'isotropic-polycrystal', spectrumSHA256: SPECTRUM };
    m.outputs[0].metric = 'predicted_slme'; m.outputs[0].unit = '1'; m.outputs[0].target = 'Synthetic fixed-spectrum, temperature and thickness SLME screening target.';
    m.outputs[0].bounds = { min: 0, max: 1 };
    m.outputs[0].uncertainty = { kind: 'empirical-interval', minus: 0.05, plus: 0.05, calibrationSHA256: m.training.split.partitions.calibration.sha256, coverage: 0.9, scope: 'held-out-marginal' };
    r.heldOut.outputs[0].unit = '1'; r.heldOut.outputs[0].coverage = 0.9; r.heldOut.outputs[0].minimumCoverage = 0.8;
    c.weights = [[0, 0, 0]]; c.intercepts = [0.2];
  });
  const model = await fixtureData.admit(), table = await fixtureData.authority.admitTable(fixtureData.tableText);
  const water = candidate() as PVInputFixture; water.composition.id = 'composition:water'; water.composition.formulaLabel = 'H2O synthetic cost fixture'; water.composition.basis = 'formula-unit';
  water.composition.elements = [{ element: 'H', amount: '2' }, { element: 'O', amount: '1' }];
  water.conditions = { temperatureK: 300, thicknessM: 0.001 };
  water.context = { ...water.context, direction: 'isotropic-polycrystal', averaging: 'isotropic-polycrystal', spectrumSHA256: SPECTRUM };
  const peroxide = clone(water); peroxide.composition.id = 'composition:peroxide'; peroxide.composition.formulaLabel = 'H2O2 synthetic fixture'; peroxide.composition.elements[1].amount = '2';
  const prepare = async (raw: unknown) => prepareHypotheticalFeatures(model, raw, { contracts: featureServices.contracts, arithmetic: featureServices.createArithmetic() }, table);
  const waterFeatures = await prepare(water), peroxideFeatures = await prepare(peroxide);
  assert(waterFeatures.status === 'prepared' && peroxideFeatures.status === 'prepared');
  const screening = { temperatureK: 300, thicknessM: 0.001, spectrumSHA256: SPECTRUM, orientation: 'isotropic-polycrystal' as const };
  const request = (id: string, features: NativeFeatures) => ({ candidateId: id, inputSHA256: features.inputSHA256, ...screening });
  const costEngine = new EconomicsEngine(Decimal, Fraction, contracts), flow = filmFlow();
  const evaluation = await costEngine.evaluate(costScenario(), flow, contextFixture(flow));
  const density = { value: '500', unit: 'kg/m3' as const, basis: 'accepted-target:target:water', context: {}, evidence: clone(processEvidence) };
  const thickness = { value: '0.001', unit: 'm' as const, basis: 'accepted-target:target:water', context: {}, evidence: clone(processEvidence) };
  const row = (id: string, features: NativeFeatures, cost: unknown = null) => ({ id, model, features, request: request(id, features), cost });

  await check('matched-screening-comparison-withholds-synthetic-values-and-keeps-cost-scope-separate', async () => {
    const result = await comparePhotovoltaicCandidates({ schemaVersion: 1, comparisonId: 'comparison:synthetic', conditions: screening,
      candidates: [row('composition:water', waterFeatures, { evaluation, targetId: 'target:water', density, thickness }), row('composition:peroxide', peroxideFeatures)] },
    { economics: costEngine, Decimal, processContracts: contracts });
    assert(result.screeningConditions === 'matched' && result.status === 'not-comparable' && result.pairwise.length === 0);
    assert(result.rows[0].assessment.outputs.performance.status === 'abstain' && result.rows[0].assessment.outputs.performance.value === null);
    assert(result.rows.every(value => value.qualification.status === 'not-established' &&
      value.qualification.gaps.includes('INDEPENDENT_PHYSICAL_QUALIFICATION_NOT_ESTABLISHED')));
    assert(result.rows[0].qualification.gaps.includes('stability:ENERGY_ABOVE_HULL_MODEL_HEAD_UNAVAILABLE') &&
      result.rows[0].qualification.gaps.includes('performance:SYNTHETIC_OR_UNQUALIFIED_MODEL'));
    assert(result.rows[0].activeLayerCostPerAcceptedM2?.status === 'known' && result.rows[0].activeLayerCostPerAcceptedM2?.unit === 'CAD/m2');
    assert(result.rows[0].activeLayerCostPerAcceptedM2?.scope === 'process-scenario-cost-basis');
    assert(result.rows[1].activeLayerCostReason === 'PROCESS_COST_EVALUATION_NOT_PROVIDED');
    assert(result.rows.every(value => value.activeLayerCostPerSLMEScreeningWatt.status === 'unavailable'
      && value.activeLayerCostPerSLMEScreeningWatt.value === null));
    assert(result.rows[0].activeLayerCostPerSLMEScreeningWatt.costBoundary === 'process-scenario-cost-basis'
      && result.rows[1].activeLayerCostPerSLMEScreeningWatt.costBoundary === 'unavailable');
    assert(result.limitations.some(value => value.includes('not measured module efficiency')) && result.limitations.some(value => value.includes('not a complete cell or module cost')));
  });

  await check('condition-mismatch-and-composition-mismatched-cost-do-not-produce-comparisons', async () => {
    const mismatchedCost = { evaluation, targetId: 'target:water', density, thickness };
    const mismatchReq = { ...request('composition:peroxide', peroxideFeatures), temperatureK: 301 };
    const result = await comparePhotovoltaicCandidates({ schemaVersion: 1, comparisonId: 'comparison:mismatch', conditions: screening,
      candidates: [row('composition:water', waterFeatures, mismatchedCost), { ...row('composition:peroxide', peroxideFeatures, mismatchedCost), request: mismatchReq }] },
    { economics: costEngine, Decimal, processContracts: contracts });
    assert(result.screeningConditions === 'mismatched' && result.status === 'not-comparable' && result.pairwise.length === 0 && result.reasons.includes('SCREENING_CONDITIONS_MISMATCH'));
    assert(result.rows[1].assessment.outputs.performance.value === null);
    assert(result.rows[1].activeLayerCostPerAcceptedM2 === null && result.rows[1].activeLayerCostReason === 'COST_TARGET_MISSING_OR_COMPOSITION_MISMATCH');
    const wrongThickness = { value: '0.002', unit: 'm' as const, basis: 'accepted-target:target:water', context: {}, evidence: clone(processEvidence) };
    const wrongBasis = await comparePhotovoltaicCandidates({ schemaVersion: 1, comparisonId: 'comparison:wrong-area-thickness', conditions: screening,
      candidates: [row('composition:water', waterFeatures, { evaluation, targetId: 'target:water', density, thickness: wrongThickness }), row('composition:peroxide', peroxideFeatures)] },
    { economics: costEngine, Decimal, processContracts: contracts });
    assert(wrongBasis.rows[0].activeLayerCostPerAcceptedM2 === null && wrongBasis.rows[0].activeLayerCostReason === 'COST_TARGET_MISSING_OR_COMPOSITION_MISMATCH');
  });

  await check('measured-module-efficiency-and-caller-watt-denominator-are-not-comparison-inputs', async () => {
    const badRow = { ...row('composition:water', waterFeatures), measuredModuleEfficiency: 0.25 };
    await rejects(() => comparePhotovoltaicCandidates({ schemaVersion: 1, comparisonId: 'comparison:forged', conditions: screening,
      candidates: [badRow, row('composition:peroxide', peroxideFeatures)] }, { economics: costEngine, Decimal, processContracts: contracts }));
    const badPower = { ...row('composition:water', waterFeatures), modeledPowerDensityWPerM2: 1000 };
    await rejects(() => comparePhotovoltaicCandidates({ schemaVersion: 1, comparisonId: 'comparison:forged-power', conditions: screening,
      candidates: [badPower, row('composition:peroxide', peroxideFeatures)] }, { economics: costEngine, Decimal, processContracts: contracts }));
  });

  await check('duplicate-candidate-identities-and-extra-context-fields-reject', async () => {
    await rejects(() => comparePhotovoltaicCandidates({ schemaVersion: 1, comparisonId: 'comparison:duplicate', conditions: screening,
      candidates: [row('composition:water', waterFeatures), row('composition:water', waterFeatures)] }, { economics: costEngine, Decimal, processContracts: contracts }));
    await rejects(() => comparePhotovoltaicCandidates({ schemaVersion: 1, comparisonId: 'comparison:extra', conditions: { ...screening, measuredModuleEfficiency: 0.25 },
      candidates: [row('composition:water', waterFeatures), row('composition:peroxide', peroxideFeatures)] }, { economics: costEngine, Decimal, processContracts: contracts }));
  });

  await check('asynchronous-input-mutation-cannot-change-screening-or-cost-basis', async () => {
    const conditions = { ...screening }, mutableDensity = { ...density }, mutableThickness = { ...thickness };
    lateMutation = () => { conditions.temperatureK = 301; mutableDensity.value = '900'; mutableThickness.value = '0.002'; };
    const result = await comparePhotovoltaicCandidates({ schemaVersion: 1, comparisonId: 'comparison:snapshot', conditions,
      candidates: [row('composition:water', waterFeatures, { evaluation, targetId: 'target:water', density: mutableDensity, thickness: mutableThickness }), row('composition:peroxide', peroxideFeatures)] },
    { economics: costEngine, Decimal, processContracts: contracts });
    assert(conditions.temperatureK === 301 && mutableDensity.value === '900' && mutableThickness.value === '0.002');
    assert(result.conditions.temperatureK === 300 && result.rows[0].assessment.inputSHA256 === waterFeatures.inputSHA256);
    assert(result.rows[0].activeLayerCostPerAcceptedM2?.status === 'known');
    assert(result.rows[0].activeLayerCostPerAcceptedM2?.basisEvidence.kind === 'm2-accepted'
      && result.rows[0].activeLayerCostPerAcceptedM2.basisEvidence.density?.value === '500'
      && result.rows[0].activeLayerCostPerAcceptedM2.basisEvidence.thickness?.value === '0.001');
  });
}
