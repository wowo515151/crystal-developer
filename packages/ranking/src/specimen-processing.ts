import type { Specimen } from '../../contracts/generated/dtos.js';
import type { Immutable } from '../../core/src/structures.ts';
import type { ReactionContracts } from '../../core/src/reaction.ts';
import type { RationalArithmetic } from '../../core/src/rational.ts';
import { invalid } from '../../economics/src/decimal.ts';
import type { MaterialFlowContext, MaterialFlowScenario } from '../../core/src/material-flow.ts';
import { buildProducerIndex, canonical, type PlannerCatalogue, type PlannerScope } from '../../planner/src/index.ts';
import type { RankingCheck } from './ranking.ts';

export interface ProcessingBinding { readonly catalogue: PlannerCatalogue; readonly operationProducers: readonly { readonly operationId: string; readonly producerId: string }[] }
export interface ProcessingReview { readonly history: RankingCheck; readonly producers: RankingCheck; readonly selectedProducerIds: readonly string[] | null; readonly historyIds: readonly string[]; readonly scope: PlannerScope | null }

/** Exact source bindings only. An operation ID may be renamed; recipe/reaction payloads and ordered recipe history cannot. */
export function reviewProcessingBinding(specimen: Immutable<Specimen> | null, source: MaterialFlowScenario | null, binding: ProcessingBinding | undefined,
  contracts: ReactionContracts, createArithmetic: () => RationalArithmetic, context: MaterialFlowContext | null, charge: () => void): ProcessingReview {
  const historyIds = source?.operations.map(op => op.recipe.id) ?? [], missing: RankingCheck = { status: 'unknown', reasons: ['Actual source flow/catalogue producer binding is unavailable'] };
  if (binding !== undefined && (!binding || typeof binding !== 'object' || Array.isArray(binding) || Object.keys(binding).sort().join(',') !== 'catalogue,operationProducers' || !Array.isArray(binding.operationProducers) || binding.operationProducers.length > 64)) invalid('Bounded actual processing source binding required');
  if (!source || binding === undefined || !context) return { history: missing, producers: missing, selectedProducerIds: null, historyIds, scope: null };
  const index = buildProducerIndex(binding.catalogue, contracts, createArithmetic, context), used = new Set<string>(), selected: string[] = [], reasons: string[] = [];
  for (const link of binding.operationProducers) {
    charge(); if (!link || typeof link !== 'object' || Array.isArray(link) || Object.keys(link).sort().join(',') !== 'operationId,producerId' || typeof link.operationId !== 'string' || typeof link.producerId !== 'string' || used.has(link.operationId)) invalid('Unique source operation/producer references required');
    used.add(link.operationId); const operation = source.operations.find(op => op.id === link.operationId), producer = index.producers.find(p => p.id === link.producerId);
    if (!operation || !producer) { reasons.push('Referenced source operation or allowed validated catalogue producer is absent'); continue; }
    if (canonical(operation.recipe) !== canonical(producer.recipe) || canonical(operation.reaction) !== canonical(producer.reaction)) { reasons.push('Source recipe/reaction payload differs from its referenced producer'); continue; }
    selected.push(producer.id);
  }
  if (used.size !== source.operations.length || source.operations.some(op => !used.has(op.id))) reasons.push('Every actual source operation requires one producer binding');
  const producers: RankingCheck = { status: reasons.length ? 'fail' : 'pass', reasons };
  const history: RankingCheck = !specimen ? { status: 'unknown', reasons: ['Actual Specimen record is required for processing-history constraints'] }
    : reasons.length ? { status: 'fail', reasons: ['Processing history lacks an exact underlying producer/source binding'] }
      : canonical(specimen.processingHistoryIds) === canonical(historyIds) ? { status: 'pass', reasons: [] }
        : { status: 'fail', reasons: ['Specimen processingHistoryIds differ from ordered actual source recipe IDs; repeats are not collapsed'] };
  return { history, producers, selectedProducerIds: reasons.length ? null : selected, historyIds, scope: index.scope };
}
