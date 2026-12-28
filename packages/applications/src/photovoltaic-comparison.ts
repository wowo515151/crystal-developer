import { inspectJson } from '../../contracts/src/json.ts';
import type { AdmittedModel } from '../../models/src/admission.ts';
import type { NativeFeatures } from '../../models/src/features.ts';
import { assessPhotovoltaicCandidate, type PVAssessment, type PVAssessmentOutput, type PVCandidateRequest } from '../../models/src/photovoltaic-candidate.ts';
import type { DecimalConstructor } from '../../economics/src/decimal.ts';
import type { CostEvaluation, EconomicsEngine } from '../../economics/src/evaluate.ts';
import type { ProcessContracts } from '../../core/src/process.ts';
import { deriveApplicationProductCostContext } from './product-form-cost-context.ts';
import { absorberFilmLotBlocker, type InspectedAbsorberFilmLot } from './absorber-film-lot.ts';
import type { ProductCostBasis, SupportedProductMeasure } from './product-cost.ts';
import { photovoltaicComparisonBoundary } from './photovoltaic-comparison-boundary.mjs';

export interface PVScreeningConditions {
  readonly temperatureK: number;
  readonly thicknessM: number;
  readonly spectrumSHA256: string;
  readonly orientation: 'isotropic-polycrystal';
}
export interface PVComparisonCostInput {
  readonly evaluation: CostEvaluation;
  readonly targetId: string;
  readonly density: SupportedProductMeasure | null;
  readonly thickness: SupportedProductMeasure | null;
  readonly filmLot?: InspectedAbsorberFilmLot | null;
}
export interface PVComparisonCandidateInput {
  readonly id: string;
  readonly model: AdmittedModel;
  readonly features: NativeFeatures;
  readonly request: PVCandidateRequest;
  readonly cost: PVComparisonCostInput | null;
}
export interface PVComparisonServices {
  readonly economics: Pick<EconomicsEngine, 'rank'>;
  readonly Decimal: DecimalConstructor;
  readonly processContracts: Pick<ProcessContracts, 'validateProvenance'>;
}
export interface PVComparisonRow {
  readonly id: string;
  readonly subjectBinding: { readonly kind: 'composition' | 'structure'; readonly id: string; readonly compositionId: string;
    readonly phaseId: string | null; readonly structureId: string | null; readonly inputSHA256: string };
  readonly assessment: PVAssessment;
  readonly qualification: { readonly status: 'not-established'; readonly gaps: readonly string[] };
  readonly activeLayerCostPerAcceptedM2: ProductCostBasis | null;
  readonly activeLayerCostReason: string | null;
  readonly inspectedFilmLot: Pick<InspectedAbsorberFilmLot, 'lotId' | 'targetId' | 'compositionId' | 'phaseId' | 'structureId' |
    'routeOperationIds' | 'evaluationId' | 'priceDate' | 'inspectionRef' | 'acceptedAreaM2'> | null;
  readonly activeLayerCostPerSLMEScreeningWatt: {
    readonly status: 'unavailable';
    readonly value: null;
    readonly unit: null;
    readonly costBoundary: 'material-proxy' | 'process-scenario-cost-basis' | 'unavailable';
    readonly efficiencyAssumption: 'not-applied';
    readonly reason: 'SLME_SCREENING_OUTPUT_UNAVAILABLE' | 'EXACT_SLME_POWER_DENOMINATOR_NOT_BOUND';
    readonly limitation: string;
  };
}
export interface PVComparisonResult {
  readonly schemaVersion: 1;
  readonly comparisonId: string;
  readonly screeningConditions: 'matched' | 'mismatched';
  readonly status: 'matched-screening-comparison' | 'not-comparable';
  readonly conditions: PVScreeningConditions;
  readonly rows: readonly PVComparisonRow[];
  readonly pairwise: readonly { readonly leftId: string; readonly rightId: string; readonly nominalScreeningDifference: number; readonly unit: '1' }[];
  readonly reasons: readonly string[];
  readonly limitations: readonly string[];
  readonly interpretation: typeof photovoltaicComparisonBoundary;
}

