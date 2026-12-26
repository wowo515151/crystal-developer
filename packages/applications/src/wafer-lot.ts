import type { CostEvaluation } from '../../economics/src/evaluate.ts';
import type { SupportedProductMeasure } from './product-cost.ts';

export interface WaferLot {
  readonly lotId: string;
  readonly grade: string;
  readonly routeOperationIds: readonly string[];
  readonly priceDate: string;
  readonly evaluationId: string;
  readonly inspectionRef: string;
  readonly inspectedPieces: string;
  readonly acceptedPieces: string;
  readonly rejectedPieces: string;
  readonly openReworkPieces: string;
}

function pieces(value: unknown): value is string {
  return typeof value === 'string' && /^(0|[1-9][0-9]{0,39})$/.test(value);
}

// Internal, after JSON inspection. These declarations never replace the issued
// economics rank, supported piece evidence and full flow checks at the caller.
export function waferLotBlocker(raw: unknown, evaluation: CostEvaluation, targetId: string,
  operations: readonly string[], count?: SupportedProductMeasure): string | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'WAFER_LOT_EVIDENCE_MISSING';
  const lot = raw as WaferLot;
  const fields = ['lotId', 'grade', 'routeOperationIds', 'priceDate', 'evaluationId', 'inspectionRef',
    'inspectedPieces', 'acceptedPieces', 'rejectedPieces', 'openReworkPieces'];
  if (Object.keys(lot).length !== fields.length || !fields.every(k => Object.hasOwn(lot, k)) ||
      ![lot.lotId, lot.grade, lot.priceDate, lot.evaluationId, lot.inspectionRef].every(
        v => typeof v === 'string' && v.length > 0 && v.length <= 256 && v === v.trim()) ||
      ![lot.inspectedPieces, lot.acceptedPieces, lot.rejectedPieces, lot.openReworkPieces].every(pieces))
    return 'WAFER_LOT_DECLARATION_INVALID';
  if (evaluation.id !== lot.evaluationId || evaluation.priceDate !== lot.priceDate ||
      evaluation.completeness !== 'scenario_total' || !evaluation.financiallyRankable)
    return 'WAFER_COMPLETE_DATED_SCENARIO_REQUIRED';
  const target = evaluation.projectedFlow.targets.find(t => t.id === targetId);
  const result = evaluation.flow.targets.find(t => t.id === targetId);
  if (!target || !result || evaluation.projectedFlow.targets.length !== 1 || evaluation.flow.targets.length !== 1 ||
      target.withdrawals.length !== 1 || target.withdrawals[0].lotId !== lot.lotId)
    return 'WAFER_LOT_NOT_EXACTLY_TARGETED';
  if (target.spec.form.status !== 'known' || target.spec.form.value !== 'wafer' ||
      target.spec.grade.status !== 'known' || target.spec.grade.value !== lot.grade)
    return 'WAFER_FORM_OR_GRADE_MISMATCH';
  if (!Array.isArray(lot.routeOperationIds) || !operations.length || operations.length !== lot.routeOperationIds.length ||
      new Set(lot.routeOperationIds).size !== operations.length ||
      operations.some(id => !lot.routeOperationIds.includes(id)) || evaluation.projectedFlow.operations.length !== operations.length)
    return 'WAFER_ROUTE_IDENTITY_MISMATCH';
  const producer = evaluation.projectedFlow.operations.find(o => o.outputs.some(output => output.lotId === lot.lotId));
  if (!producer || producer.recipe.steps[0]?.operation !== 'quality-assessment' || producer.outputs.length !== 1 ||
      producer.outputs[0].disposition !== 'inventory' || evaluation.projectedFlow.operations.some(o => o.feeds.some(f => f.lotId === lot.lotId)))
    return 'WAFER_TERMINAL_INSPECTION_REQUIRED';
  if (lot.acceptedPieces === '0' || !result.acceptedMass || result.acceptedMass.value === '0')
    return 'WAFER_ALL_REJECTED_OR_ACCEPTED_LOT_UNKNOWN';
  if (!count || count.value !== lot.acceptedPieces || count.unit !== 'piece' || count.basis !== 'accepted-target:' + targetId ||
      !count.evidence || (count.evidence.status !== 'experimental' && count.evidence.status !== 'supported-model') ||
      !Array.isArray(count.evidence.references) || !count.evidence.references.includes(lot.inspectionRef))
    return 'WAFER_ACCEPTED_PIECE_EVIDENCE_MISMATCH';
  const stock = evaluation.flow.lots.find(l => l.id === lot.lotId);
  const rejected = evaluation.flow.streams.find(s => s.id === lot.lotId + ':rejected' &&
    s.operationId === producer.id && s.category === 'rejected');
  if (lot.openReworkPieces !== '0' || BigInt(lot.inspectedPieces) !== BigInt(lot.acceptedPieces) + BigInt(lot.rejectedPieces) ||
      stock?.available?.value !== '0' || !stock.withdrawn || stock.withdrawn.value === '0' ||
      !rejected?.amount || (rejected.amount.value === '0') !== (lot.rejectedPieces === '0') ||
      evaluation.flow.streams.some(s => s.operationId && !s.amount))
    return 'WAFER_UNCLOSED_REJECT_REWORK_OR_INVENTORY';
  return undefined;
}
