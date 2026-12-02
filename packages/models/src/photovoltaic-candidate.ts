import { modelData, type AdmittedModel } from './admission.ts';
import { evaluateModel } from './coefficients.ts';
import { featuresData, type NativeFeatures } from './features.ts';
import { bounded, freeze, type ModelOutput, type ModelOutputV2 } from './manifest.ts';

export interface PVCandidateRequest {
  candidateId: string;
  /** Exact input identity emitted by prepareHypotheticalFeatures. */
  inputSHA256: string;
  temperatureK: number;
  thicknessM: number;
  spectrumSHA256: string;
  orientation: 'isotropic-polycrystal';
}
export interface PVAssessmentOutput {
  status: 'supported' | 'abstain';
  reason: string | null;
  value: number | null;
  unit: 'eV' | 'eV/atom' | '1' | null;
  interval: null | { lower: number; upper: number };
  outputId: string | null;
  methodId: string | null;
  methodVersion: string | null;
  target: string | null;
  modelId: string | null;
  modelVersion: string | null;
  modelSHA256: string | null;
  coefficientsSHA256: string | null;
  featuresSHA256: string | null;
  vectorSHA256: string | null;
  contextSHA256: string | null;
  predictionSHA256: string | null;
  validationReceiptSHA256: string | null;
  calibrationSHA256: string | null;
  scope: AdmittedModel['scope'] | null;
  rights: null | { data: string; coefficients: string; descriptors: string; references: string; noticeSHA256: string };
  datasetSHA256s: readonly string[];
  datasetRightsSHA256s: readonly string[];
  inputSHA256: string | null;
  inputSubjectKind: NativeFeatures['subject']['kind'] | null;
  geometry: NativeFeatures['geometry'] | null;
  conditions: Readonly<Record<string, number>> | null;
  context: Readonly<Record<string, string>> | null;
  limitations: readonly string[];
}
export interface PVAssessment {
  schemaVersion: 1;
  candidateId: string;
  inputSHA256: string;
  status: 'supported' | 'partial' | 'abstain';
  outputs: { bandgap: PVAssessmentOutput; stability: PVAssessmentOutput; performance: PVAssessmentOutput };
  limitations: readonly string[];
}

