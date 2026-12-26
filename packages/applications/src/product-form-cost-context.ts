import { waferLotBlocker, type WaferLot } from './wafer-lot.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import type { CostEvaluation, EconomicsEngine } from '../../economics/src/evaluate.ts';
import type { DecimalConstructor } from '../../economics/src/decimal.ts';
import type { ProcessContracts } from '../../core/src/process.ts';
import { deriveProductCostBasis, type ProductCostBasis, type SupportedProductMeasure } from './product-cost.ts';

export type ApplicationProductProfile = 'absorber-film' | 'processed-thermoelectric-leg' | 'densified-ceramic-mass' | 'densified-ceramic-piece' | 'accepted-wafer';
export interface ApplicationProductCostRequest {
  readonly profile: ApplicationProductProfile;
  readonly productIntent?: 'thermoelectric-leg';
  readonly wafer?: WaferLot;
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
  'The current templates cover film growth, dense-ceramic densification, and one explicitly named thermoelectric-leg form whose every accepted withdrawal lineage includes densification and cutting. Alternative film, ceramic and leg routes remain unknown; these are not universal manufacturing requirements.',
  'Full device/module cost, yield beyond the declared flow, scale-up and market quotations are outside this result.',
  'Accepted-wafer cost is a supplied lot and route accounting context only. It does not infer wafer area, module output, power or cost per watt.'
]);
const PROFILES = Object.freeze({
  'absorber-film': { form: 'film', requiredOperations: ['growth'], basis: 'm2-accepted' as const },
  'processed-thermoelectric-leg': { form: 'thermoelectric-leg', requiredOperations: ['densification', 'cutting'], basis: 'piece-accepted' as const },
  'densified-ceramic-mass': { form: 'dense-ceramic', requiredOperations: ['densification'], basis: 'kg-accepted' as const },
  'densified-ceramic-piece': { form: 'dense-ceramic', requiredOperations: ['densification'], basis: 'piece-accepted' as const },
  'accepted-wafer': { form: 'wafer', requiredOperations: ['quality-assessment'], basis: 'piece-accepted' as const }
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
function targetRoute(evaluation: CostEvaluation, targetId: string): { readonly operationIds: readonly string[]; readonly withdrawalLineages: readonly (readonly string[])[] } {
  const target = evaluation.projectedFlow.targets.find(item => item.id === targetId);
  if (!target) return { operationIds: [], withdrawalLineages: [] };
  const producers = new Map<string, (typeof evaluation.projectedFlow.operations)[number]>();
  for (const operation of evaluation.projectedFlow.operations) for (const output of operation.outputs) producers.set(output.lotId, operation);
  const allOperations = new Set<string>(), withdrawalLineages: string[][] = [];
  for (const withdrawal of target.withdrawals) {
    const first = producers.get(withdrawal.lotId), lineage = new Set<string>(), pending = first ? [first] : [];
    while (pending.length) {
      const operation = pending.pop()!;
      if (lineage.has(operation.id)) continue;
      lineage.add(operation.id); allOperations.add(operation.id);
      for (const feed of operation.feeds) { const producer = producers.get(feed.lotId); if (producer) pending.push(producer); }
    }
    withdrawalLineages.push([...lineage]);
  }
  return Object.freeze({ operationIds: Object.freeze([...allOperations].sort()), withdrawalLineages: Object.freeze(withdrawalLineages.map(path => Object.freeze(path))) });
}
function unknown(profile: ApplicationProductProfile, targetId: string, reasons: readonly string[], routeOperationIds: readonly string[] = []): ApplicationProductCostResult {
  return freeze({ schemaVersion: 1 as const, profile, targetId, status: 'unknown' as const, basis: null,
    routeStatus: 'unknown' as const, routeOperationIds: [...routeOperationIds], candidatePropertyPairing: 'unavailable' as const,
    reasons: [...new Set(reasons)], limitations: LIMITATIONS });
}

/**
 * Connects the existing accepted-product costing contract to application product
 * forms. It does not turn a form declaration into route evidence: required native
 * operations must lie on the producer ancestry of every accepted withdrawal, and the
 * native target checks must pass. Candidate-property pairing stays unavailable.
 */
export function deriveApplicationProductCostContext(raw: unknown, services: ApplicationProductCostServices): ApplicationProductCostResult {
  inspectJson(raw, { maxBytes: 16 * 1024 * 1024, maxDepth: 48, maxNodes: 400000, maxArrayLength: 20000, maxProperties: 128 });
  const data = object(raw, ['profile', 'evaluation', 'targetId', 'density', 'thickness', 'count', 'productIntent', 'wafer']);
  if (!Object.hasOwn(data, 'profile') || !Object.hasOwn(data, 'evaluation') || !Object.hasOwn(data, 'targetId')) invalid('requiredFields');
  if (data.profile !== 'absorber-film' && data.profile !== 'processed-thermoelectric-leg' && data.profile !== 'densified-ceramic-mass' && data.profile !== 'densified-ceramic-piece' && data.profile !== 'accepted-wafer') invalid('profile');
  if (Object.hasOwn(data, 'productIntent') && (data.profile !== 'processed-thermoelectric-leg' || data.productIntent !== 'thermoelectric-leg')) invalid('productIntent');
  text(data.targetId, 'targetId');
  const allowedMeasures = data.profile === 'absorber-film' ? ['density', 'thickness']
    : data.profile === 'densified-ceramic-piece' || data.profile === 'processed-thermoelectric-leg' || data.profile === 'accepted-wafer' ? ['count'] : [];
  if (Object.keys(data).some(key => ['density', 'thickness', 'count'].includes(key) && !allowedMeasures.includes(key))) invalid('measureForProfile');
  const profile = PROFILES[data.profile];
  const evaluation = data.evaluation as CostEvaluation;
  const target = evaluation?.projectedFlow?.targets?.find(item => item.id === data.targetId);
  const flowTarget = evaluation?.flow?.targets?.find(item => item.id === data.targetId);
  if (!target || !flowTarget) return unknown(data.profile, data.targetId, ['COST_TARGET_NOT_FOUND']);
  const route = targetRoute(evaluation, data.targetId), routeOperationIds = route.operationIds;
  if (data.profile === 'accepted-wafer') {
    const blocker = waferLotBlocker(data.wafer, evaluation, data.targetId, routeOperationIds, data.count as SupportedProductMeasure | undefined);
    if (blocker) return unknown(data.profile, data.targetId, [blocker], routeOperationIds);
  } else if (Object.hasOwn(data, 'wafer')) invalid('wafer');
  const operations = new Map(evaluation.projectedFlow.operations.map(operation => [operation.id, operation]));
  const routeCoversRequiredOperations = route.withdrawalLineages.length > 0 && route.withdrawalLineages.every(lineage =>
    lineage.length > 0 && profile.requiredOperations.every(required => lineage.some(id =>
      operations.get(id)?.recipe.steps.some(step => step.operation === required))));
  const failedChecks = Object.entries(flowTarget.checks).filter(([, check]) => check.status !== 'pass').map(([name]) => `TARGET_${name.toUpperCase()}_CHECK_NOT_PASS`);
  // The public specimen contract calls this form ceramic-body. Densification
  // is separately required on every route lineage; this does not establish density.
  const acceptedForm = target.spec.form.status === 'known' && (target.spec.form.value === profile.form ||
    data.profile === 'absorber-film' && target.spec.form.value === 'thin-film' ||
    data.profile === 'processed-thermoelectric-leg' && data.productIntent === 'thermoelectric-leg' && target.spec.form.value === 'ceramic-body' ||
    (data.profile === 'densified-ceramic-mass' || data.profile === 'densified-ceramic-piece') && target.spec.form.value === 'ceramic-body');
  if (!acceptedForm) failedChecks.push('DECLARED_TARGET_FORM_DOES_NOT_MATCH_APPLICATION_PRODUCT');
  if (!routeOperationIds.length) failedChecks.push('TARGET_LINKED_MANUFACTURING_ROUTE_NOT_FOUND');
  if (route.withdrawalLineages.some(lineage => lineage.length === 0)) failedChecks.push('TARGET_WITHDRAWAL_HAS_NO_NATIVE_PRODUCER_ROUTE');
  if (routeOperationIds.length && !routeCoversRequiredOperations) for (const required of profile.requiredOperations)
    if (route.withdrawalLineages.some(lineage => !lineage.some(id => operations.get(id)?.recipe.steps.some(step => step.operation === required))))
      failedChecks.push(`TARGET_LINKED_${required.toUpperCase().replaceAll('-', '_')}_STEP_NOT_FOUND`);
  if (failedChecks.length) return unknown(data.profile, data.targetId, failedChecks, routeOperationIds);

  const basisRequest = profile.basis === 'm2-accepted'
    ? { kind: 'm2-accepted' as const, ...(data.density !== undefined ? { density: data.density as SupportedProductMeasure } : {}), ...(data.thickness !== undefined ? { thickness: data.thickness as SupportedProductMeasure } : {}) }
    : profile.basis === 'piece-accepted'
      ? { kind: 'piece-accepted' as const, ...(data.count !== undefined ? { count: data.count as SupportedProductMeasure } : {}) }
      : { kind: 'kg-accepted' as const };
  // The basis contract binds the exact emitted form, including ceramic-body.
  const productForm = target.spec.form.status === 'known' ? target.spec.form.value : profile.form;
  const basis = deriveProductCostBasis(services.economics, evaluation, { targetId: data.targetId, productForm,
    context: target.spec.propertyConditions, basis: basisRequest }, services.Decimal, services.processContracts);
  return freeze({ schemaVersion: 1 as const, profile: data.profile, targetId: data.targetId,
    status: basis.status, basis, routeStatus: 'matched' as const, routeOperationIds,
    candidatePropertyPairing: 'unavailable' as const,
    reasons: basis.reasons, limitations: LIMITATIONS });
}
