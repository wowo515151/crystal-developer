import type { JsonRecord } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';
import type { DecimalConstructor } from '../../economics/src/decimal.ts';
import type { EconomicsEngine } from '../../economics/src/evaluate.ts';
import type { RationalArithmetic } from '../../core/src/rational.ts';
import type { CatalogueTables } from './catalogue.ts';
import { canonicalPackJson } from './pack.ts';
import { buildPropertyReference } from './property-reference.ts';
import { runPlanningReferenceAudit } from './planning-reference-audit.ts';
import type { AdoptedLiteraturePin, LiteratureContracts } from './literature-reference.ts';
import adoptedPins from '../../../reference-pipeline/adopted-pins.json' with { type: 'json' };
import adoptedHP from '../../../literature-pipeline/adopted-pin.json' with { type: 'json' };
import assumptions from '../../../reference-pipeline/planning-assumptions.json' with { type: 'json' };

export const referenceExtensionSourceId = 'reference:alumina-melting:jres071A038';

export interface ReferenceAuditAdapters {
  readonly Decimal?: DecimalConstructor;
  readonly createEconomics: () => EconomicsEngine;
}
export interface ReferenceExtensionServices {
  readonly contracts: LiteratureContracts;
  readonly createArithmetic: () => RationalArithmetic;
  readonly hashText: (text: string) => Promise<string>;
  readonly referenceAudit: ReferenceAuditAdapters;
}
export interface ReferenceExtensionIndex {
  readonly id: 'index:real:source-reference-extension-v1';
  readonly schema: 1;
  readonly kind: 'source-reference-extension';
  readonly content: 'real';
  readonly propertyReference: {
    readonly id: string; readonly compositionId: string; readonly phaseId: string; readonly propertyId: string;
    readonly sourceId: string; readonly sourceSnapshotSHA256: string; readonly factsSHA256: string;
  };
  readonly planningAudit: {
    readonly id: 'planning:ma14247674:nominal-1mol:audit';
    readonly sourceReferenceId: string;
    readonly profile: 'nominal';
    readonly assumptions: typeof assumptions;
    /** SHA256 of canonical JSON values, distinct from the source file's byte hash. */
    readonly assumptionsCanonicalSHA256: string;
  };
  readonly limitations: readonly string[];
}
export interface ResolvedReferenceExtension {
  readonly propertyReferences: readonly JsonRecord[];
  readonly planningReferenceAudits: readonly JsonRecord[];
}
export class ReferenceExtensionError extends Error {
  readonly code = 'DATA_CORRUPT';
  constructor() { super('Source reference extension differs from the reviewed native reconstruction'); this.name = 'ReferenceExtensionError'; }
}
function fail(): never { throw new ReferenceExtensionError(); }
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail();
  const data = value as Record<string, unknown>;
  if (Object.keys(data).length !== keys.length || keys.some(key => !Object.hasOwn(data, key))) fail();
  return data;
}
function identifier(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(value)) fail();
}
function digest(value: unknown): asserts value is string { if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) fail(); }
function strings(value: unknown): asserts value is string[] {
  if (!Array.isArray(value) || value.length > 32 || value.some(item => typeof item !== 'string' || !item.length || item.length > 2048)) fail();
}
function inspect(value: unknown): void {
  inspectJson(value, { maxBytes: 262144, maxNodes: 30000, maxDepth: 48, maxArrayLength: 1024, maxProperties: 128 });
}
function json(value: object): JsonRecord {
  inspect(value);
  return freeze(JSON.parse(JSON.stringify(value)) as JsonRecord);
}

/** Closed input index only. No saved cost result, status flag or producer can enter this shape. */
export function readReferenceExtensionIndex(value: unknown): ReferenceExtensionIndex {
  inspect(value);
  const data = object(value, ['id', 'schema', 'kind', 'content', 'propertyReference', 'planningAudit', 'limitations']);
  if (data.id !== 'index:real:source-reference-extension-v1' || data.schema !== 1 || data.kind !== 'source-reference-extension' || data.content !== 'real') fail();
  const property = object(data.propertyReference, ['id', 'compositionId', 'phaseId', 'propertyId', 'sourceId', 'sourceSnapshotSHA256', 'factsSHA256']);
  for (const key of ['id', 'compositionId', 'phaseId', 'propertyId', 'sourceId']) identifier(property[key]);
  digest(property.sourceSnapshotSHA256); digest(property.factsSHA256);
  const audit = object(data.planningAudit, ['id', 'sourceReferenceId', 'profile', 'assumptions', 'assumptionsCanonicalSHA256']);
  if (audit.id !== 'planning:ma14247674:nominal-1mol:audit' || audit.profile !== 'nominal') fail();
  identifier(audit.sourceReferenceId); digest(audit.assumptionsCanonicalSHA256);
  if (canonicalPackJson(audit.assumptions) !== canonicalPackJson(assumptions)) fail();
  strings(data.limitations);
  // Every nested field has been checked; the complete native rebuild below also compares exact values.
  return freeze(JSON.parse(JSON.stringify(data)) as ReferenceExtensionIndex);
}

