import type { MaterialRow, UnknownNumber, Provenance } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';
import { assessPropertyApplicability, convertQuantity, propertyDefinitions, validatePropertyConditions, validatePropertyRecord, type PropertyConditions, type PropertyRecord, type PropertyValidators } from '../../core/src/properties.ts';
import { canonicalPackJson } from './pack.ts';
import { CatalogueError, catalogueSnapshot, immutableData, type NativeCatalogue, type CatalogueCoverage } from './catalogue.ts';

export type EvidencePolicy = 'tutorial-records' | 'reviewed-source';
export interface PropertyFilter { readonly id: string; readonly at?: { readonly temperatureK?: number }; readonly conditions?: PropertyConditions; readonly minimum?: number; readonly maximum?: number }
export interface MaterialSearchRequest {
  readonly properties?: readonly PropertyFilter[]; readonly elements?: readonly string[]; readonly composition?: Readonly<Record<string, number>>;
  readonly phaseIds?: readonly string[]; readonly subjectKinds?: readonly ('phase' | 'structure' | 'specimen')[];
  readonly evidencePolicy: EvidencePolicy; readonly unknown: 'separate'; readonly limit: number;
}
export interface QueryServices extends PropertyValidators {
  readonly validateMaterialRow: (value: unknown) => value is MaterialRow;
  readonly hashText: (text: string) => Promise<string>; readonly now: () => number; readonly yieldControl: () => Promise<void>;
}
export interface QueryBudget { readonly maxSubjects: number; readonly maxObservations: number; readonly maxMilliseconds: number }
export interface PropertyDecision { readonly propertyId: string; readonly status: 'known' | 'unknown'; readonly value: UnknownNumber;
  readonly conditions: PropertyConditions; readonly observationIds: readonly string[]; readonly reasons: readonly string[] }
export interface MaterialQueryResult {
  readonly matches: readonly MaterialRow[]; readonly unknown: readonly MaterialRow[];
  readonly details: readonly { readonly id: string; readonly decisions: readonly PropertyDecision[]; readonly reasons: readonly string[] }[];
  readonly observations: readonly PropertyRecord[];
  readonly unresolvedSubjects: readonly { readonly id: string; readonly kind: string; readonly reason: string }[];
  readonly coverage: CatalogueCoverage & { readonly query: { readonly scannedSubjects: number; readonly totalSubjects: number; readonly excluded: number;
    readonly truncated: boolean; readonly stop: 'complete' | 'limit' | 'budget' | 'deadline' | 'cancelled' | 'unsupported'; readonly unsupportedFilters: readonly string[] } };
}
const unitFor: Readonly<Record<string, string>> = Object.freeze({ zt: '1', band_gap: 'eV', density: 'kg/m3', seebeck: 'uV/K',
  electrical_conductivity: 'S/m', thermal_conductivity: 'W/(m*K)', elastic_modulus: 'GPa', melting_temperature: 'K', optical_absorption_coefficient: '1/m' });
function fail(code: CatalogueError['code'], message: string): never { throw new CatalogueError(code, message); }
const queryResults = new WeakSet<object>();
const copied = <T>(value: T): T => immutableData(JSON.parse(JSON.stringify(value)) as T);
const keys = (value: unknown, allowed: readonly string[], required: readonly string[] = []) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('VALIDATION_FAILED', 'Query data object required');
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some(key => !allowed.includes(key)) || required.some(key => !Object.hasOwn(record, key))) fail('VALIDATION_FAILED', 'Unsupported or missing query fields');
};
function unknown(...reasons: string[]): UnknownNumber {
  if (!reasons.length || reasons.some(reason => typeof reason !== 'string' || !reason.length)) fail('VALIDATION_FAILED', 'Unknown evidence requires nonempty reasons');
  const nonempty: [string, ...string[]] = [reasons[0], ...reasons.slice(1)];
  return { status: 'unknown', reasons: nonempty };
}
const policyAllows = (provenance: Provenance, policy: EvidencePolicy): boolean => policy === 'tutorial-records'
  ? provenance.origin === 'synthetic_fixture' && provenance.phaseMatch === 'exact'
  : ['experimental', 'first_principles', 'fitted_model'].includes(provenance.origin) && ['reviewed_source', 'independently_tested'].includes(provenance.review) && provenance.phaseMatch === 'exact';

