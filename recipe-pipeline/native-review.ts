import { inspectJson } from '../packages/contracts/src/json.ts';
import { immutable } from '../packages/core/src/composition.ts';
import { parseFormula, type ParsedFormula } from '../packages/core/src/formula.ts';
import { validateReaction, type ReactionContracts, type ReactionValidation } from '../packages/core/src/reaction.ts';
import { validateProcessRecipe, assessRecipeProduct, type ProcessAssessment, type ProcessContext, type ProcessContracts } from '../packages/core/src/process.ts';
import type { RationalArithmetic } from '../packages/core/src/rational.ts';

export interface ProjectedRecipeMetadata {
  readonly id: string; readonly sourceOrdinal: number;
  readonly source: { readonly datasetDOI: string; readonly version: number; readonly fileId: number; readonly sha256: string; readonly license: string; readonly licenseURL: string; readonly originalIds: readonly string[] };
  readonly fields: Readonly<Record<string, { readonly kind: string; readonly data: unknown }>>; readonly missingFields: readonly string[];
  readonly quality: { readonly extraction: 'text_mined'; readonly review: 'unreviewed'; readonly targetPhaseMatch: 'unresolved'; readonly planning: 'quarantined' }; readonly limitations: readonly string[];
}
export interface RecipeNativeReview {
  readonly sourceId: string; readonly planning: 'quarantined'; readonly extraction: 'text_mined'; readonly sourceReview: 'unreviewed'; readonly phaseMatch: 'unresolved';
  readonly formulas: readonly { readonly field: string; readonly label: string; readonly status: 'parsed-nominal' | 'ambiguous-or-invalid'; readonly parsed?: ParsedFormula; readonly code?: string }[];
  readonly reaction: ReactionValidation | null; readonly process: ProcessAssessment | null; readonly reasons: readonly string[];
  readonly method: { readonly id: 'recipe:source-projection-native-review'; readonly version: '1' };
}
function invalid(message: string): never { throw Object.assign(new Error(message), { code: 'VALIDATION_FAILED' }); }
function object(value: unknown, keys: readonly string[]): Record<string, unknown> { if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Recipe review data object required'); const data = value as Record<string, unknown>; if (Object.keys(data).some(key => !keys.includes(key)) || keys.some(key => !Object.hasOwn(data, key))) invalid('Unknown or missing review field'); return data; }
function id(value: unknown): asserts value is string { if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(value)) invalid('Recipe source identity invalid'); }

/** A scientific check is not source/phase review. No mined source record is returned as a planner template. */
export function assessRecipeMetadata(value: unknown, candidate: { readonly reaction: unknown; readonly recipe: unknown; readonly productSpec: unknown; readonly outputStateId: string } | null,
  contracts: ReactionContracts, createArithmetic: () => RationalArithmetic, context: ProcessContext): RecipeNativeReview {
  inspectJson(value, { maxBytes: 262144, maxDepth: 32, maxNodes: 20000, maxArrayLength: 1024 });
  const raw = object(value, ['id', 'sourceOrdinal', 'source', 'fields', 'missingFields', 'quality', 'limitations']); id(raw.id);
  const source = object(raw.source, ['datasetDOI', 'version', 'fileId', 'sha256', 'license', 'licenseURL', 'originalIds']);
  if (source.datasetDOI !== '10.6084/m9.figshare.9722159.v3' || source.version !== 3 || source.fileId !== 17412674 || source.license !== 'CC BY 4.0' || source.licenseURL !== 'https://creativecommons.org/licenses/by/4.0/' || typeof source.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(source.sha256)) invalid('Recipe reviewed snapshot identity required');
  if (!Number.isSafeInteger(raw.sourceOrdinal) || (raw.sourceOrdinal as number) < 0 || !Array.isArray(source.originalIds) || source.originalIds.length < 1 || source.originalIds.length > 32) invalid('Bounded original source identities required');
  for (const value of source.originalIds) if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,159}$/.test(value) || value.includes('://') || /^[A-Za-z]:\//.test(value)) invalid('Only bounded factual source IDs are permitted');
  const quality = object(raw.quality, ['extraction', 'review', 'targetPhaseMatch', 'planning']);
  if (quality.extraction !== 'text_mined' || quality.review !== 'unreviewed' || quality.targetPhaseMatch !== 'unresolved' || quality.planning !== 'quarantined') invalid('Data projection cannot claim reviewed source/phase/planner authority');
  if (!raw.fields || typeof raw.fields !== 'object' || Array.isArray(raw.fields) || Object.keys(raw.fields).length > 32) invalid('Bounded structured projection fields required');
  const formulas: RecipeNativeReview['formulas'][number][] = [], reasons = ['TEXT_MINED_SOURCE_UNREVIEWED', 'TARGET_PHASE_MAPPING_UNRESOLVED', 'NO_EXECUTABLE_PLANNER_EXPORT'];
  for (const [name, value] of Object.entries(raw.fields)) {
    const field = object(value, ['kind', 'data']); const labels = field.kind === 'formula' ? [field.data] : field.kind === 'formula-list' ? field.data : [];
    if (!Array.isArray(labels) || labels.length > 64) invalid('Formula projection list invalid');
    for (const label of labels) {
      if (typeof label !== 'string' || label.length > 256) invalid('Bounded formula label required');
      try { formulas.push({ field: name, label, status: 'parsed-nominal', parsed: parseFormula(label, contracts.elements, createArithmetic()) }); }
      catch (error) { const code = (error as { code?: string }).code; if (!code) throw error; formulas.push({ field: name, label, status: 'ambiguous-or-invalid', code }); reasons.push('FORMULA_NOT_VALIDATED'); }
    }
  }
  let reaction: ReactionValidation | null = null, process: ProcessAssessment | null = null;
  if (candidate) {
    inspectJson(candidate, { maxBytes: 2097152, maxDepth: 40, maxNodes: 80000, maxArrayLength: 4096 });
    object(candidate, ['reaction', 'recipe', 'productSpec', 'outputStateId']); id(candidate.outputStateId); reasons.push('DRAFT_REACTION_PROCESS_SOURCE_BINDING_UNREVIEWED');
    reaction = validateReaction(candidate.reaction, contracts, createArithmetic()); if (reaction.status !== 'nominal-exact') reasons.push('REACTION_NOT_NOMINAL_EXACT');
    const pc: ProcessContracts = { validateProvenance: contracts.validateProvenance, validateReaction: value => validateReaction(value, contracts, createArithmetic()) };
    try {
      const recipe = validateProcessRecipe(candidate.recipe, pc), records = new Map<string, unknown>(); if (reaction.record) records.set(reaction.record.id, reaction.record);
      process = assessRecipeProduct(recipe, candidate.productSpec, candidate.outputStateId, { equipment: context.equipment, reactionRecords: records }, pc);
      if (Object.values(process.checks).some(check => check.status !== 'pass')) reasons.push('PROCESS_OR_QUANTITY_NOT_FULLY_ESTABLISHED');
    } catch (error) { const code = (error as { code?: string }).code; if (!code) throw error; reasons.push('PROCESS_REJECTED:' + code); }
  } else reasons.push('CANONICAL_REACTION_PROCESS_CANDIDATE_MISSING');
  return immutable({ sourceId: raw.id, planning: 'quarantined', extraction: 'text_mined', sourceReview: 'unreviewed', phaseMatch: 'unresolved', formulas, reaction, process, reasons: [...new Set(reasons)], method: { id: 'recipe:source-projection-native-review', version: '1' } });
}
