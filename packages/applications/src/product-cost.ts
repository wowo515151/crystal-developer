import { inspectJson } from '../../contracts/src/json.ts';
import type { PropertyConditions } from '../../core/src/properties.ts';
import type { ProcessContracts, ProcessEvidence } from '../../core/src/process.ts';
import { FinancialArithmetic, type DecimalConstructor, invalid } from '../../economics/src/decimal.ts';
import { canonicalEconomicJson, type CostEvaluation, type EconomicsEngine } from '../../economics/src/evaluate.ts';

export interface SupportedProductMeasure {
  readonly value: string;
  readonly unit: 'kg/m3' | 'm' | 'piece';
  readonly basis: string;
  readonly context: PropertyConditions;
  readonly evidence: ProcessEvidence;
}

export type ProductCostBasisRequest = {
  readonly targetId: string;
  readonly productForm: string;
  readonly context: PropertyConditions;
} & (
  | { readonly basis: { readonly kind: 'kg-accepted' } }
  | { readonly basis: { readonly kind: 'm2-accepted'; readonly density?: SupportedProductMeasure; readonly thickness?: SupportedProductMeasure } }
  | { readonly basis: { readonly kind: 'piece-accepted'; readonly count?: SupportedProductMeasure } }
);

export interface ProductCostBasis {
  readonly status: 'known' | 'unknown';
  readonly kind: ProductCostBasisRequest['basis']['kind'];
  readonly value: string | null;
  readonly unit: string;
  readonly batchCost: CostEvaluation['batchCost'];
  readonly consumedMaterialValue: CostEvaluation['consumedMaterialValue'];
  readonly purchaseCashOutlay: CostEvaluation['purchaseCashOutlay'];
  readonly acceptedMassKg: CostEvaluation['acceptedMassKg'];
  readonly currency: string;
  readonly priceDate: string;
  readonly scope: 'material-proxy' | 'process-scenario-cost-basis';
  readonly targetId: string;
  readonly productForm: string;
  readonly basisEvidence: ProductCostBasisRequest['basis'];
  readonly scenarioId: string;
  readonly scenarioHash: string;
  readonly costEvaluationId: string;
  readonly outputHash: string;
  readonly reasons: readonly string[];
  readonly limitations: readonly string[];
}

const limitations = Object.freeze([
  'A cost basis does not establish product acceptance, property qualification, route coverage, yield, or manufacturability.',
  'Material-proxy scope is not film, device, or manufactured-product cost. No device or cost-per-watt output is produced.',
  'Area conversion uses independently supplied supported density and thickness; it never uses a unit-cell or unrelaxed prototype volume.',
]);

function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Product cost object required');
  const result = value as Record<string, unknown>;
  if (Object.keys(result).some(key => !keys.includes(key))) invalid('Unknown product cost field');
  return result;
}

function frozenCopy<T>(value: T): T {
  const copy = JSON.parse(JSON.stringify(value)) as T;
  const freeze = (item: unknown): void => {
    if (item && typeof item === 'object' && !Object.isFrozen(item)) {
      for (const child of Object.values(item)) freeze(child);
      Object.freeze(item);
    }
  };
  freeze(copy);
  return copy;
}

function known(value: { readonly status: string; readonly value?: unknown }): value is { readonly status: 'known'; readonly value: string } {
  return value.status === 'known' && typeof value.value === 'string';
}

function supportedMeasure(raw: unknown, unit: SupportedProductMeasure['unit'], targetId: string, context: PropertyConditions, money: FinancialArithmetic, validateProvenance: ProcessContracts['validateProvenance']): string | null {
  if (raw === undefined) return null;
  const data = object(raw, ['value', 'unit', 'basis', 'context', 'evidence']);
  if (data.unit !== unit || data.basis !== `accepted-target:${targetId}` || canonicalEconomicJson(data.context) !== canonicalEconomicJson(context)) invalid('Product measure unit, target basis, or context mismatch');
  if (typeof data.value !== 'string') invalid('Product measure must use a decimal string');
  if (unit === 'piece' && !/^[1-9][0-9]{0,39}$/.test(data.value)) invalid('Accepted piece quantity must be a positive integer');
  const evidence = object(data.evidence, ['status', 'references', 'provenance', 'limitations']);
  if (!['supported-model', 'experimental'].includes(String(evidence.status)) || !Array.isArray(evidence.references) || evidence.references.length === 0 || !evidence.provenance || typeof evidence.provenance !== 'object' || !Array.isArray(evidence.limitations)) invalid('Independent supported measurement evidence required');
  for (const ref of evidence.references) if (typeof ref !== 'string' || !ref.length || ref.length > 2048) invalid('Invalid product measurement reference');
  const provenance = evidence.provenance as Record<string, unknown>;
  if (!validateProvenance(evidence.provenance) || !['reviewed_source', 'independently_tested'].includes(String(provenance.review)) || provenance.phaseMatch !== 'exact' || !Array.isArray(provenance.sources) || provenance.sources.length === 0) invalid('Product measurement provenance is not validated, exact, and supported');
  const value = money.normalize(data.value);
  if (money.compare(value, '0') <= 0) invalid('Product measure must be positive');
  return value;
}

/**
 * Derive a cost-per-product basis from an immutable CostEvaluation issued by the
 * supplied EconomicsEngine. Measurement DTOs are trusted-host inputs; their
 * evidence is descriptive and this helper never authorizes science or acceptance.
 */
