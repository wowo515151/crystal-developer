import type { CostEvaluation } from '../../economics/src/evaluate.ts';
import { FinancialArithmetic } from '../../economics/src/decimal.ts';
import type { SupportedProductMeasure } from './product-cost.ts';

export interface InspectedAbsorberFilmLot {
  readonly lotId: string;
  readonly targetId: string;
  readonly compositionId: string;
  readonly phaseId: string;
  readonly structureId: string;
  readonly routeOperationIds: readonly string[];
  readonly evaluationId: string;
  readonly priceDate: string;
  readonly inspectionRef: string;
  readonly inspectedAreaM2: string;
  readonly acceptedAreaM2: string;
  readonly rejectedAreaM2: string;
  readonly openReworkAreaM2: string;
}

export interface AbsorberFilmSubjectBinding {
  readonly id: string;
  readonly compositionId: string;
  readonly phaseId: string | null;
  readonly structureId: string | null;
  readonly inputSHA256: string;
}

const KEYS = ['lotId','targetId','compositionId','phaseId','structureId','routeOperationIds','evaluationId','priceDate',
  'inspectionRef','inspectedAreaM2','acceptedAreaM2','rejectedAreaM2','openReworkAreaM2'];
const decimal = (value: unknown): value is string => typeof value === 'string' &&
  /^(?:0|[1-9][0-9]{0,39})(?:\.[0-9]{1,40})?$/.test(value);
const identifier = (value: unknown): value is string => typeof value === 'string' &&
  /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(value);
function calendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number), date = new Date(Date.UTC(year!, month! - 1, day!));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month! - 1 && date.getUTCDate() === day;
}

/** Metadata-only match for one target-linked, inspected accepted film lot. */
export function absorberFilmLotBlocker(raw: unknown, evaluation: CostEvaluation, targetId: string,
  routeOperationIds: readonly string[], subject: AbsorberFilmSubjectBinding,
  density?: SupportedProductMeasure, thickness?: SupportedProductMeasure): string | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'INSPECTED_FILM_LOT_REQUIRED';
  const lot = raw as InspectedAbsorberFilmLot;
  if (Object.keys(lot).length !== KEYS.length || !KEYS.every(key => Object.hasOwn(lot, key))) return 'FILM_LOT_DECLARATION_INVALID';
  if (![lot.lotId, lot.targetId, lot.compositionId, lot.phaseId, lot.structureId, lot.evaluationId, lot.inspectionRef].every(identifier) ||
      !Array.isArray(lot.routeOperationIds) || !lot.routeOperationIds.length || !lot.routeOperationIds.every(identifier) ||
      new Set(lot.routeOperationIds).size !== lot.routeOperationIds.length ||
      !calendarDate(lot.priceDate) || ![
        lot.inspectedAreaM2, lot.acceptedAreaM2, lot.rejectedAreaM2, lot.openReworkAreaM2
      ].every(decimal)) return 'FILM_LOT_DECLARATION_INVALID';
  if (evaluation.id !== lot.evaluationId || evaluation.priceDate !== lot.priceDate ||
      evaluation.completeness !== 'scenario_total' || !evaluation.financiallyRankable)
    return 'FILM_COMPLETE_DATED_SCENARIO_REQUIRED';
  if (lot.targetId !== targetId || lot.compositionId !== subject.compositionId || lot.phaseId !== subject.phaseId ||
      lot.structureId !== subject.structureId || subject.phaseId === null || subject.structureId === null ||
      subject.id !== subject.structureId) return 'FILM_CANDIDATE_SUBJECT_MISMATCH';
  const target = evaluation.projectedFlow.targets.find(row => row.id === targetId);
  const targetFlow = evaluation.flow.targets.find(row => row.id === targetId);
  if (!target || !targetFlow || evaluation.projectedFlow.targets.length !== 1 || evaluation.flow.targets.length !== 1 ||
      target.withdrawals.length !== 1 || target.withdrawals[0].lotId !== lot.lotId)
    return 'FILM_LOT_NOT_EXACTLY_TARGETED';
  if (target.spec.target.compositionId !== lot.compositionId || target.spec.target.phaseMatchPolicy !== 'exact' ||
      target.spec.target.phaseId !== lot.phaseId || target.spec.form.status !== 'known' || target.spec.form.value !== 'film')
    return 'FILM_FORM_COMPOSITION_OR_PHASE_MISMATCH';
  const route = [...routeOperationIds].sort();
  const lotRoute = [...lot.routeOperationIds].sort();
  if (!route.length || route.length !== lotRoute.length || route.some((id, index) => id !== lotRoute[index]) ||
      evaluation.projectedFlow.operations.length !== route.length)
    return 'FILM_ROUTE_IDENTITY_MISMATCH';
  const producer = evaluation.projectedFlow.operations.find(operation => operation.outputs.some(output => output.lotId === lot.lotId));
  if (!producer || producer.recipe.steps.at(-1)?.operation !== 'quality-assessment' ||
      !route.includes(producer.id) || !evaluation.projectedFlow.operations.some(operation =>
        route.includes(operation.id) && operation.recipe.steps.some(step => step.operation === 'growth')) ||
      evaluation.projectedFlow.operations.some(operation => operation.feeds.some(feed => feed.lotId === lot.lotId)))
    return 'FILM_TERMINAL_INSPECTION_REQUIRED';
  const arithmetic = new FinancialArithmetic();
  if (arithmetic.compare(lot.openReworkAreaM2, '0') !== 0 || arithmetic.compare(lot.acceptedAreaM2, '0') === 0 ||
      arithmetic.compare(lot.inspectedAreaM2, '0') === 0)
    return 'FILM_ACCEPTANCE_OR_REWORK_UNRESOLVED';
  if (arithmetic.compare(arithmetic.add(lot.acceptedAreaM2, lot.rejectedAreaM2), lot.inspectedAreaM2) !== 0)
    return 'FILM_AREA_RECONCILIATION_FAILED';
  if (!density || !thickness || ![density.evidence.references, thickness.evidence.references].every(refs =>
      Array.isArray(refs) && refs.includes(lot.inspectionRef))) return 'FILM_MEASURE_INSPECTION_MISMATCH';
  if (!evaluation.acceptedMassKg || evaluation.acceptedMassKg.status !== 'known' ||
      !targetFlow.acceptedMass || !decimal(targetFlow.acceptedMass.value) ||
      arithmetic.compare(targetFlow.acceptedMass.value, '0') === 0 ||
      arithmetic.compare(evaluation.acceptedMassKg.value, targetFlow.acceptedMass.value) !== 0) return 'FILM_ACCEPTED_MASS_UNKNOWN';
  const impliedArea = arithmetic.div(evaluation.acceptedMassKg.value,
    arithmetic.mul(density.value, thickness.value));
  if (arithmetic.compare(impliedArea, lot.acceptedAreaM2) !== 0) return 'FILM_ACCEPTED_AREA_DENOMINATOR_MISMATCH';
  return undefined;
}
