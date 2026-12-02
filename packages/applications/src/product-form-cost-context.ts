import { inspectJson } from '../../contracts/src/json.ts';
import type { CostEvaluation, EconomicsEngine } from '../../economics/src/evaluate.ts';
import type { DecimalConstructor } from '../../economics/src/decimal.ts';
import type { ProcessContracts } from '../../core/src/process.ts';
import { deriveProductCostBasis, type ProductCostBasis, type SupportedProductMeasure } from './product-cost.ts';

export type ApplicationProductProfile = 'absorber-film' | 'processed-thermoelectric-leg' | 'densified-ceramic-mass' | 'densified-ceramic-piece';
export interface ApplicationProductCostRequest {
  readonly profile: ApplicationProductProfile;
  readonly evaluation: CostEvaluation;
  readonly targetId: string;
  readonly density?: SupportedProductMeasure;
  readonly thickness?: SupportedProductMeasure;
  readonly count?: SupportedProductMeasure;
}
export interface ApplicationProductCostServices {
  readonly economics: Pick<EconomicsEngine, 'rank'>;
  readonly Decimal: DecimalConstructor;
  readonly processContracts: Pick<ProcessContracts, 'validateProvenance'>;
}
export interface ApplicationProductCostResult {
  readonly schemaVersion: 1;
  readonly profile: ApplicationProductProfile;
  readonly targetId: string;
  readonly status: 'known' | 'unknown';
  readonly basis: ProductCostBasis | null;
  readonly routeStatus: 'matched' | 'unknown';
  readonly routeOperationIds: readonly string[];
  readonly candidatePropertyPairing: 'unavailable';
  readonly reasons: readonly string[];
  readonly limitations: readonly string[];
}

const LIMITATIONS = Object.freeze([
  'This component binds an engine-issued process-cost evaluation to a validated target form and the target-linked operations in that native flow; it does not validate scientific candidate properties.',
  'Synthetic routes, prices and supported measurement fixtures establish software behavior only, not a real product cost, manufacturability or process qualification.',
  'The current profiles cover a film route containing growth and a dense-ceramic route containing densification. Alternative film processes, formulated products and processed thermoelectric legs require separate native templates; these profiles are not universal manufacturing requirements.',
  'Full device/module cost, yield beyond the declared flow, scale-up and market quotations are outside this result.'
]);
const PROFILES = Object.freeze({
  'absorber-film': { form: 'film', requiredOperation: 'growth', basis: 'm2-accepted' as const },
  'densified-ceramic-mass': { form: 'dense-ceramic', requiredOperation: 'densification', basis: 'kg-accepted' as const },
  'densified-ceramic-piece': { form: 'dense-ceramic', requiredOperation: 'densification', basis: 'piece-accepted' as const }
});
function invalid(field: string): never { const error = new TypeError(`Application product cost input rejected: ${field}`); Object.assign(error, { code: 'APPLICATION_PRODUCT_COST_REJECTED', field }); throw error; }
function object(value: unknown, fields: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('object');
  const data = value as Record<string, unknown>;
  if (Object.keys(data).some(key => !fields.includes(key))) invalid('fields');
  return data;
}
function text(value: unknown, field: string): asserts value is string { if (typeof value !== 'string' || !value.trim() || value.length > 160) invalid(field); }
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
}
function targetRoute(evaluation: CostEvaluation, targetId: string): readonly string[] {
  const target = evaluation.projectedFlow.targets.find(item => item.id === targetId);
  if (!target) return [];
  const producers = new Map<string, (typeof evaluation.projectedFlow.operations)[number]>();
  for (const operation of evaluation.projectedFlow.operations) for (const output of operation.outputs) producers.set(output.lotId, operation);
  const visited = new Set<string>(), activeLots = [...target.withdrawals.map(item => item.lotId)];
  while (activeLots.length) {
    const lotId = activeLots.pop()!;
    const operation = producers.get(lotId);
    if (!operation || visited.has(operation.id)) continue;
    visited.add(operation.id);
    for (const feed of operation.feeds) activeLots.push(feed.lotId);
  }
  return Object.freeze([...visited].sort());
}
function unknown(profile: ApplicationProductProfile, targetId: string, reasons: readonly string[], routeOperationIds: readonly string[] = []): ApplicationProductCostResult {
  return freeze({ schemaVersion: 1 as const, profile, targetId, status: 'unknown' as const, basis: null,
    routeStatus: 'unknown' as const, routeOperationIds: [...routeOperationIds], candidatePropertyPairing: 'unavailable' as const,
    reasons: [...new Set(reasons)], limitations: LIMITATIONS });
}