const HASH = /^[a-f0-9]{64}$/;
const id = /^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,159}$/;
const baseLimitations = Object.freeze([
  'This adapter consumes an admitted native prediction; it trains no model and performs no scientific calculation.',
  'Formation energy is not phase stability; the versioned PV stability target is energy above a declared competing-phase reference hull.',
  'A scalar predicted SLME is fixed to one recorded spectrum, thickness, temperature and averaging convention; it cannot produce a thickness sweep or achieved cell efficiency.',
  'Composition-only predictions cannot distinguish polymorphs, crystal structures, morphology or orientation-dependent behavior.',
  'Predicted energy above hull is relative to its declared reference set; its identity/coverage metadata is not independent proof of a complete phase universe or thermodynamic ground state.',
  'Spectral integration belongs to the separate CD-058 SLME path and is not substituted here.'
]);
function fail(field: string): never { const error = new TypeError(`CD-059 photovoltaic input rejected: ${field}`); Object.assign(error, { code: 'PV_CANDIDATE_REJECTED', field }); throw error; }
function closed(raw: unknown, fields: readonly string[]): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('object');
  const value = raw as Record<string, unknown>;
  if (Object.keys(value).length !== fields.length || fields.some(field => !Object.hasOwn(value, field))) fail('fields');
  return value;
}
function number(value: unknown, field: string, minimum = 0, maximum = 1e150): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) fail(field);
}
function text(value: unknown, field: string, pattern?: RegExp): asserts value is string {
  if (typeof value !== 'string' || value.length === 0 || value.trim() !== value || value.length > 160 || pattern && !pattern.test(value)) fail(field);
}
function scaleSlmeToFraction(value: number, scale: 'fraction' | 'percent'): number {
  number(value, 'slme.value', 0, scale === 'percent' ? 100 : 1);
  return scale === 'percent' ? value / 100 : value;
}
type Uncertainty = ModelOutput['uncertainty'] | ModelOutputV2['uncertainty'];
function uncertainty(u: Uncertainty, value: number): { interval: null | { lower: number; upper: number }; calibrationSHA256: string | null } {
  if (u.kind === 'unknown') return { interval: null, calibrationSHA256: null };
  if (u.kind === 'empirical-interval') return { interval: { lower: value - u.minus, upper: value + u.plus }, calibrationSHA256: u.calibrationSHA256 };
  if (u.kind === 'empirical-interval-v2') return { interval: { lower: value - u.minus, upper: value + u.plus }, calibrationSHA256: u.calibrationSHA256 };
  return { interval: null, calibrationSHA256: null };
}
function blank(reason: string, candidateId: string, inputSHA256: string, limitations: readonly string[] = baseLimitations): PVAssessmentOutput {
  return freeze({ status: 'abstain', reason, value: null, unit: null, interval: null, outputId: null, methodId: null, methodVersion: null, target: null,
    modelId: null, modelVersion: null, modelSHA256: null, coefficientsSHA256: null, featuresSHA256: null, vectorSHA256: null, contextSHA256: null,
    predictionSHA256: null, validationReceiptSHA256: null, calibrationSHA256: null, scope: null, rights: null, datasetSHA256s: Object.freeze([]), datasetRightsSHA256s: Object.freeze([]),
    inputSHA256: HASH.test(inputSHA256) ? inputSHA256 : null, inputSubjectKind: null, geometry: null, conditions: null, context: null, limitations });
}
function provenance(model: AdmittedModel, output: ModelOutput | ModelOutputV2, features: NativeFeatures, value: number,
  interval: { lower: number; upper: number } | null, reason: string | null): PVAssessmentOutput {
  const data = modelData(model), uncertaintyData = uncertainty(output.uncertainty, value);
  const outputData = { status: reason ? 'abstain' as const : 'supported' as const, reason, value: reason ? null : value,
    unit: reason ? null : output.unit as PVAssessmentOutput['unit'], interval: reason ? null : interval,
    outputId: output.id, methodId: output.methodId, methodVersion: output.methodVersion, target: output.target, modelId: model.id, modelVersion: model.version,
    modelSHA256: model.sha256, coefficientsSHA256: null, featuresSHA256: null, vectorSHA256: features.vectorSHA256, contextSHA256: features.contextSHA256,
    predictionSHA256: null, validationReceiptSHA256: data.manifest.validationReceiptSHA256,
    calibrationSHA256: uncertaintyData.calibrationSHA256, scope: model.scope,
    rights: { data: data.manifest.rights.data, coefficients: data.manifest.rights.coefficients,
      descriptors: data.manifest.rights.descriptors, references: data.manifest.rights.references, noticeSHA256: data.manifest.rights.noticeSHA256 },
    datasetSHA256s: Object.freeze(data.manifest.training.datasets.map(dataset => dataset.sha256)),
    datasetRightsSHA256s: Object.freeze(data.manifest.training.datasets.map(dataset => dataset.rightsSHA256)), inputSHA256: features.inputSHA256,
    inputSubjectKind: features.subject.kind, geometry: features.geometry,
    conditions: freeze({ ...features.conditions }) as Readonly<Record<string, number>>,
    context: freeze({ ...features.context }) as Readonly<Record<string, string>>, limitations: baseLimitations };
  return freeze(outputData);
}