/** Retains every observation ID; multiple/uncertain observations never become an arbitrary preferred scalar. */
export function selectPropertyObservations(records: readonly PropertyRecord[], filter: PropertyFilter, policy: EvidencePolicy, validators: PropertyValidators): PropertyDecision {
  inspectJson([records, filter, policy], { maxBytes: 2 * 1024 * 1024, maxNodes: 80000, maxArrayLength: 1024, maxDepth: 24 });
  if (validateRequest({ properties: [filter], evidencePolicy: policy, unknown: 'separate', limit: 1 }).length) fail('UNSUPPORTED_CAPABILITY', 'Scalar property filter unsupported');
  const selected = records.map(record => validatePropertyRecord(record, validators)).filter(record => record.propertyId === filter.id), compatible: { value: number; record: PropertyRecord; conditions: PropertyConditions }[] = [];
  const reasons: string[] = [];
  for (const record of selected) {
    if (!policyAllows(record.provenance, policy)) { reasons.push(record.id + ':EVIDENCE_POLICY_UNSATISFIED'); continue; }
    // Tutorial policy intentionally asks each actual specimen's declared intrinsic context, plus requested T.
    const conditions: PropertyConditions = filter.conditions !== undefined ? JSON.parse(JSON.stringify(filter.conditions)) as PropertyConditions
      : policy === 'tutorial-records' && record.subject.kind === 'specimen' ? JSON.parse(JSON.stringify(record.conditions)) as PropertyConditions : {};
    if (filter.at?.temperatureK !== undefined) (conditions as { temperature?: PropertyConditions['temperature'] }).temperature = { value: filter.at.temperatureK, unit: 'K' };
    const decision = assessPropertyApplicability(record, { subject: record.subject, propertyId: record.propertyId,
      unit: unitFor[filter.id], ...(record.basis ? { basis: record.basis } : {}), conditions,
      evidence: { phaseMatch: 'exact', origins: policy === 'tutorial-records' ? ['synthetic_fixture'] : ['experimental', 'first_principles', 'fitted_model'] } }, validators);
    if (decision.status !== 'applicable') { reasons.push(...decision.reasons.map(reason => record.id + ':' + reason.field + ':CONTEXT_UNRESOLVED')); continue; }
    if (record.value.kind !== 'scalar' || record.value.value.status !== 'known') { reasons.push(record.id + ':KNOWN_SCALAR_UNAVAILABLE'); continue; }
    if (filter.id === 'band_gap' && record.basis !== 'electron excitation') { reasons.push(record.id + ':BASIS_UNSUPPORTED'); continue; }
    const quantity = convertQuantity({ value: record.value.value.value, unit: record.unit, ...(record.basis ? { basis: record.basis } : {}) }, unitFor[filter.id]);
    compatible.push({ value: quantity.value, record, conditions });
  }
  const observationIds = selected.map(record => record.id).sort();
  if (!selected.length) reasons.push('PROPERTY_NOT_PRESENT_IN_NAMED_SNAPSHOT');
  if (compatible.length > 1) reasons.push('MULTIPLE_COMPATIBLE_OBSERVATIONS_REQUIRE_EXPLICIT_RECONCILIATION');
  if (compatible.length === 1 && reasons.length === 0) return copied({ propertyId: filter.id, status: 'known', value: { status: 'known', value: compatible[0].value },
    conditions: compatible[0].conditions, observationIds, reasons: [] });
  return copied({ propertyId: filter.id, status: 'unknown', value: unknown(...(reasons.length ? [...new Set(reasons)] : ['COMPATIBLE_SCALAR_UNAVAILABLE'])),
    conditions: filter.conditions ?? (filter.at?.temperatureK === undefined ? {} : { temperature: { value: filter.at.temperatureK, unit: 'K' } }), observationIds, reasons: [...new Set(reasons)] });
}

/** An unread relevant partition can conceal a competing observation. */
export function requirePropertyCoverage(decision: PropertyDecision, unread: readonly { readonly propertyIds: readonly string[] }[]): PropertyDecision {
  if (!unread.some(shard => !shard.propertyIds.length || shard.propertyIds.includes(decision.propertyId))) return decision;
  const reasons = [...new Set([...decision.reasons, 'PROPERTY_SHARD_COVERAGE_INCOMPLETE'])];
  return copied({ ...decision, status: 'unknown' as const, value: unknown(...reasons), reasons });
}