export async function buildReferenceExtensionIndex(
  contracts: LiteratureContracts, createArithmetic: () => RationalArithmetic,
  hashText: (text: string) => Promise<string>,
): Promise<ReferenceExtensionIndex> {
  const reference = buildPropertyReference(adoptedPins, contracts, createArithmetic);
  const assumptionsCanonicalSHA256 = await hashText(canonicalPackJson(assumptions));
  digest(assumptionsCanonicalSHA256);
  return readReferenceExtensionIndex({
    id: 'index:real:source-reference-extension-v1', schema: 1, kind: 'source-reference-extension', content: 'real',
    propertyReference: {
      id: reference.id, compositionId: reference.composition.id, phaseId: reference.phase.id, propertyId: reference.property.id,
      sourceId: reference.source.id, sourceSnapshotSHA256: reference.source.snapshotHash, factsSHA256: reference.factsSHA256,
    },
    planningAudit: {
      id: 'planning:ma14247674:nominal-1mol:audit', sourceReferenceId: assumptions.sourceReference,
      profile: 'nominal', assumptions, assumptionsCanonicalSHA256,
    },
    limitations: [
      'Source-qualified references and agent-selected illustrative assumptions only; no executable producer or financial rankability.',
      'Historical raw observations use describe JSON; frozen public v1 typed PropertyRow units do not include IPTS-1948.',
    ],
  });
}

/** Call only after the actual complete catalogue graph has passed its original native checks. */
export async function resolveReferenceExtension(
  raw: unknown, tables: Pick<CatalogueTables, 'compositions' | 'phases' | 'properties' | 'recipes'>,
  services: ReferenceExtensionServices,
): Promise<ResolvedReferenceExtension> {
  const index = readReferenceExtensionIndex(raw);
  const expected = await buildReferenceExtensionIndex(services.contracts, services.createArithmetic, services.hashText);
  if (canonicalPackJson(index) !== canonicalPackJson(expected)) fail();
  const reference = buildPropertyReference(adoptedPins, services.contracts, services.createArithmetic);
  for (const [actual, rebuilt] of [
    [tables.compositions.get(reference.composition.id), reference.composition],
    [tables.phases.get(reference.phase.id), reference.phase],
    [tables.properties.get(reference.property.id), reference.property],
  ]) {
    if (!actual || canonicalPackJson(actual) !== canonicalPackJson(rebuilt)) fail();
  }
  const source = tables.recipes.get(index.planningAudit.sourceReferenceId);
  if (!source || source.kind !== 'literature-reference-study') fail();
  const hpPin: AdoptedLiteraturePin = { ...adoptedHP, schema: 1, state: 'adopted' };
  const audit = await runPlanningReferenceAudit(source.reference.record, hpPin, index.planningAudit.assumptions, {
    contracts: services.contracts, createArithmetic: services.createArithmetic,
    ...(services.referenceAudit.Decimal ? { Decimal: services.referenceAudit.Decimal } : {}), createEconomics: services.referenceAudit.createEconomics,
  });
  const cost = audit.cost;
  return freeze({
    propertyReferences: [json({
      id: reference.id, kind: reference.kind, compositionId: reference.composition.id, phaseId: reference.phase.id,
      source: reference.source, factsSHA256: reference.factsSHA256, record: reference.property,
      reported: reference.reported, pressureDerivation: reference.pressureDerivation, limitations: reference.limitations,
      publicWire: { typedPropertyRow: 'unsupported-historical-unit-in-frozen-v1', jsonDescription: 'raw-source-qualified-observation', modernScaleSelection: 'unknown' },
    })],
    planningReferenceAudits: [json({
      id: index.planningAudit.id, kind: audit.kind, sourceReferenceId: source.reference.record.id,
      sourceSnapshotSHA256: source.reference.record.sourceSnapshotSHA256, sourceFactsSHA256: source.reference.record.factsSHA256,
      assumptionsCanonicalSHA256: index.planningAudit.assumptionsCanonicalSHA256, assumptions: audit.inputs.assumptions,
      sourceReported: source.reference.record.reported, independent: audit.independent,
      extent: audit.inputs.flow.operations[0].extent,
      molarMasses: audit.inputs.context.molarMasses ?? [],
      massBalances: cost.flow.massBalances, streams: cost.flow.streams, targets: cost.flow.targets,
      processAssessment: audit.inputs.assessment, flowChecks: cost.flow.checks,
      cost: {
        id: cost.id, scenarioId: cost.scenarioId, scenarioVersion: cost.scenarioVersion, scenarioHash: cost.scenarioHash,
        sourceFlowHash: cost.sourceFlowHash, contextHash: cost.contextHash, projectedFlowHash: cost.projectedFlowHash,
        flowResultHash: cost.flowResultHash, outputHash: cost.outputHash, actualFlowEvaluations: cost.actualFlowEvaluations,
        currency: cost.currency, priceDate: cost.priceDate, completeness: cost.completeness, financiallyRankable: cost.financiallyRankable,
        knownSubtotal: cost.knownSubtotal, purchaseCashOutlay: cost.purchaseCashOutlay, consumedMaterialValue: cost.consumedMaterialValue,
        batchCost: cost.batchCost, acceptedMassKg: cost.acceptedMassKg, costPerKgAccepted: cost.costPerKgAccepted,
        categories: cost.categories, missing: cost.missing, assumptions: cost.assumptions, limitations: cost.limitations,
      },
      withdrawals: audit.inputs.flow.targets.map(target => ({ targetId: target.id, withdrawals: target.withdrawals })),
      limitations: audit.limitations,
    })],
  });
}
