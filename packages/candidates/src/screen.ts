import type { Composition, Element, Phase, Structure } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';
import { immutable, normalizeComposition } from '../../core/src/composition.ts';
import { RationalArithmetic, type FractionConstructor } from '../../core/src/rational.ts';
import { requireOrderedStructure, validatePhase, type Immutable } from '../../core/src/structures.ts';
import { assertNativeProposalBatch, proposalCanonical, type ProposalAuthority, type ProposalBatch, type ProposalContracts, type ProposalHash } from './proposals.ts';

export const candidateScopeMethod = 'diagonal-periodic-translation-bipartite-v1';
export const candidateScopeProfile = Object.freeze({ maxReferences: 16, maxSites: 64, maxReferenceSites: 1024,
  maxCandidates: 128, maxReferenceBytes: 1048576, maxDistanceChecks: 2000000, maxEdgeVisits: 2000000,
  coordinateToleranceAngstrom: 0.001, latticeToleranceAngstrom: 0, minimumSeparationAngstrom: 0.2 });
export interface ReferenceEntry { id: string; composition: Composition; phase: Phase; structure: Structure }
export interface ReferenceCollection { schema: 1; id: string; version: string; snapshotDate: string; sourceIds: string[];
  searchScope: string; entries: ReferenceEntry[] }
export interface OxidationPolicy { schema: 1; id: string; states: { element: Element; oxidation: number }[] }
export interface ScopePin { referenceSHA256: string; referenceKind: 'synthetic-fixture' | 'reviewed-reference-snapshot';
  oxidationSHA256: string | null; oxidationKind: 'synthetic-fixture' | 'native-reviewed-oxidation-states' | null }
export interface AdmittedReferenceScope { readonly referenceSHA256: string; readonly collectionId: string }
interface NativeScope { owner: CandidateScreenAuthority; token: AdmittedReferenceScope; pin: ScopePin;
  collection: ReferenceCollection; keys: string[]; oxidation: OxidationPolicy | null }