function modelOutputReason(model: AdmittedModel, output: ModelOutput | ModelOutputV2, request: PVCandidateRequest, features: NativeFeatures): string | null {
  const data = modelData(model), manifest = data.manifest, rights = manifest.rights;
  if (features.modelSHA256 !== model.sha256 || features.subject.id !== request.candidateId || features.inputSHA256 !== request.inputSHA256) return 'CANDIDATE_OR_SOURCE_BINDING_MISMATCH';
  if (features.status !== 'prepared') return 'MODEL_INPUT_NOT_PREPARED';
  if (features.subject.kind !== manifest.domain.subject) return 'MODEL_SUBJECT_KIND_MISMATCH';
  if (features.conditions.temperatureK !== undefined && features.conditions.temperatureK !== request.temperatureK) return 'RUNTIME_TEMPERATURE_MISMATCH';
  if (output.metric === 'band_gap_fundamental') {
    if (output.unit !== 'eV') return 'BANDGAP_METHOD_OR_UNIT_UNSUPPORTED';
    if (model.scope !== 'independently-observed') return 'SYNTHETIC_OR_UNQUALIFIED_MODEL';
    if (rights.data !== 'permitted' || rights.coefficients !== 'permitted' || rights.descriptors !== 'permitted' || rights.references !== 'permitted') return 'MODEL_RIGHTS_UNRESOLVED';
    return null;
  }
  if (output.metric === 'formation_energy') return 'FORMATION_ENERGY_IS_NOT_PHASE_STABILITY';
  if (output.metric === 'energy_above_hull') {
    const referenceKeys = ['energyCorrectionId', 'energyCorrectionVersion', 'competingPhaseSetId', 'competingPhaseSetVersion', 'competingPhaseSetSHA256', 'competingPhaseCoverageSHA256'] as const;
    if (output.unit !== 'eV/atom' || output.bounds.min < 0) return 'EHULL_METHOD_OR_UNIT_UNSUPPORTED';
    if (manifest.domain.context.thermodynamicTreatment !== 'static-electronic-calculation-no-temperature-model'
        || referenceKeys.some(key => typeof manifest.domain.context[key] !== 'string' || features.context[key] !== manifest.domain.context[key])) return 'EHULL_REFERENCE_CONTEXT_MISMATCH';
    if (model.scope !== 'independently-observed') return 'SYNTHETIC_OR_UNQUALIFIED_MODEL';
    if (rights.data !== 'permitted' || rights.coefficients !== 'permitted' || rights.descriptors !== 'permitted' || rights.references !== 'permitted') return 'MODEL_RIGHTS_UNRESOLVED';
    return null;
  }
  if (output.metric !== 'predicted_slme' || output.unit !== '1') return 'TARGET_IS_NOT_SUPPORTED_PV_OUTPUT';
  const domain = manifest.domain, thickness = domain.conditionBounds.thicknessM, temperature = domain.conditionBounds.temperatureK;
  if (!thickness || thickness.min !== thickness.max || thickness.min !== request.thicknessM
      || !temperature || temperature.min !== temperature.max || temperature.min !== request.temperatureK) return 'FIXED_SLME_CONDITIONS_NOT_EXACT';
  if (domain.context.spectrumSHA256 !== request.spectrumSHA256 || features.context.spectrumSHA256 !== request.spectrumSHA256) return 'SLME_SPECTRUM_MISMATCH';
  if (request.orientation !== 'isotropic-polycrystal' || domain.context.averaging !== 'isotropic-polycrystal' || features.context.averaging !== request.orientation
      || domain.context.direction !== request.orientation || features.context.direction !== request.orientation) return 'SLME_ORIENTATION_UNSUPPORTED';
  if (Object.keys(features.conditions).some(key => key !== 'temperatureK' && key !== 'thicknessM')) return 'SLME_EXTRA_RUNTIME_CONDITION';
  if (features.conditions.temperatureK !== request.temperatureK || features.conditions.thicknessM !== request.thicknessM) return 'SLME_RUNTIME_CONDITIONS_MISMATCH';
  if (model.scope !== 'independently-observed') return 'SYNTHETIC_OR_UNQUALIFIED_MODEL';
  if (rights.data !== 'permitted' || rights.coefficients !== 'permitted' || rights.descriptors !== 'permitted' || rights.references !== 'permitted') return 'MODEL_RIGHTS_UNRESOLVED';
  if (valueOutsideOutput(output, output.metric)) return 'SLME_VALUE_OUT_OF_RANGE';
  return null;
}
function valueOutsideOutput(output: ModelOutput | ModelOutputV2, metric: string): boolean {
  return metric === 'predicted_slme' && (output.bounds.min < 0 || output.bounds.max > 1);
}