function validateRequest(input: MaterialSearchRequest): readonly string[] {
  inspectJson(input, { maxBytes: 16384, maxNodes: 2048, maxDepth: 12, maxArrayLength: 128 });
  keys(input, ['properties', 'elements', 'composition', 'phaseIds', 'subjectKinds', 'evidencePolicy', 'unknown', 'limit'], ['evidencePolicy', 'unknown', 'limit']);
  if (!['tutorial-records', 'reviewed-source'].includes(input.evidencePolicy) || input.unknown !== 'separate') fail('VALIDATION_FAILED', 'Explicit supported evidence/unknown policy required');
  if (!Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > 200) fail('RESOURCE_LIMIT', 'Search row limit1..200 required');
  const unsupported: string[] = [];
  if (input.properties !== undefined) {
    if (!Array.isArray(input.properties) || input.properties.length > 8) fail('RESOURCE_LIMIT', 'Property filter count bound');
    const seen = new Set();
    for (const filter of input.properties) {
      keys(filter, ['id', 'at', 'conditions', 'minimum', 'maximum'], ['id']);
      if (typeof filter.id !== 'string' || seen.has(filter.id)) fail('VALIDATION_FAILED', 'Unique property IDs required'); seen.add(filter.id);
      if (!Object.hasOwn(propertyDefinitions, filter.id) || !Object.hasOwn(unitFor, filter.id)) unsupported.push(filter.id);
      if (filter.at !== undefined) { keys(filter.at, ['temperatureK']); if (filter.at.temperatureK !== undefined && (!Number.isFinite(filter.at.temperatureK) || filter.at.temperatureK <= 0)) fail('VALIDATION_FAILED', 'Positive finite absolute temperature required'); }
      if (filter.conditions !== undefined) { if (filter.at !== undefined) fail('VALIDATION_FAILED', 'Explicit conditions and legacy temperature selector cannot be combined'); validatePropertyConditions(filter.conditions); }
      for (const value of [filter.minimum, filter.maximum]) if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) fail('VALIDATION_FAILED', 'Finite scalar query bounds required');
      if (filter.minimum !== undefined && filter.maximum !== undefined && filter.minimum > filter.maximum) fail('VALIDATION_FAILED', 'Contradictory scalar bounds');
    }
  }
  for (const [values, name] of [[input.elements, 'elements'], [input.phaseIds, 'phaseIds'], [input.subjectKinds, 'subjectKinds']] as const) {
    if (values !== undefined && (!Array.isArray(values) || values.length > 118 || values.some(value => typeof value !== 'string') || new Set(values).size !== values.length)) fail('VALIDATION_FAILED', 'Bounded unique ' + name + ' required');
  }
  if (input.elements?.some(element => !/^[A-Z][a-z]?$/.test(element))) fail('VALIDATION_FAILED', 'Element symbols required');
  if (input.subjectKinds?.some(kind => !['phase', 'structure', 'specimen'].includes(kind))) fail('VALIDATION_FAILED', 'Explicit supported subject kind required');
  if (input.phaseIds?.some(id => !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(id))) fail('VALIDATION_FAILED', 'Bounded phase IDs required');
  if (input.composition !== undefined) { keys(input.composition, Object.keys(input.composition)); if (!Object.keys(input.composition).length || Object.keys(input.composition).length > 118) fail('VALIDATION_FAILED', 'Nonempty composition required'); for (const [element, amount] of Object.entries(input.composition)) if (!/^[A-Z][a-z]?$/.test(element) || !Number.isSafeInteger(amount) || amount < 1 || amount > 10000) fail('VALIDATION_FAILED', 'Bounded positive integer nominal composition filter required'); }
  return unsupported;
}
function rationalCountsKey(entries: readonly { element: string; amount: string }[]): string | null {
  if (entries.some(entry => !/^[1-9][0-9]{0,5}$/.test(entry.amount))) return null;
  const amounts = entries.map(entry => BigInt(entry.amount));
  const gcd = (a: bigint, b: bigint): bigint => b ? gcd(b, a % b) : a;
  const divisor = amounts.reduce(gcd);
  return entries.map((entry, index) => ({ element: entry.element, amount: amounts[index] / divisor })).sort((a, b) => a.element < b.element ? -1 : 1).map(entry => entry.element + ':' + entry.amount).join('|');
}