const LIMITATIONS = Object.freeze([
  'This comparison uses only native predicted-SLME outputs with the same model hash, target, method, fixed conditions and calibration binding; a matched result is not scientific acceptance.',
  'Predicted SLME is an intrinsic screening metric, not measured module efficiency or achieved device power. No module-efficiency gain is calculated.',
  'Area cost is the existing cost engine result for an accepted film target, converted with independently supported density and thickness; it is not a complete cell or module cost.',
  'The cost join checks the native composition identifier, film form and thickness. It does not independently establish cross-source composition equivalence or turn a scenario cost into a measured candidate fact.',
  'Modeled-watt cost is withheld until the exact power denominator from the same SLME reference integration is bound. A separate full-spectrum power value is not substituted.',
  'Synthetic, missing, unsupported, uncalibrated or context-mismatched scientific outputs remain withheld.'
]);
const HASH = /^[a-f0-9]{64}$/;
function reject(field: string): never { const error = new TypeError(`PV comparison input rejected: ${field}`); Object.assign(error, { code: 'PV_COMPARISON_REJECTED', field }); throw error; }
function object(value: unknown, fields: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) reject('object');
  const data = value as Record<string, unknown>;
  if (Object.keys(data).length !== fields.length || fields.some(field => !Object.hasOwn(data, field))) reject('fields');
  return data;
}
function objectWithOptional(value: unknown, required: readonly string[], optional: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) reject('object');
  const data = value as Record<string, unknown>, keys = Object.keys(data), allowed = [...required, ...optional];
  if (required.some(field => !Object.hasOwn(data, field)) || keys.some(field => !allowed.includes(field))) reject('fields');
  return data;
}
function text(value: unknown, field: string): asserts value is string { if (typeof value !== 'string' || !value.trim() || value.length > 160) reject(field); }
function finite(value: unknown, field: string, minimum: number, maximum: number): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) reject(field);
}
function frozenCopy<T>(value: T): T {
  const result = JSON.parse(JSON.stringify(value)) as T;
  const freeze = (item: unknown): void => { if (item && typeof item === 'object' && !Object.isFrozen(item)) { for (const child of Object.values(item)) freeze(child); Object.freeze(item); } };
  freeze(result); return result;
}
function sameConditions(a: PVCandidateRequest, b: PVScreeningConditions): boolean {
  return a.temperatureK === b.temperatureK && a.thicknessM === b.thicknessM && a.spectrumSHA256 === b.spectrumSHA256 && a.orientation === b.orientation;
}
function comparisonFingerprint(value: PVAssessmentOutput): string | null {
  if (value.status !== 'supported' || value.value === null || value.unit !== '1' || value.interval === null
      || !value.modelSHA256 || !value.outputId || !value.methodId || !value.methodVersion || !value.target
      || !value.calibrationSHA256 || !value.context || !value.conditions) return null;
  return JSON.stringify({ modelSHA256: value.modelSHA256, outputId: value.outputId, methodId: value.methodId, methodVersion: value.methodVersion,
    target: value.target, unit: value.unit, calibrationSHA256: value.calibrationSHA256,
    spectrumSHA256: value.context.spectrumSHA256, direction: value.context.direction, averaging: value.context.averaging,
    temperatureK: value.conditions.temperatureK, thicknessM: value.conditions.thicknessM });
}
function unavailablePower(reason: PVComparisonRow['activeLayerCostPerSLMEScreeningWatt']['reason'], areaCost: ProductCostBasis | null) {
  return Object.freeze({ status: 'unavailable' as const, value: null, unit: null,
    costBoundary: areaCost?.scope ?? 'unavailable' as const, efficiencyAssumption: 'not-applied' as const, reason,
    limitation: 'Requires the exact powerEstimateWPerM2 denominator from the same admitted/reference-bound SLME integration and its matching spectrum; this model-result adapter does not expose that binding.' });
}
function deriveAreaCost(candidate: PVComparisonCandidateInput, services: PVComparisonServices): {
  readonly basis: ProductCostBasis | null; readonly reason: string | null; readonly filmLot: PVComparisonRow['inspectedFilmLot'];
} {
  if (!candidate.cost) return { basis: null, reason: 'PROCESS_COST_EVALUATION_NOT_PROVIDED', filmLot: null };
  if (candidate.features.subject.kind !== 'structure' || candidate.features.subject.id !== candidate.features.subject.structureId ||
      !candidate.features.subject.phaseId || candidate.features.inputSHA256 !== candidate.request.inputSHA256)
    return { basis: null, reason: 'ELIGIBLE_STRUCTURE_PHASE_BINDING_REQUIRED', filmLot: null };
  if (!candidate.cost.filmLot) return { basis: null, reason: 'INSPECTED_FILM_LOT_REQUIRED', filmLot: null };
  if (!candidate.cost.thickness || Number(candidate.cost.thickness.value) !== candidate.request.thicknessM)
    return { basis: null, reason: 'FILM_THICKNESS_CONDITION_MISMATCH', filmLot: null };
  const target = candidate.cost.evaluation.projectedFlow.targets.find(item => item.id === candidate.cost!.targetId);
  const targetTemperature = target?.spec.propertyConditions.temperature;
  if (!targetTemperature || targetTemperature.unit !== 'K' || targetTemperature.value !== candidate.request.temperatureK)
    return { basis: null, reason: 'FILM_TEMPERATURE_CONDITION_MISMATCH', filmLot: null };
  const cost = deriveApplicationProductCostContext({ profile: 'absorber-film', evaluation: candidate.cost.evaluation,
    targetId: candidate.cost.targetId, density: candidate.cost.density ?? undefined,
    thickness: candidate.cost.thickness ?? undefined }, services);
  if (cost.status !== 'known' || !cost.basis) return { basis: null, reason: cost.reasons.join('|') || 'FILM_PRODUCT_COST_UNAVAILABLE', filmLot: null };
  const subject = { id: candidate.features.subject.id, compositionId: candidate.features.subject.compositionId,
    phaseId: candidate.features.subject.phaseId, structureId: candidate.features.subject.structureId,
    inputSHA256: candidate.features.inputSHA256 };
  const blocker = absorberFilmLotBlocker(candidate.cost.filmLot, candidate.cost.evaluation, candidate.cost.targetId,
    cost.routeOperationIds, subject, candidate.cost.density ?? undefined, candidate.cost.thickness ?? undefined);
  if (blocker) return { basis: null, reason: blocker, filmLot: null };
  const lot = candidate.cost.filmLot;
  return { basis: cost.basis, reason: null, filmLot: { lotId: lot.lotId, targetId: lot.targetId,
    compositionId: lot.compositionId, phaseId: lot.phaseId, structureId: lot.structureId,
    routeOperationIds: [...lot.routeOperationIds], evaluationId: lot.evaluationId, priceDate: lot.priceDate,
    inspectionRef: lot.inspectionRef, acceptedAreaM2: lot.acceptedAreaM2 } };
}