export function deriveProductCostBasis(
  engine: Pick<EconomicsEngine, 'rank'>,
  evaluation: CostEvaluation,
  rawRequest: ProductCostBasisRequest | unknown,
  DecimalType: DecimalConstructor,
  processContracts: Pick<ProcessContracts, 'validateProvenance'>,
): ProductCostBasis {
  inspectJson(rawRequest, { maxBytes: 32768, maxDepth: 12, maxNodes: 2048, maxArrayLength: 64, maxProperties: 32 });
  const request = object(rawRequest, ['targetId', 'productForm', 'context', 'basis']);
  if (typeof request.targetId !== 'string' || !request.targetId.length || typeof request.productForm !== 'string' || !request.productForm.length) invalid('Explicit target and product form required');
  const basis = object(request.basis, ['kind', 'density', 'thickness', 'count']);
  if (!['kg-accepted', 'm2-accepted', 'piece-accepted'].includes(String(basis.kind))) invalid('Unsupported accepted-product basis');
  const basisFields = basis.kind === 'm2-accepted' ? ['kind', 'density', 'thickness'] : basis.kind === 'piece-accepted' ? ['kind', 'count'] : ['kind'];
  if (Object.keys(basis).some(key => !basisFields.includes(key))) invalid('Product basis contains fields for another denominator');

  // rank() checks EconomicsEngine's private issuance WeakMap and rejects forged or persisted DTOs.
  const ranked = engine.rank([evaluation]);
  if (![...ranked.complete, ...ranked.incomplete].includes(evaluation)) invalid('Cost evaluation was not issued by this engine');

  const target = evaluation.projectedFlow.targets.find(item => item.id === request.targetId);
  const targetFlow = evaluation.flow.targets.find(item => item.id === request.targetId);
  if (!target || !targetFlow) invalid('Target is absent from the emitted native flow');
  const targetContext = target.spec.propertyConditions;
  if (target.spec.form.status !== 'known' || target.spec.form.value !== request.productForm || canonicalEconomicJson(request.context) !== canonicalEconomicJson(targetContext)) invalid('Product form or context does not match the emitted target');

  const money = new FinancialArithmetic(DecimalType), kind = basis.kind as ProductCostBasisRequest['basis']['kind'];
  const unit = kind === 'kg-accepted' ? `${evaluation.currency}/kg` : kind === 'm2-accepted' ? `${evaluation.currency}/m2` : `${evaluation.currency}/piece`;
  const scope = evaluation.completeness === 'material_proxy' ? 'material-proxy' : 'process-scenario-cost-basis';
  const reasons: string[] = [];
  if (evaluation.projectedFlow.targets.length !== 1 || evaluation.flow.targets.length !== 1) reasons.push('Cost attribution requires one emitted accepted target');
  const targetMass = targetFlow.acceptedMass === null ? null : targetFlow.acceptedMass.value.includes('/') ? money.fromRational(targetFlow.acceptedMass.value) : money.normalize(targetFlow.acceptedMass.value);
  if (targetMass === null || !known(evaluation.acceptedMassKg) || money.compare(targetMass, evaluation.acceptedMassKg.value) !== 0) reasons.push('Actual accepted target quantity is unknown or does not match the cost result');
  if (Object.entries(evaluation.flow.checks).filter(([name]) => name !== 'financialCompleteness').some(([, check]) => check.status !== 'pass')) reasons.push('Native material-flow route coverage is unresolved');
  if (Object.values(targetFlow.checks).some(check => check.status !== 'pass')) reasons.push('Target process, form, or quality coverage is unresolved');
  if (!known(evaluation.batchCost) || !known(evaluation.acceptedMassKg) || !known(evaluation.costPerKgAccepted)) reasons.push('Actual emitted flow and complete cost-per-accepted-mass result are required');
  let value: string | null = null;
  if (kind === 'kg-accepted') {
    if (reasons.length === 0 && known(evaluation.costPerKgAccepted)) value = evaluation.costPerKgAccepted.value;
  } else if (kind === 'm2-accepted') {
    if (!String(request.productForm).toLowerCase().includes('film')) reasons.push('Area basis requires an explicitly declared film product form');
    const density = supportedMeasure(basis.density, 'kg/m3', request.targetId as string, targetContext, money, processContracts.validateProvenance);
    const thickness = supportedMeasure(basis.thickness, 'm', request.targetId as string, targetContext, money, processContracts.validateProvenance);
    if (density === null) reasons.push('Independently supported density is missing');
    if (thickness === null) reasons.push('Independently supported thickness is missing');
    if (reasons.length === 0 && density !== null && thickness !== null && known(evaluation.costPerKgAccepted)) value = money.mul(money.mul(evaluation.costPerKgAccepted.value, density), thickness);
  } else {
    const count = supportedMeasure(basis.count, 'piece', request.targetId as string, targetContext, money, processContracts.validateProvenance);
    if (count === null) reasons.push('Explicit accepted-piece quantity is missing');
    if (reasons.length === 0 && count !== null && known(evaluation.batchCost)) value = money.div(evaluation.batchCost.value, count);
  }
  return Object.freeze({ status: value === null ? 'unknown' : 'known', kind, value, unit, batchCost: evaluation.batchCost, consumedMaterialValue: evaluation.consumedMaterialValue,
    purchaseCashOutlay: evaluation.purchaseCashOutlay, acceptedMassKg: evaluation.acceptedMassKg, currency: evaluation.currency, priceDate: evaluation.priceDate,
    scope, targetId: request.targetId as string, productForm: request.productForm as string, scenarioId: evaluation.scenarioId, scenarioHash: evaluation.scenarioHash,
    basisEvidence: frozenCopy(basis) as ProductCostBasisRequest['basis'], costEvaluationId: evaluation.id, outputHash: evaluation.outputHash, reasons: Object.freeze(reasons), limitations });
}