export type PairResult = 'matched' | 'no-match-in-supported-procedure' | 'unknown-unsupported' | 'unknown-work-budget';
interface Work { distanceChecks: number; edgeVisits: number }
const scopes = new WeakMap<object, NativeScope>();
export class CandidateScreenError extends Error {
  readonly code: 'VALIDATION_FAILED' | 'REFERENCE_NOT_ADMITTED' | 'RESOURCE_LIMIT';
  constructor(code: CandidateScreenError['code']) { super(code); this.name = 'CandidateScreenError'; this.code = code; }
}
function check(value: unknown, code: CandidateScreenError['code'] = 'VALIDATION_FAILED'): asserts value { if (!value) throw new CandidateScreenError(code); }
function id(value: unknown): asserts value is string { check(typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(value)); }
function digest(value: unknown): asserts value is string { check(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)); }
function keys(value: unknown, expected: string[]) { check(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).sort().join(',') === expected.sort().join(',')); }
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
type Cell = Structure | Immutable<Structure>;
function diagonal(structure: Cell): number[] | null {
  if (!structure.periodic.every(Boolean)) return null;
  const rows = structure.lattice.vectors;
  if (rows.some((row, i) => row.some((value, j) => i === j ? !(value > 0) : value !== 0))) return null;
  return rows.map((row, i) => row[i]);
}
/** Elementary orthogonal-cell periodic distance only. Never called for a skew basis. */
function distance(a: readonly number[], b: readonly number[], lengths: number[], work: Work): number | null {
  if (work.distanceChecks >= candidateScopeProfile.maxDistanceChecks) return null;
  work.distanceChecks++;
  return Math.hypot(...a.map((value, axis) => {
    const delta = value - b[axis], nearest = delta - Math.round(delta);
    return nearest * lengths[axis];
  }));
}
function geometry(structure: Cell, work: Work): 'clear-in-supported-screen' | 'collision' | 'unknown-unsupported' | 'unknown-work-budget' {
  if (structure.sites.length > candidateScopeProfile.maxSites) return 'unknown-unsupported';
  const lengths = diagonal(structure); if (!lengths) return 'unknown-unsupported';
  if (lengths.some(length => length < candidateScopeProfile.minimumSeparationAngstrom)) return 'collision';
  for (let i = 0; i < structure.sites.length; i++) for (let j = 0; j < i; j++) {
    const d = distance(structure.sites[i].fractional, structure.sites[j].fractional, lengths, work);
    if (d === null) return 'unknown-work-budget';
    if (d < candidateScopeProfile.minimumSeparationAngstrom) return 'collision';
  }
  return 'clear-in-supported-screen';
}
function pair(a: Cell, b: Cell, work: Work): PairResult {
  const lengths = diagonal(a);
  if (!lengths || !diagonal(b) || a.sites.length > candidateScopeProfile.maxSites || b.sites.length > candidateScopeProfile.maxSites ||
      proposalCanonical(a.lattice) !== proposalCanonical(b.lattice) || a.sites.length !== b.sites.length) return 'unknown-unsupported';
  const n = a.sites.length;
  for (const anchor of b.sites) {
    if (anchor.species[0].element !== a.sites[0].species[0].element) continue;
    const shift = anchor.fractional.map((value, axis) => value - a.sites[0].fractional[axis]);
    const edges: number[][] = [];
    for (const source of a.sites) {
      const neighbours: number[] = [], moved = source.fractional.map((value, axis) => value + shift[axis]);
      for (let target = 0; target < n; target++) {
        if (source.species[0].element !== b.sites[target].species[0].element) continue;
        const d = distance(moved, b.sites[target].fractional, lengths, work);
        if (d === null) return 'unknown-work-budget';
        if (d <= candidateScopeProfile.coordinateToleranceAngstrom) neighbours.push(target);
      }
      edges.push(neighbours);
    }
    const assigned = new Array<number>(n).fill(-1);
    let exhausted = false;
    function augment(source: number, visited: boolean[]): boolean {
      for (const target of edges[source]) {
        if (work.edgeVisits >= candidateScopeProfile.maxEdgeVisits) { exhausted = true; return false; }
        work.edgeVisits++;
        if (visited[target]) continue;
        visited[target] = true;
        if (assigned[target] === -1 || augment(assigned[target], visited)) { assigned[target] = source; return true; }
        if (exhausted) return false;
      }
      return false;
    }
    let complete = true;
    for (let source = 0; source < n; source++) {
      if (!augment(source, new Array<boolean>(n).fill(false))) { complete = false; break; }
    }
    if (exhausted) return 'unknown-work-budget';
    if (complete) return 'matched';
  }
  return 'no-match-in-supported-procedure';
}
export interface CandidateScopeDecision {
  candidateId: string; geometryStatus: 'hypothetical_unrelaxed'; derivative: 'whole-site-substitution-of-admitted-parent';
  parentStructureId: string; compositionKey: string;
  geometry: ReturnType<typeof geometry>; charge: { status: 'balanced' | 'imbalanced' | 'unknown'; netOrderedCellCharge: number | null;
    policyId: string | null; policySHA256: string | null; policyKind: ScopePin['oxidationKind']; heuristicOnly: true };
  referenceComparison: { status: 'found-arrangement-in-searched-reference-scope' | 'not-found-in-searched-reference-scope' | 'known-composition-arrangement-unresolved' | 'unknown-incomplete-search';
    compositionMatches: string[]; comparisons: { referenceId: string; result: PairResult }[]; completeEquivalence: 'unknown' };
  modelApplicability: { status: 'not-evaluated'; reason: 'no-native-model-evaluation-integrated' };
  evaluationDisposition: 'abstained'; inheritedProperties: [];
}
/** Native host only; pin configuration/dependencies must never be guest controlled. */
export class CandidateScreenAuthority {
  #pins: ScopePin[]; #contracts: ProposalContracts; #hash: ProposalHash; #Fraction: FractionConstructor | undefined; #yield: () => Promise<void>;
  constructor(pins: readonly ScopePin[], services: { contracts: ProposalContracts; hash: ProposalHash; Fraction: FractionConstructor | undefined; yieldControl: () => Promise<void> }) {
    inspectJson(pins, { maxBytes: 32768, maxNodes: 1024, maxDepth: 8, maxArrayLength: 64 });
    check(Array.isArray(pins) && pins.length <= 64);
    for (const pin of pins) {
      keys(pin, ['referenceSHA256', 'referenceKind', 'oxidationSHA256', 'oxidationKind']); digest(pin.referenceSHA256);
      check(pin.referenceKind === 'synthetic-fixture' || pin.referenceKind === 'reviewed-reference-snapshot');
      if (pin.oxidationSHA256 === null) check(pin.oxidationKind === null);
      else { digest(pin.oxidationSHA256); check(pin.oxidationKind === 'synthetic-fixture' || pin.oxidationKind === 'native-reviewed-oxidation-states'); }
    }
    check(new Set(pins.map(pin => pin.referenceSHA256 + ':' + pin.oxidationSHA256)).size === pins.length);
    check(typeof services.hash === 'function' && Object.hasOwn(services, 'Fraction') &&
      (services.Fraction === undefined || typeof services.Fraction === 'function') && typeof services.yieldControl === 'function');
    for (const name of ['validateComposition', 'validateStructure', 'validatePhase', 'validateSpecimen'] as const) check(typeof services.contracts[name] === 'function');
    check(Array.isArray(services.contracts.elements) && services.contracts.elements.length === 118 && new Set(services.contracts.elements).size === 118);
    this.#pins = immutable(clone([...pins])); this.#contracts = { ...services.contracts, elements: immutable([...services.contracts.elements]) };
    this.#hash = services.hash; this.#Fraction = services.Fraction; this.#yield = services.yieldControl;
  }
  async #sha(value: unknown) { const hash = await this.#hash(proposalCanonical(value)); digest(hash); return hash; }
  #composition(composition: Composition, structure: Cell): string {
    const math = new RationalArithmetic(this.#Fraction), normalized = normalizeComposition(composition, this.#contracts, math);
    check(normalized.basisStatus === 'exact');
    const counts = new Map<Element, number>(); for (const site of structure.sites) counts.set(site.species[0].element, (counts.get(site.species[0].element) ?? 0) + 1);
    check(counts.size === normalized.elements.length);
    let ratio: string | undefined;
    for (const element of normalized.elements) {
      const count = counts.get(element.element); check(count !== undefined);
      const r = math.text(math.div(math.positive(String(count)), math.positive(element.amount)));
      if (ratio === undefined) ratio = r; else check(r === ratio);
    }
    const first = math.positive(normalized.elements[0].amount);
    return proposalCanonical(normalized.elements.map(entry => ({ element: entry.element, ratio: math.text(math.div(math.positive(entry.amount), first)) })));
  }
  async admitReference(input: ReferenceCollection, oxidationInput: OxidationPolicy | null = null): Promise<AdmittedReferenceScope> {
    inspectJson(input, { maxBytes: candidateScopeProfile.maxReferenceBytes, maxNodes: 50000, maxArrayLength: 1024, maxDepth: 40 });
    inspectJson(oxidationInput, { maxBytes: 16384, maxNodes: 1024, maxArrayLength: 118, maxDepth: 8 });
    const collection = clone(input), oxidation = clone(oxidationInput);
    const referenceSHA256 = await this.#sha(collection), oxidationSHA256 = oxidation && await this.#sha(oxidation);
    const pin = this.#pins.find(item => item.referenceSHA256 === referenceSHA256 && item.oxidationSHA256 === oxidationSHA256);
    check(pin, 'REFERENCE_NOT_ADMITTED');
    keys(collection, ['schema', 'id', 'version', 'snapshotDate', 'sourceIds', 'searchScope', 'entries']);
    check(collection.schema === 1); id(collection.id); id(collection.version);
    check(typeof collection.snapshotDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(collection.snapshotDate) && Number.isFinite(Date.parse(collection.snapshotDate)) && new Date(collection.snapshotDate).toISOString().slice(0, 10) === collection.snapshotDate);
    check(typeof collection.searchScope === 'string' && collection.searchScope.length > 0 && collection.searchScope.length <= 240);
    check(Array.isArray(collection.sourceIds) && collection.sourceIds.length > 0 && collection.sourceIds.length <= 64);
    collection.sourceIds.forEach(id); check(new Set(collection.sourceIds).size === collection.sourceIds.length);
    check(Array.isArray(collection.entries) && collection.entries.length <= candidateScopeProfile.maxReferences, 'RESOURCE_LIMIT');
    const identities = new Set<string>(), compositionKeys: string[] = []; let sites = 0;
    for (const entry of collection.entries) {
      keys(entry, ['id', 'composition', 'phase', 'structure']); id(entry.id);
      check(Array.isArray(entry.structure?.sites) && entry.structure.sites.length <= candidateScopeProfile.maxSites, 'RESOURCE_LIMIT');
      sites += entry.structure.sites.length; check(sites <= candidateScopeProfile.maxReferenceSites, 'RESOURCE_LIMIT');
      const structure = requireOrderedStructure(entry.structure, this.#contracts), phase = validatePhase(entry.phase, this.#contracts);
      check(phase.compositionId === entry.composition.id && structure.phaseId === phase.id && phase.structureIds.length === 1 && phase.structureIds[0] === structure.id);
      for (const recordId of [entry.id, entry.composition.id, phase.id, structure.id]) { id(recordId); check(!identities.has(recordId)); identities.add(recordId); }
      compositionKeys.push(this.#composition(entry.composition, structure));
    }
    if (oxidation) {
      keys(oxidation, ['schema', 'id', 'states']); check(oxidation.schema === 1); id(oxidation.id);
      check(Array.isArray(oxidation.states) && oxidation.states.length <= 118);
      const elements = new Set<Element>();
      for (const state of oxidation.states) { keys(state, ['element', 'oxidation']); check(this.#contracts.elements.includes(state.element) && !elements.has(state.element)); elements.add(state.element);
        check(Number.isSafeInteger(state.oxidation) && Math.abs(state.oxidation) <= 8); }
    }
    const token = immutable({ referenceSHA256, collectionId: collection.id });
    scopes.set(token, { owner: this, token, pin: immutable(clone(pin)), collection: immutable(collection), keys: compositionKeys, oxidation: immutable(oxidation) });
    return token;
  }
  async screen(authority: ProposalAuthority, batch: ProposalBatch, token: AdmittedReferenceScope) {
    assertNativeProposalBatch(authority, batch);
    const scope = token && scopes.get(token); check(scope && scope.owner === this, 'REFERENCE_NOT_ADMITTED');
    check(batch.candidates.length <= candidateScopeProfile.maxCandidates, 'RESOURCE_LIMIT');
    const work: Work = { distanceChecks: 0, edgeVisits: 0 }, decisions: CandidateScopeDecision[] = [];
    for (const candidate of batch.candidates) {
      await this.#yield();
      const structure = requireOrderedStructure(candidate.structure, this.#contracts);
      const compositionKey = this.#composition(candidate.composition, structure), compositionMatches: string[] = [];
      const comparisons: { referenceId: string; result: PairResult }[] = [];
      const geometric = geometry(structure, work);
      for (const [index, reference] of scope.collection.entries.entries()) {
        if (scope.keys[index] !== compositionKey) continue;
        compositionMatches.push(reference.id); comparisons.push({ referenceId: reference.id, result: pair(structure, reference.structure, work) });
      }
      const states = new Map(scope.oxidation?.states.map(state => [state.element, state.oxidation]));
      let net = 0, supported = scope.oxidation !== null;
      for (const site of structure.sites) { const state = states.get(site.species[0].element); if (state === undefined) supported = false; else net += state; }
      const matched = comparisons.some(item => item.result === 'matched'), exhausted = comparisons.some(item => item.result === 'unknown-work-budget');
      decisions.push({ candidateId: candidate.id, geometryStatus: candidate.geometryStatus, derivative: 'whole-site-substitution-of-admitted-parent',
        parentStructureId: candidate.generation.parent.structureId, compositionKey, geometry: geometric,
        charge: { status: supported ? net === 0 ? 'balanced' : 'imbalanced' : 'unknown', netOrderedCellCharge: supported ? net : null,
          policyId: scope.oxidation?.id ?? null, policySHA256: scope.pin.oxidationSHA256, policyKind: scope.pin.oxidationKind, heuristicOnly: true },
        referenceComparison: { status: matched ? 'found-arrangement-in-searched-reference-scope' : exhausted ? 'unknown-incomplete-search' : compositionMatches.length ? 'known-composition-arrangement-unresolved' : 'not-found-in-searched-reference-scope',
          compositionMatches, comparisons, completeEquivalence: 'unknown' },
        modelApplicability: { status: 'not-evaluated', reason: 'no-native-model-evaluation-integrated' }, evaluationDisposition: 'abstained', inheritedProperties: [] });
    }
    return immutable({ schema: 1 as const, method: candidateScopeMethod, profile: candidateScopeProfile, batch, reference: scope.collection,
      referenceSHA256: scope.pin.referenceSHA256, referenceKind: scope.pin.referenceKind, oxidationPolicy: scope.oxidation,
      oxidationSHA256: scope.pin.oxidationSHA256, decisions, work,
      limitations: ['No worldwide or patent novelty, complete crystallographic equivalence, model applicability, relaxation, stability or inherited measured properties.'] });
  }
}