/**
 * Connects the existing accepted-product costing contract to application product
 * forms. It does not turn a form declaration into route evidence: required native
 * operations must lie on the producer ancestry of the accepted target, and the
 * native target checks must pass. Candidate-property pairing stays unavailable.
 */
export function deriveApplicationProductCostContext(raw: unknown, services: ApplicationProductCostServices): ApplicationProductCostResult {
  inspectJson(raw, { maxBytes: 16 * 1024 * 1024, maxDepth: 48, maxNodes: 400000, maxArrayLength: 20000, maxProperties: 128 });
  const data = object(raw, ['profile', 'evaluation', 'targetId', 'density', 'thickness', 'count']);
  if (!Object.hasOwn(data, 'profile') || !Object.hasOwn(data, 'evaluation') || !Object.hasOwn(data, 'targetId')) invalid('requiredFields');
  if (data.profile !== 'absorber-film' && data.profile !== 'processed-thermoelectric-leg' && data.profile !== 'densified-ceramic-mass' && data.profile !== 'densified-ceramic-piece') invalid('profile');
  text(data.targetId, 'targetId');
  const allowedMeasures = data.profile === 'absorber-film' ? ['density', 'thickness'] : data.profile === 'densified-ceramic-piece' ? ['count'] : [];
  if (Object.keys(data).some(key => ['density', 'thickness', 'count'].includes(key) && !allowedMeasures.includes(key))) invalid('measureForProfile');
  if (data.profile === 'processed-thermoelectric-leg') return unknown(data.profile, data.targetId,
    ['No canonical native processed-leg form and target-linked manufacturing-step template is established; caller labels cannot supply this missing contract.']);
  const profile = PROFILES[data.profile];
  const evaluation = data.evaluation as CostEvaluation;
  const target = evaluation?.projectedFlow?.targets?.find(item => item.id === data.targetId);
  const flowTarget = evaluation?.flow?.targets?.find(item => item.id === data.targetId);
  if (!target || !flowTarget) return unknown(data.profile, data.targetId, ['COST_TARGET_NOT_FOUND']);
  const routeOperationIds = targetRoute(evaluation, data.targetId);
  const operations = new Map(evaluation.projectedFlow.operations.map(operation => [operation.id, operation]));
  const requiredOperationFound = routeOperationIds.some(id => operations.get(id)?.recipe.steps.some(step => step.operation === profile.requiredOperation));
  const failedChecks = Object.entries(flowTarget.checks).filter(([, check]) => check.status !== 'pass').map(([name]) => `TARGET_${name.toUpperCase()}_CHECK_NOT_PASS`);
  if (target.spec.form.status !== 'known' || target.spec.form.value !== profile.form) failedChecks.push('DECLARED_TARGET_FORM_DOES_NOT_MATCH_APPLICATION_PRODUCT');
  if (!routeOperationIds.length) failedChecks.push('TARGET_LINKED_MANUFACTURING_ROUTE_NOT_FOUND');
  else if (!requiredOperationFound) failedChecks.push(`TARGET_LINKED_${profile.requiredOperation.toUpperCase().replaceAll('-', '_')}_STEP_NOT_FOUND`);
  if (failedChecks.length) return unknown(data.profile, data.targetId, failedChecks, routeOperationIds);

  const basisRequest = profile.basis === 'm2-accepted'
    ? { kind: 'm2-accepted' as const, ...(data.density !== undefined ? { density: data.density as SupportedProductMeasure } : {}), ...(data.thickness !== undefined ? { thickness: data.thickness as SupportedProductMeasure } : {}) }
    : profile.basis === 'piece-accepted'
      ? { kind: 'piece-accepted' as const, ...(data.count !== undefined ? { count: data.count as SupportedProductMeasure } : {}) }
      : { kind: 'kg-accepted' as const };
  const basis = deriveProductCostBasis(services.economics, evaluation, { targetId: data.targetId, productForm: profile.form,
    context: target.spec.propertyConditions, basis: basisRequest }, services.Decimal, services.processContracts);
  return freeze({ schemaVersion: 1 as const, profile: data.profile, targetId: data.targetId,
    status: basis.status, basis, routeStatus: 'matched' as const, routeOperationIds,
    candidatePropertyPairing: 'unavailable' as const,
    reasons: basis.reasons, limitations: LIMITATIONS });
}