export async function searchMaterials(catalogue: NativeCatalogue, input: MaterialSearchRequest, services: QueryServices,
  options: { budget?: QueryBudget; signal?: AbortSignal } = {}): Promise<MaterialQueryResult> {
  const unsupported = validateRequest(input), data = catalogueSnapshot(catalogue);
  const budget = options.budget ?? { maxSubjects: 2048, maxObservations: 10000, maxMilliseconds: 5000 };
  inspectJson(budget); keys(budget, ['maxSubjects', 'maxObservations', 'maxMilliseconds'], ['maxSubjects', 'maxObservations', 'maxMilliseconds']);
  if (!Number.isSafeInteger(budget.maxSubjects) || budget.maxSubjects < 1 || budget.maxSubjects > 4096 || !Number.isSafeInteger(budget.maxObservations) || budget.maxObservations < 1 || budget.maxObservations > 20000 || !Number.isSafeInteger(budget.maxMilliseconds) || budget.maxMilliseconds < 1 || budget.maxMilliseconds > 30000) fail('RESOURCE_LIMIT', 'Query budget outside bounded profile');
  const subjects = [...data.tables.phases.values(), ...data.tables.structures.values(), ...data.tables.specimens.values()]
    .filter(record => !input.subjectKinds || input.subjectKinds.includes(record.kind)).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const visitedShards = new Set(data.coverage.visitedShards);
  const unreadPropertyShards = data.manifest.shards.filter(shard => shard.kind === 'properties' && !visitedShards.has(shard.id));
  const matches: MaterialRow[] = [], unknownRows: MaterialRow[] = [], details: MaterialQueryResult['details'][number][] = [], unresolved: MaterialQueryResult['unresolvedSubjects'][number][] = [];
  let scanned = 0, excluded = 0, observationsVisited = 0, stop: MaterialQueryResult['coverage']['query']['stop'] = unsupported.length ? 'unsupported' : 'complete';
  const usedObservations = new Map<string, PropertyRecord>(), start = services.now();
  if (!unsupported.length) for (const subject of subjects) {
    if (options.signal?.aborted) { stop = 'cancelled'; break; }
    if (services.now() - start > budget.maxMilliseconds) { stop = 'deadline'; break; }
    if (scanned >= budget.maxSubjects || observationsVisited >= budget.maxObservations) { stop = 'budget'; break; }
    if (matches.length >= input.limit || unknownRows.length >= input.limit) { stop = 'limit'; break; }
    scanned++;
    const phaseId = subject.kind === 'phase' ? subject.id : subject.phaseId;
    const phase = data.tables.phases.get(phaseId), composition = phase ? data.tables.compositions.get(phase.compositionId) : undefined;
    if (!phase || !composition) { unresolved.push({ id: subject.id, kind: subject.kind, reason: 'IDENTITY_GRAPH_INCOMPLETE' }); continue; }
    if (input.phaseIds && !input.phaseIds.includes(phaseId)) { excluded++; continue; }
    if (input.elements && !input.elements.every(element => composition.elements.some(entry => entry.element === element))) { excluded++; continue; }
    const reasons: string[] = [];
    if (input.composition) {
      const actual = rationalCountsKey(composition.elements), expected = rationalCountsKey(Object.entries(input.composition).map(([element, amount]) => ({ element, amount: String(amount) })));
      if (actual === null || composition.basisStatus !== 'exact') reasons.push('COMPOSITION_BASIS_OR_INTEGER_PROFILE_UNRESOLVED');
      else if (actual !== expected) { excluded++; continue; }
    }
    if (!policyAllows(subject.provenance, input.evidencePolicy)) reasons.push('SUBJECT_EVIDENCE_POLICY_UNSATISFIED');
    const sourceObservations = [...data.tables.properties.values()].filter(record => record.subject.kind === subject.kind && record.subject.id === subject.id);
    observationsVisited += sourceObservations.length;
    if (observationsVisited > budget.maxObservations) { stop = 'budget'; break; }
    const decisions = (input.properties ?? []).map(filter => {
      const decision = selectPropertyObservations(sourceObservations, filter, input.evidencePolicy, services);
      // A missing relevant partition can contain a second compatible observation.
      // Preserve loaded evidence while withholding the aggregate scalar decision.
      return requirePropertyCoverage(decision, unreadPropertyShards);
    });
    let outside = false;
    for (const [index, decision] of decisions.entries()) {
      decision.observationIds.forEach(id => { const record = data.tables.properties.get(id); if (record) usedObservations.set(id, record); });
      if (decision.status === 'unknown') reasons.push(...decision.reasons);
      else if (decision.value.status === 'known') { const filter = input.properties![index]; if (filter.minimum !== undefined && decision.value.value < filter.minimum || filter.maximum !== undefined && decision.value.value > filter.maximum) outside = true; }
    }
    if (outside) { excluded++; continue; }
    if (new Set(decisions.flatMap(decision => decision.observationIds)).size > 128) {
      unresolved.push({ id: subject.id, kind: subject.kind, reason: 'OBSERVATION_LINEAGE_PROFILE_EXCEEDED' }); stop = 'budget'; break;
    }
    const zt = decisions.find(decision => decision.propertyId === 'zt');
    const form = subject.kind === 'specimen' && subject.form !== 'unknown' ? { status: 'known', value: subject.form } : { status: 'unknown', reasons: ['Subject has no declared specimen form'] };
    const inputHash = await services.hashText(canonicalPackJson({ catalogHash: data.hash, input, subject: { kind: subject.kind, id: subject.id }, observationIds: decisions.flatMap(decision => decision.observationIds) }));
    if (options.signal?.aborted) { stop = 'cancelled'; break; }
    if (!/^[a-f0-9]{64}$/.test(inputHash)) fail('DATA_CORRUPT', 'Query hash provider failed');
    const row: unknown = { id: subject.id, subject: { kind: subject.kind, id: subject.id }, phaseId, compositionId: composition.id,
      formulaLabel: composition.formulaLabel, form, properties: { zt: zt?.value ?? unknown('ZT_NOT_SELECTED'), conditions: zt?.conditions ?? {},
        observationIds: [...new Set(decisions.flatMap(decision => decision.observationIds))] }, inputHash, catalogHash: data.hash, provenance: subject.provenance,
      ...(subject.kind === 'specimen' ? { specimenId: subject.id } : subject.kind === 'structure' ? { structureId: subject.id } : {}) };
    if (!services.validateMaterialRow(row)) fail('DATA_CORRUPT', 'Generated MaterialRow contract rejected native projection');
    const material = copied(row);
    details.push(copied({ id: material.id, decisions, reasons: [...new Set(reasons)] }));
    if (reasons.length) unknownRows.push(material); else matches.push(material);
    await services.yieldControl();
  }
  const result = copied({ matches, unknown: unknownRows, details, observations: [...usedObservations.values()], unresolvedSubjects: unresolved,
    coverage: { ...data.coverage, query: { scannedSubjects: scanned, totalSubjects: subjects.length, excluded,
      truncated: unsupported.length > 0 || stop !== 'complete', stop, unsupportedFilters: unsupported } } });
  queryResults.add(result); return result;
}