/**
 * Compare only independently evaluated native model outputs. All model calls
 * happen here; caller-supplied result DTOs, measured efficiencies and arbitrary
 * watt denominators are not accepted. The existing cost engine remains the
 * sole financial evaluator.
 */
export async function comparePhotovoltaicCandidates(raw: unknown, services: PVComparisonServices): Promise<PVComparisonResult> {
  inspectJson(raw, { maxBytes: 16 * 1024 * 1024, maxDepth: 48, maxNodes: 400000, maxArrayLength: 20000, maxProperties: 128 });
  const data = object(raw, ['schemaVersion', 'comparisonId', 'conditions', 'candidates']);
  if (data.schemaVersion !== 1) reject('schemaVersion'); text(data.comparisonId, 'comparisonId');
  const rawConditions = object(data.conditions, ['temperatureK', 'thicknessM', 'spectrumSHA256', 'orientation']);
  finite(rawConditions.temperatureK, 'temperatureK', Number.MIN_VALUE, 5000); finite(rawConditions.thicknessM, 'thicknessM', Number.MIN_VALUE, 1);
  if (typeof rawConditions.spectrumSHA256 !== 'string' || !HASH.test(rawConditions.spectrumSHA256) || rawConditions.orientation !== 'isotropic-polycrystal') reject('conditions');
  const conditions = frozenCopy(rawConditions) as unknown as PVScreeningConditions, comparisonId = data.comparisonId as string;
  if (!Array.isArray(data.candidates) || data.candidates.length < 2 || data.candidates.length > 16) reject('candidates');
  const ids = new Set<string>();
  const candidates = data.candidates.map(rawCandidate => {
    const row = object(rawCandidate, ['id', 'model', 'features', 'request', 'cost']);
    text(row.id, 'candidate.id'); if (ids.has(row.id)) reject('candidate.duplicateId'); ids.add(row.id);
    const requestSnapshot = JSON.parse(JSON.stringify(row.request)) as PVCandidateRequest;
    const request = object(requestSnapshot, ['candidateId', 'inputSHA256', 'temperatureK', 'thicknessM', 'spectrumSHA256', 'orientation']);
    if (request.candidateId !== row.id) reject('candidate.requestIdentity');
    const costData = row.cost === null ? null : objectWithOptional(row.cost,
      ['evaluation', 'targetId', 'density', 'thickness'], ['filmLot']);
    if (costData) text(costData.targetId, 'cost.targetId');
    const costSnapshot: PVComparisonCostInput | null = costData ? Object.freeze({
      evaluation: frozenCopy(costData.evaluation) as CostEvaluation, targetId: costData.targetId as string,
      density: costData.density === null ? null : frozenCopy(costData.density) as SupportedProductMeasure,
      thickness: costData.thickness === null ? null : frozenCopy(costData.thickness) as SupportedProductMeasure,
      filmLot: costData.filmLot === undefined || costData.filmLot === null ? null : frozenCopy(costData.filmLot) as InspectedAbsorberFilmLot
    }) : null;
    const candidate: PVComparisonCandidateInput = { id: row.id, model: row.model as AdmittedModel, features: row.features as NativeFeatures,
      request: requestSnapshot, cost: costSnapshot };
    return candidate;
  });
  const rowResults: PVComparisonRow[] = [];
  const reasons = new Set<string>();
  const outputs: PVAssessmentOutput[] = [];
  let screeningConditionsMatch = true;
  for (const candidate of candidates) {
    if (!sameConditions(candidate.request, conditions)) { screeningConditionsMatch = false; reasons.add('SCREENING_CONDITIONS_MISMATCH'); }
    const assessment = await assessPhotovoltaicCandidate(candidate.model, candidate.features, candidate.request);
    const performance = assessment.outputs.performance; outputs.push(performance);
    if (performance.status !== 'supported') reasons.add(performance.reason ?? 'SLME_SCREENING_OUTPUT_UNAVAILABLE');
    const area = deriveAreaCost(candidate, services), areaCost = area.basis;
    const activeLayerCostReason = area.reason;
    // A matched screening comparison alone cannot qualify a material or device.
    const gaps = ['bandgap', 'stability', 'performance'].flatMap(key => {
      const output = assessment.outputs[key as keyof PVAssessment['outputs']];
      return output.status === 'supported' ? [] : [key + ':' + (output.reason ?? 'OUTPUT_UNAVAILABLE')];
    });
    gaps.push('INDEPENDENT_PHYSICAL_QUALIFICATION_NOT_ESTABLISHED');
    if (activeLayerCostReason) gaps.push(activeLayerCostReason);
    rowResults.push(Object.freeze({ id: candidate.id, subjectBinding: Object.freeze({ kind: candidate.features.subject.kind,
      id: candidate.features.subject.id, compositionId: candidate.features.subject.compositionId,
      phaseId: candidate.features.subject.phaseId, structureId: candidate.features.subject.structureId,
      inputSHA256: candidate.features.inputSHA256 }), assessment,
      qualification: Object.freeze({ status: 'not-established' as const, gaps: Object.freeze(gaps) }), activeLayerCostPerAcceptedM2: areaCost,
      activeLayerCostReason, inspectedFilmLot: area.filmLot,
      activeLayerCostPerSLMEScreeningWatt: unavailablePower(performance.status === 'supported' ? 'EXACT_SLME_POWER_DENOMINATOR_NOT_BOUND' : 'SLME_SCREENING_OUTPUT_UNAVAILABLE', areaCost) }));
  }
  const fingerprints = outputs.map(comparisonFingerprint), allComparable = fingerprints.every(Boolean)
    && fingerprints.every(value => value === fingerprints[0]) && !reasons.has('SCREENING_CONDITIONS_MISMATCH');
  const pairwise = allComparable ? candidates.flatMap((left, i) => candidates.slice(i + 1).map((right, j) => Object.freeze({
    leftId: left.id, rightId: right.id, nominalScreeningDifference: outputs[i + 1 + j].value! - outputs[i].value!, unit: '1' as const
  }))) : [];
  if (!allComparable && fingerprints.every(Boolean) && !fingerprints.every(value => value === fingerprints[0])) reasons.add('TARGET_METHOD_MODEL_OR_CALIBRATION_BINDING_MISMATCH');
  const status = allComparable ? 'matched-screening-comparison' : 'not-comparable';
  return frozenCopy({ schemaVersion: 1 as const, comparisonId, screeningConditions: screeningConditionsMatch ? 'matched' as const : 'mismatched' as const, status,
    conditions, rows: rowResults, pairwise,
    reasons: [...reasons], limitations: LIMITATIONS, interpretation: photovoltaicComparisonBoundary });
}