/** Consumes trusted NativeFeatures and evaluates an admitted model internally.
 * No caller-supplied prediction, admission flag, rights flag or model hash can grant support.
 */
export async function assessPhotovoltaicCandidate(model: AdmittedModel, features: NativeFeatures, rawRequest: unknown): Promise<PVAssessment> {
  bounded(rawRequest, 4096);
  const request = closed(JSON.parse(JSON.stringify(rawRequest)), ['candidateId', 'inputSHA256', 'temperatureK', 'thicknessM', 'spectrumSHA256', 'orientation']);
  text(request.candidateId, 'candidateId', id); text(request.inputSHA256, 'inputSHA256', HASH); text(request.spectrumSHA256, 'spectrumSHA256', HASH);
  number(request.temperatureK, 'temperatureK', Number.MIN_VALUE, 5000); number(request.thicknessM, 'thicknessM', Number.MIN_VALUE, 1);
  if (request.orientation !== 'isotropic-polycrystal') fail('orientation');
  const context: PVCandidateRequest = { candidateId: request.candidateId, inputSHA256: request.inputSHA256, temperatureK: request.temperatureK,
    thicknessM: request.thicknessM, spectrumSHA256: request.spectrumSHA256, orientation: request.orientation };
  const data = modelData(model);
  // This WeakMap lookup rejects forged/stale features before prediction. The evaluator repeats the binding.
  featuresData(model, features);
  if (features.subject.id !== request.candidateId || features.inputSHA256 !== request.inputSHA256) {
    const reason = 'CANDIDATE_OR_SOURCE_BINDING_MISMATCH';
    return freeze({ schemaVersion: 1, candidateId: request.candidateId, inputSHA256: request.inputSHA256, status: 'abstain',
      outputs: { bandgap: blank(reason, request.candidateId, request.inputSHA256), stability: blank(reason, request.candidateId, request.inputSHA256), performance: blank(reason, request.candidateId, request.inputSHA256) }, limitations: baseLimitations });
  }
  const prediction = (await evaluateModel(model, [features]))[0];
  if (prediction.status !== 'predicted') {
    const reason = prediction.reasons[0] ?? 'MODEL_ABSTAINED';
    return freeze({ schemaVersion: 1, candidateId: request.candidateId, inputSHA256: request.inputSHA256, status: 'abstain',
      outputs: { bandgap: blank(reason, request.candidateId, request.inputSHA256), stability: blank(reason, request.candidateId, request.inputSHA256), performance: blank(reason, request.candidateId, request.inputSHA256) }, limitations: baseLimitations });
  }
  if (prediction.modelSHA256 !== model.sha256 || prediction.inputSHA256 !== features.inputSHA256 || prediction.vectorSHA256 !== features.vectorSHA256
      || prediction.contextSHA256 !== features.contextSHA256 || prediction.scope !== model.scope) {
    const reason = 'PREDICTION_SOURCE_BINDING_MISMATCH';
    return freeze({ schemaVersion: 1, candidateId: request.candidateId, inputSHA256: request.inputSHA256, status: 'abstain',
      outputs: { bandgap: blank(reason, request.candidateId, request.inputSHA256), stability: blank(reason, request.candidateId, request.inputSHA256), performance: blank(reason, request.candidateId, request.inputSHA256) }, limitations: baseLimitations });
  }
  const byId = new Map(prediction.outputs.map(value => [value.id, value])), assessment: Record<'bandgap' | 'stability' | 'performance', PVAssessmentOutput> = {
    bandgap: blank('BANDGAP_MODEL_HEAD_MISSING', request.candidateId, request.inputSHA256),
    stability: blank('ENERGY_ABOVE_HULL_MODEL_HEAD_UNAVAILABLE', request.candidateId, request.inputSHA256),
    performance: blank('FIXED_SLME_MODEL_HEAD_MISSING', request.candidateId, request.inputSHA256)
  };
  const outputSlot = (metric: string): 'bandgap' | 'stability' | 'performance' | null => metric === 'band_gap_fundamental' ? 'bandgap'
    : metric === 'energy_above_hull' || metric === 'formation_energy' ? 'stability' : metric === 'predicted_slme' ? 'performance' : null;
  const slotCounts = new Map<string, number>();
  for (const output of data.manifest.outputs) { const slot = outputSlot(String(output.metric)); if (slot) slotCounts.set(slot, (slotCounts.get(slot) ?? 0) + 1); }
  for (const output of data.manifest.outputs) {
    const value = byId.get(output.id); if (!value) continue;
    if (value.metric !== output.metric || value.unit !== output.unit || value.methodId !== output.methodId || value.methodVersion !== output.methodVersion || value.target !== output.target
        || JSON.stringify(value.uncertainty) !== JSON.stringify(output.uncertainty)) continue;
    const key = outputSlot(String(output.metric));
    if (!key) continue;
    if ((slotCounts.get(key) ?? 0) > 1) { assessment[key] = blank('AMBIGUOUS_MODEL_HEAD_FOR_PV_TARGET', request.candidateId, request.inputSHA256); continue; }
    const outputPrediction = { ...provenance(model, output, features, value.value, null, 'PREDICTION_NOT_QUALIFIED'), coefficientsSHA256: prediction.coefficientSHA256,
      featuresSHA256: prediction.featuresSHA256, vectorSHA256: prediction.vectorSHA256, contextSHA256: prediction.contextSHA256, predictionSHA256: prediction.outputSHA256 };
    const resultValue = value.value;
    const reason = modelOutputReason(model, output, context, features);
    if (!reason && key === 'performance' && (value.value < 0 || value.value > 1)) {
      assessment[key] = freeze({ ...outputPrediction, reason: 'SLME_VALUE_OUT_OF_RANGE' }); continue;
    }
    const uncertaintyValue = uncertainty(value.uncertainty, resultValue), interval = uncertaintyValue.interval;
    const intervalOutOfPhysicalRange = interval !== null && (interval.lower < output.bounds.min || interval.upper > output.bounds.max
      || key === 'performance' && (interval.lower < 0 || interval.upper > 1));
    if (!reason && intervalOutOfPhysicalRange) {
      assessment[key] = freeze({ ...outputPrediction, reason: key === 'performance' ? 'SLME_INTERVAL_OUT_OF_RANGE' : 'PREDICTION_INTERVAL_OUT_OF_RANGE' });
    } else if (!reason && (value.uncertainty.kind === 'unknown' || !interval || !uncertaintyValue.calibrationSHA256)) {
      assessment[key] = freeze({ ...outputPrediction, reason: 'PREDICTION_INTERVAL_NOT_CALIBRATED' });
    } else {
      assessment[key] = freeze({ ...outputPrediction, status: reason ? 'abstain' : 'supported', reason,
        value: reason ? null : resultValue, unit: reason ? null : output.unit as PVAssessmentOutput['unit'], interval: reason ? null : interval });
    }
  }
  const statuses = [assessment.bandgap.status, assessment.stability.status, assessment.performance.status];
  const status = statuses.every(value => value === 'supported') ? 'supported' : statuses.every(value => value === 'abstain') ? 'abstain' : 'partial';
  return freeze({ schemaVersion: 1, candidateId: request.candidateId, inputSHA256: request.inputSHA256, status,
    outputs: assessment, limitations: baseLimitations });
}

/** Convert an explicitly percent-scaled external source value before native admission. */
export function slmePercentToFraction(percent: number): number { return scaleSlmeToFraction(percent, 'percent'); }
