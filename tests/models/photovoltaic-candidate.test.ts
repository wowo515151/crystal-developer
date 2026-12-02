import { assessPhotovoltaicCandidate, slmePercentToFraction } from '../../packages/models/src/photovoltaic-candidate.ts';
import { prepareHypotheticalFeatures, type NativeFeatures } from '../../packages/models/src/features.ts';
import { inspectDomainSupport, parseDomain } from '../../packages/models/src/domain.ts';
import { STATIC_TREATMENT } from '../../packages/models/src/manifest.ts';
import type { HashText } from '../../packages/models/src/admission.ts';
import { assert, candidate, clone, domain as fixtureDomain, fixture, makeStaticFixture, rejects, staticCandidate, type Observe } from './fixtures.ts';
import type { NativeFeatureServices } from './features.test.ts';

const SPECTRUM = 'a'.repeat(64);
const EHULL_CONTEXT = Object.freeze({ energyCorrectionId: 'correction:none-declared', energyCorrectionVersion: '1',
  competingPhaseSetId: 'phase-set:synthetic-declared', competingPhaseSetVersion: '1',
  competingPhaseSetSHA256: 'c'.repeat(64), competingPhaseCoverageSHA256: 'd'.repeat(64) });
type CompositionPVInput = ReturnType<typeof candidate> & { conditions: Record<string, number>; context: Record<string, string> };
function req(candidateId: string, inputSHA256: string, thicknessM = 5e-7, spectrumSHA256 = SPECTRUM) {
  return { candidateId, inputSHA256, temperatureK: 300, thicknessM, spectrumSHA256, orientation: 'isotropic-polycrystal' as const };
}
async function ehullFixture(hash: HashText, intercept = 0.2, omitCoverage = false) {
  return fixture(hash, (m, r, c) => {
    makeStaticFixture(m, c); m.outputs[0].metric = 'energy_above_hull'; m.outputs[0].unit = 'eV/atom';
    m.outputs[0].target = 'Synthetic predicted energy above the declared competing-phase reference set.'; m.outputs[0].bounds = { min: 0, max: 10 };
    r.heldOut.outputs[0].unit = 'eV/atom'; c.weights = [[0]]; c.intercepts = [intercept];
    m.domain.context = { ...m.domain.context, thermodynamicTreatment: STATIC_TREATMENT, ...EHULL_CONTEXT };
    if (omitCoverage) delete m.domain.context.competingPhaseCoverageSHA256;
  });
}
async function setup(hash: HashText, services: NativeFeatureServices, target: 'bandgap' | 'formation' | 'slme' = 'bandgap', rangedThickness = false) {
  const f = await fixture(hash, (m, r, c) => {
    if (target === 'bandgap') {
      m.outputs[0].metric = 'band_gap_fundamental'; m.outputs[0].unit = 'eV'; m.outputs[0].bounds = { min: 0, max: 10 };
      r.heldOut.outputs[0].unit = 'eV';
    }
    if (target === 'formation') { m.outputs[0].metric = 'formation_energy'; m.outputs[0].unit = 'eV/atom'; m.outputs[0].bounds = { min: -10, max: 10 }; r.heldOut.outputs[0].unit = 'eV/atom'; }
    if (target === 'slme') {
      m.domain.conditionBounds.temperatureK = { min: 300, max: 300 };
      m.domain.conditionBounds.thicknessM = rangedThickness ? { min: 4e-7, max: 6e-7 } : { min: 5e-7, max: 5e-7 };
      m.domain.context = { ...m.domain.context, direction: 'isotropic-polycrystal', spectrumSHA256: SPECTRUM, averaging: 'isotropic-polycrystal' };
      m.features.specs.push({ id: 'feature:thickness', kind: 'condition', field: 'thicknessM', unit: 'm' });
      m.features.means.push(5e-7); m.features.scales.push(1e-7); m.domain.featureBounds.push({ min: 4e-7, max: 6e-7 });
      c.weights = [[0, 0, 0]]; c.intercepts = [0.2];
      m.outputs[0].metric = 'predicted_slme'; m.outputs[0].unit = '1'; m.outputs[0].target = 'Synthetic fixed-condition fraction fixture.';
      m.outputs[0].bounds = { min: 0, max: 1 };
      m.outputs[0].uncertainty = { kind: 'empirical-interval', minus: 0.05, plus: 0.05, calibrationSHA256: m.training.split.partitions.calibration.sha256, coverage: 0.9, scope: 'held-out-marginal' };
      r.heldOut.outputs[0].unit = '1'; r.heldOut.outputs[0].coverage = 0.9; r.heldOut.outputs[0].minimumCoverage = 0.8;
    }
  });
  const model = await f.admit(), table = await f.authority.admitTable(f.tableText);
  const input = candidate();
  if (target === 'slme') {
    const compositionInput = input as unknown as CompositionPVInput;
    compositionInput.conditions.thicknessM = rangedThickness ? 4.5e-7 : 5e-7;
    compositionInput.context = { ...compositionInput.context, direction: 'isotropic-polycrystal', spectrumSHA256: SPECTRUM, averaging: 'isotropic-polycrystal' };
  }
  const features = await prepareHypotheticalFeatures(model, input, { contracts: services.contracts, arithmetic: services.createArithmetic() }, table);
  assert(features.status === 'prepared');
  return { f, model, input, features, request: req(input.composition.id, features.inputSHA256) };
}