/** Native projection/page only. Public adapters must still validate their concrete generated page DTO. */
export function pageMaterials(result: MaterialQueryResult, collection: 'matches' | 'unknown', options: { offset: number; limit: number; fields?: readonly string[] }): readonly unknown[] {
  if (!queryResults.has(result)) fail('VALIDATION_FAILED', 'Native query result required for paging');
  inspectJson(options); keys(options, ['offset', 'limit', 'fields'], ['offset', 'limit']);
  if (!['matches', 'unknown'].includes(collection) || !Number.isSafeInteger(options.offset) || options.offset < 0 || !Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 100) fail('VALIDATION_FAILED', 'Bounded material paging required');
  const allowed = ['id', 'subject', 'phaseId', 'compositionId', 'formulaLabel', 'form', 'properties', 'specimenId', 'structureId', 'inputHash', 'catalogHash', 'provenance'];
  if (options.fields && (!Array.isArray(options.fields) || options.fields.length > allowed.length || options.fields.some(field => !allowed.includes(field)) || new Set(options.fields).size !== options.fields.length)) fail('UNSUPPORTED_CAPABILITY', 'Only documented material projections are supported');
  const rows = result[collection].slice(options.offset, options.offset + options.limit);
  return copied(options.fields ? rows.map(row => Object.fromEntries(options.fields!.filter(field => Object.hasOwn(row, field)).map(field => [field, row[field as keyof MaterialRow]]))) : rows);
}