export async function runPhotovoltaicCandidateChecks(hash: HashText, services: NativeFeatureServices, test: Observe) {
  await test('trusted native prediction binds candidate input and rejects copied authority tokens', async () => {
    const { f, model, features, request } = await setup(hash, services);
    await rejects(() => assessPhotovoltaicCandidate({ ...model, scope: 'independently-observed' }, features, request), 'MODEL_NOT_ADMITTED');
    await rejects(() => assessPhotovoltaicCandidate(model, { ...features } as NativeFeatures, request), 'MODEL_NOT_ADMITTED');
    const wrong = await assessPhotovoltaicCandidate(model, features, { ...request, candidateId: request.candidateId + ':other' });
    assert(wrong.status === 'abstain' && Object.values(wrong.outputs).every(output => output.value === null && output.reason === 'CANDIDATE_OR_SOURCE_BINDING_MISMATCH'));
    const wrongTemperature = await assessPhotovoltaicCandidate(model, features, { ...request, temperatureK: 301 });
    assert(wrongTemperature.outputs.bandgap.reason === 'RUNTIME_TEMPERATURE_MISMATCH');
    const unsupported = await fixture(hash), unsupportedModel = await unsupported.admit(), table = await unsupported.authority.admitTable(unsupported.tableText);
    const candidateFeatures = await prepareHypotheticalFeatures(unsupportedModel, candidate(), { contracts: services.contracts, arithmetic: services.createArithmetic() }, table);
    assert(candidateFeatures.status === 'prepared'); const ignored = await assessPhotovoltaicCandidate(unsupportedModel, candidateFeatures, req(candidateFeatures.subject.id, candidateFeatures.inputSHA256));
    assert(ignored.status === 'abstain' && Object.values(ignored.outputs).every(output => output.value === null));
    const nativeTable = await f.authority.admitTable(f.tableText);
    const novel = candidate(); novel.composition.id += '-novel'; novel.composition.elements[0].amount = '3'; novel.conditions.temperatureK = 310;
    const novelFeatures = await prepareHypotheticalFeatures(model, novel, { contracts: services.contracts, arithmetic: services.createArithmetic() }, nativeTable);
    assert(novelFeatures.status === 'prepared');
    const novelResult = await assessPhotovoltaicCandidate(model, novelFeatures, { ...req(novel.composition.id, novelFeatures.inputSHA256), temperatureK: 310 });
    assert(novelResult.status === 'abstain' && novelResult.outputs.bandgap.reason === 'SYNTHETIC_OR_UNQUALIFIED_MODEL'
      && novelResult.inputSHA256 === novelFeatures.inputSHA256 && novelResult.outputs.bandgap.inputSubjectKind === 'composition' && novelResult.outputs.bandgap.geometry === 'not_used');
  });
  await test('synthetic or caller-relabelled models never qualify and rights key order is irrelevant', async () => {
    for (const reverse of [false, true]) {
      const f = await fixture(hash, (m, r) => {
        m.outputs[0].metric = 'band_gap_fundamental'; m.outputs[0].unit = 'eV'; m.outputs[0].bounds = { min: 0, max: 10 };
        r.heldOut.outputs[0].unit = 'eV';
        if (reverse) m.rights = { references: 'permitted', descriptors: 'permitted', coefficients: 'permitted', data: 'permitted', noticeSHA256: m.rights.noticeSHA256 };
      });
      const model = await f.admit(), table = await f.authority.admitTable(f.tableText), input = candidate();
      const features = await prepareHypotheticalFeatures(model, input, { contracts: services.contracts, arithmetic: services.createArithmetic() }, table);
      assert(features.status === 'prepared'); const result = await assessPhotovoltaicCandidate(model, features, req(input.composition.id, features.inputSHA256));
      assert(result.status === 'abstain' && result.outputs.bandgap.reason === 'SYNTHETIC_OR_UNQUALIFIED_MODEL');
      assert(Object.values(result.outputs).every(output => output.status === 'abstain' && output.value === null));
    }
  });
  await test('formation energy is never promoted to energy above hull or stability', async () => {
    const { model, features, request } = await setup(hash, services, 'formation'), result = await assessPhotovoltaicCandidate(model, features, request);
    assert(result.outputs.stability.reason === 'FORMATION_ENERGY_IS_NOT_PHASE_STABILITY' && result.outputs.stability.value === null);
  });
  await test('versioned predicted Ehull binds its static method and declared phase reference without upgrading v1', async () => {
    const f = await ehullFixture(hash), model = await f.admit(), table = await f.authority.admitTable(f.tableText), input = staticCandidate() as unknown as CompositionPVInput;
    input.context = { ...input.context, ...EHULL_CONTEXT };
    const features = await prepareHypotheticalFeatures(model, input, { contracts: services.contracts, arithmetic: services.createArithmetic() }, table);
    assert(features.status === 'prepared'); const request = req(input.composition.id, features.inputSHA256), result = await assessPhotovoltaicCandidate(model, features, request), output = result.outputs.stability;
    assert(result.status === 'abstain' && output.reason === 'SYNTHETIC_OR_UNQUALIFIED_MODEL' && output.value === null && output.interval === null);
    assert(output.outputId === f.manifest.outputs[0].id && output.unit === null && output.methodId === f.manifest.outputs[0].methodId);
    assert(output.context?.thermodynamicTreatment === STATIC_TREATMENT && output.context?.competingPhaseSetSHA256 === EHULL_CONTEXT.competingPhaseSetSHA256
      && output.context?.competingPhaseCoverageSHA256 === EHULL_CONTEXT.competingPhaseCoverageSHA256 && output.geometry === 'not_used');
    const legacy = parseDomain(fixtureDomain('pv-absorber')), legacyStability = legacy.nodes.find(node => node.id === 'stability');
    assert(legacy.schemaVersion === 1 && legacyStability?.metric === 'formation_energy');
    const v2 = clone(fixtureDomain('pv-absorber')) as unknown as { schemaVersion: number; nodes: Record<string, unknown>[]; outputs: Record<string, string> };
    v2.schemaVersion = 2; const stability = v2.nodes.find(node => node.id === 'stability')!;
    stability.metric = 'energy_above_hull'; stability.unit = 'eV/atom'; stability.modelSHA256 = model.sha256; stability.outputId = f.manifest.outputs[0].id;
    const parsedV2 = parseDomain(v2), support = inspectDomainSupport(parsedV2, [model]);
    assert(parsedV2.schemaVersion === 2 && support.publicAvailability === 'unavailable' && support.qualification === 'not-evaluated'
      && support.outcomes.find(node => node.id === 'stability')?.status === 'synthetic-only');
    const legacyPromotion = clone(v2); legacyPromotion.nodes.find(node => node.id === 'stability')!.metric = 'formation_energy';
    await rejects(() => parseDomain(legacyPromotion), 'VALIDATION_FAILED');
    const missing = await ehullFixture(hash, 0.2, true); await rejects(() => missing.admit(), 'UNSUPPORTED_MODEL');
    const mismatchedInput = staticCandidate() as unknown as CompositionPVInput;
    mismatchedInput.context = { ...mismatchedInput.context, ...EHULL_CONTEXT, competingPhaseSetSHA256: 'e'.repeat(64) };
    const mismatchedFeatures = await prepareHypotheticalFeatures(model, mismatchedInput, { contracts: services.contracts, arithmetic: services.createArithmetic() }, table);
    assert(mismatchedFeatures.status === 'abstained' && mismatchedFeatures.reasons.includes('CONTEXT_INCOMPATIBLE_OR_MISSING'));
    const negative = await ehullFixture(hash, -0.2), negativeModel = await negative.admit(), negativeTable = await negative.authority.admitTable(negative.tableText), negativeInput = staticCandidate() as unknown as CompositionPVInput;
    negativeInput.context = { ...negativeInput.context, ...EHULL_CONTEXT };
    const negativeFeatures = await prepareHypotheticalFeatures(negativeModel, negativeInput, { contracts: services.contracts, arithmetic: services.createArithmetic() }, negativeTable);
    assert(negativeFeatures.status === 'prepared'); const negativeResult = await assessPhotovoltaicCandidate(negativeModel, negativeFeatures, req(negativeInput.composition.id, negativeFeatures.inputSHA256));
    assert(negativeResult.status === 'abstain' && negativeResult.outputs.stability.value === null && negativeResult.outputs.stability.reason === 'PREDICTION_NUMERIC_OR_PHYSICAL_RANGE');
  });
  await test('request mutation during asynchronous prediction cannot relabel candidate identity', async () => {
    let mutate = false, requestRef: ReturnType<typeof req> | undefined;
    const controlledHash: HashText = async text => {
      if (mutate && requestRef) { requestRef.candidateId = 'candidate:mutated'; requestRef.inputSHA256 = 'd'.repeat(64); mutate = false; }
      return hash(text);
    };
    const s = await setup(controlledHash, services), originalId = s.request.candidateId, originalHash = s.request.inputSHA256;
    requestRef = s.request; mutate = true;
    const result = await assessPhotovoltaicCandidate(s.model, s.features, s.request);
    assert(s.request.candidateId === 'candidate:mutated' && result.candidateId === originalId && result.inputSHA256 === originalHash);
  });
  await test('static electronic predictions preserve absent temperature without inventing a temperature model', async () => {
    const f = await fixture(hash, (m, r, c) => {
      makeStaticFixture(m, c); m.outputs[0].metric = 'formation_energy'; m.outputs[0].unit = 'eV/atom';
      m.outputs[0].bounds = { min: -10, max: 10 }; r.heldOut.outputs[0].unit = 'eV/atom';
    });
    const model = await f.admit(), table = await f.authority.admitTable(f.tableText);
    const features = await prepareHypotheticalFeatures(model, staticCandidate(), { contracts: services.contracts, arithmetic: services.createArithmetic() }, table);
    assert(features.status === 'prepared');
    const result = await assessPhotovoltaicCandidate(model, features, req(features.subject.id, features.inputSHA256));
    assert(result.outputs.stability.reason === 'FORMATION_ENERGY_IS_NOT_PHASE_STABILITY');
    assert(result.outputs.stability.conditions !== null && Object.keys(result.outputs.stability.conditions).length === 0);
  });
  await test('duplicate target heads abstain instead of choosing by manifest order', async () => {
    const f = await fixture(hash, (m, r, c) => {
      m.outputs[0].metric = 'band_gap_fundamental'; m.outputs[0].unit = 'eV'; m.outputs[0].bounds = { min: 0, max: 10 };
      r.heldOut.outputs[0].unit = 'eV';
      const duplicate = clone(m.outputs[0]); duplicate.id = 'output:second-gap-head'; m.outputs.push(duplicate);
      c.outputIds.push(duplicate.id); c.weights.push([...c.weights[0]]); c.intercepts.push(c.intercepts[0]);
      const heldOut = clone(r.heldOut.outputs[0]); heldOut.id = duplicate.id; heldOut.unit = 'eV'; r.heldOut.outputs.push(heldOut);
    });
    const model = await f.admit(), table = await f.authority.admitTable(f.tableText), input = candidate();
    const features = await prepareHypotheticalFeatures(model, input, { contracts: services.contracts, arithmetic: services.createArithmetic() }, table);
    assert(features.status === 'prepared'); const result = await assessPhotovoltaicCandidate(model, features, req(input.composition.id, features.inputSHA256));
    assert(result.outputs.bandgap.reason === 'AMBIGUOUS_MODEL_HEAD_FOR_PV_TARGET' && result.outputs.bandgap.value === null);
  });
  await test('SLME requires exact admitted spectrum and fixed temperature thickness runtime context', async () => {
    const exact = await setup(hash, services, 'slme'), exactResult = await assessPhotovoltaicCandidate(exact.model, exact.features, exact.request);
    const performance = exactResult.outputs.performance;
    assert(exactResult.status === 'abstain' && performance.reason === 'SYNTHETIC_OR_UNQUALIFIED_MODEL' && performance.value === null && performance.unit === null);
    assert(performance.conditions?.temperatureK === 300 && performance.conditions?.thicknessM === 5e-7);
    assert(performance.inputSubjectKind === 'composition' && performance.geometry === 'not_used'
      && performance.limitations.some(value => value.includes('cannot distinguish polymorphs')));
    assert(performance.context?.spectrumSHA256 === SPECTRUM && performance.methodId !== null && performance.methodVersion !== null && performance.modelVersion !== null);
    assert(performance.validationReceiptSHA256 !== null && performance.predictionSHA256 !== null && performance.calibrationSHA256 === exact.f.manifest.training.split.partitions.calibration.sha256);
    assert(performance.coefficientsSHA256 !== null && performance.featuresSHA256 !== null && performance.vectorSHA256 === exact.features.vectorSHA256 && performance.contextSHA256 === exact.features.contextSHA256);
    assert(performance.rights?.noticeSHA256 !== undefined && performance.datasetSHA256s.length === 1 && performance.datasetRightsSHA256s.length === 1);
    assert(performance.interval === null && Object.isFrozen(performance) && Object.isFrozen(performance.conditions) && Object.isFrozen(performance.context));
    const source = exact.input as unknown as CompositionPVInput;
    source.conditions.thicknessM = 9e-7; source.context.spectrumSHA256 = 'c'.repeat(64);
    assert(performance.conditions.thicknessM === 5e-7 && performance.context.spectrumSHA256 === SPECTRUM);
    const wrongSpectrum = await assessPhotovoltaicCandidate(exact.model, exact.features, { ...exact.request, spectrumSHA256: 'c'.repeat(64) });
    assert(wrongSpectrum.outputs.performance.reason === 'SLME_SPECTRUM_MISMATCH');
    const ranged = await setup(hash, services, 'slme', true), mismatched = await assessPhotovoltaicCandidate(ranged.model, ranged.features, ranged.request);
    assert(mismatched.outputs.performance.reason === 'FIXED_SLME_CONDITIONS_NOT_EXACT');
  });
  await test('percent conversion is explicit at the source boundary and native SLME remains a fraction', async () => {
    assert(slmePercentToFraction(0) === 0 && slmePercentToFraction(18.3) === 0.183 && slmePercentToFraction(100) === 1);
    await rejects(() => slmePercentToFraction(-0.01)); await rejects(() => slmePercentToFraction(100.01));
    const { model, features, request } = await setup(hash, services, 'slme'), result = await assessPhotovoltaicCandidate(model, features, request);
    assert(result.outputs.performance.unit === null && result.outputs.performance.value === null);
  });
}
