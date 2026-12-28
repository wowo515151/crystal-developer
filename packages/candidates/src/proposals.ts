import type { Composition, Element, Phase, Provenance, Site, Structure } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';
import { immutable, normalizeComposition, type CompositionContracts } from '../../core/src/composition.ts';
import { RationalArithmetic, type FractionConstructor } from '../../core/src/rational.ts';
import { requireOrderedStructure, validatePhase, type Immutable, type StructureContracts } from '../../core/src/structures.ts';

export const proposalProfile = Object.freeze({ maxCandidates: 128, maxSites: 256, maxTuples: 4096,
  maxSiteVisits: 32768, maxGroups: 16, maxChoices: 16, prototypeBytes: 131072, policyBytes: 32768 });
export const proposalMethod = 'ordered-whole-site-substitution-v1';
export type ProposalHash = (text: string) => Promise<string>;
export interface ProposalContracts extends StructureContracts, CompositionContracts {}
export interface PrototypeBundle { schema: 1; id: string; family: string; composition: Composition; phase: Phase; structure: Structure }
export interface SelectionPolicy {
  schema: 1; id: string; prototypeSHA256: string;
  groups: { id: string; siteIds: string[]; allowedElements: Element[] }[];
  compositionLimits: { maxDistinctElements: number; counts: { element: Element; minimum: number; maximum: number }[] };
  limits: { maxCandidates: number; maxSites: number; maxTuples: number; maxSiteVisits: number };
}
export interface PrototypePin { prototypeSHA256: string; policySHA256: string; scope: 'synthetic-fixture' | 'reviewed-source-prototype' }
export interface AdmittedPrototype { readonly prototypeSHA256: string; readonly policySHA256: string; readonly scope: PrototypePin['scope'] }
export interface ProposalRequest { runId: string; seed: string; budget: { maxCandidates: number; maxTuples: number; maxSiteVisits: number } }
export interface WholeSiteTransform { groupId: string; targetElement: Element; sites: { parentSiteId: string; fromElement: Element }[] }
export interface CandidateProposal {
  id: string; geometryStatus: 'hypothetical_unrelaxed'; composition: Composition; phase: Phase; structure: Structure;
  generation: { method: typeof proposalMethod; runId: string; seed: string; traversalIndex: number; tupleIndex: number;
    parent: AdmittedPrototype & { prototypeId: string; family: string; compositionId: string; phaseId: string; structureId: string };
    transforms: WholeSiteTransform[]; siteLineage: { siteId: string; parentSiteId: string }[];
    canonicalComposition: { element: Element; amount: string }[]; fingerprint: string; parentSymmetrySHA256: string };
  inheritedProperties: []; referenceComparison: 'not-performed';
}
export interface ProposalDecision { traversalIndex: number; tupleIndex: number; choices: { groupId: string; targetElement: Element }[];
  disposition: 'retained' | 'unchanged-source' | 'duplicate' | 'composition-limit' | 'cancelled'; fingerprint?: string; candidateId?: string; duplicateOf?: string }
export interface ProposalBatch {
  schema: 1; method: typeof proposalMethod; parentPrototype: PrototypeBundle; policy: SelectionPolicy; admission: AdmittedPrototype;
  runId: string; seed: string; traversal: { method: 'mixed-radix-cyclic-offset-v1'; offset: number; totalTuples: number };
  candidates: CandidateProposal[]; decisions: ProposalDecision[];
  accounting: { visitedTuples: number; retained: number; unchangedSource: number; duplicates: number; compositionLimited: number;
    cancelledTuples: number; siteVisits: number; unvisitedTuples: number; stop: 'complete' | 'cancelled' | 'candidate-budget' | 'tuple-budget' | 'site-budget' };
  duplicateScope: { kind: 'current-batch' | 'one-prior-issued-batch-and-current-batch'; priorScopeSHA256: string | null };
  referenceComparison: 'not-performed'; limitations: string[];
}
interface NativeData { authority: ProposalAuthority; token: AdmittedPrototype; prototype: PrototypeBundle; policy: SelectionPolicy;
  groups: SelectionPolicy['groups']; total: number; sourceFingerprint: string; symmetrySHA256: string }
interface BatchScope { native: NativeData; runId: string; seed: string; retained: { fingerprint: string; id: string }[] }
const admitted = new WeakMap<object, NativeData>(), issuedBatches = new WeakMap<object, BatchScope>();
/** Native adapter for downstream screening; serialized/caller-created batches grant no authority. */
export function assertNativeProposalBatch(authority: ProposalAuthority, batch: ProposalBatch): void {
  const scope = batch && issuedBatches.get(batch);
  requireValue(scope && scope.native.authority === authority, 'PROTOTYPE_NOT_ADMITTED');
}
const digestPattern = /^[a-f0-9]{64}$/;
export class ProposalError extends Error {
  readonly code: 'VALIDATION_FAILED' | 'RESOURCE_LIMIT' | 'PROTOTYPE_NOT_ADMITTED' | 'INTEGRITY_MISMATCH' | 'UNSUPPORTED';
  constructor(code: ProposalError['code']) { super(code); this.name = 'ProposalError'; this.code = code; }
}
function fail(code: ProposalError['code'] = 'VALIDATION_FAILED'): never { throw new ProposalError(code); }
function requireValue(value: unknown, code: ProposalError['code'] = 'VALIDATION_FAILED'): asserts value { if (!value) fail(code); }
function id(value: unknown): asserts value is string { requireValue(typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(value)); }
function digest(value: unknown): asserts value is string { requireValue(typeof value === 'string' && digestPattern.test(value), 'INTEGRITY_MISMATCH'); }
function integer(value: unknown, minimum: number, maximum: number): asserts value is number { requireValue(typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum); }
function keys(value: unknown, expected: string[]): asserts value is Record<string, unknown> {
  requireValue(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).sort().join(',') === [...expected].sort().join(','));
}
function wire(value: unknown, maxBytes: number) { inspectJson(value, { maxBytes, maxNodes: 50000, maxDepth: 40, maxArrayLength: 4096 }); }
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
/** Sorted JSON object keys; arrays retain their declared order. Inspect before use on untrusted data. */
export function proposalCanonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(proposalCanonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + proposalCanonical((value as Record<string, unknown>)[key])).join(',') + '}';
  return JSON.stringify(value);
}
function geometry(structure: Structure | Immutable<Structure>) {
  return { method: 'exact-represented-cell-v1', lattice: structure.lattice, periodic: structure.periodic,
    sites: structure.sites.map(site => ({ fractional: site.fractional, element: site.species[0].element }))
      .sort((a, b) => { const x = proposalCanonical(a), y = proposalCanonical(b); return x < y ? -1 : x > y ? 1 : 0; }) };
}
const limitations = [
  'Ordered whole-site element replacement in an explicitly admitted represented cell only; no relaxation, equilibrium lattice, space-group assignment, charge/oxidation inference, disorder resolution or stability/synthesis prediction.',
  'Parent source citations and geometry are lineage only. Source computed/measured properties, specimen identity, process evidence, yield and prices are not inherited.',
  'Exact represented-cell fingerprint only; no tolerance, translation/rotation, symmetry, supercell or reference-catalogue matching. Reference comparison and global novelty are not assessed.',
  'Budget/cancellation can leave finite tuples unvisited; those are not generated or evaluated candidates. No public SDK, producer eligibility, model inference or real campaign integration.',
];

/** Native host owns pins, validators, arithmetic backend and SHA256. An explicit
 * undefined Fraction selects RationalArithmetic's existing native-ratio backend.
 * Do not expose this factory or its dependencies to guest code. Caller labels
 * cannot authorize a prototype: both exact canonical hashes need native pins.
 */
export class ProposalAuthority {
  #pins: PrototypePin[]; #contracts: ProposalContracts; #hash: ProposalHash; #Fraction: FractionConstructor | undefined;
  #yield: () => Promise<void>;
  constructor(pins: readonly PrototypePin[], services: { contracts: ProposalContracts; hash: ProposalHash; Fraction: FractionConstructor | undefined; yieldControl: () => Promise<void> }) {
    wire(pins, 32768); requireValue(Array.isArray(pins) && pins.length <= 64);
    const pairs = new Set<string>();
    for (const pin of pins) { keys(pin, ['prototypeSHA256', 'policySHA256', 'scope']); digest(pin.prototypeSHA256); digest(pin.policySHA256);
      requireValue(pin.scope === 'synthetic-fixture' || pin.scope === 'reviewed-source-prototype'); const pair = pin.prototypeSHA256 + pin.policySHA256; requireValue(!pairs.has(pair)); pairs.add(pair); }
    requireValue(typeof services.hash === 'function' && Object.hasOwn(services, 'Fraction') && (services.Fraction === undefined || typeof services.Fraction === 'function') && typeof services.yieldControl === 'function');
    for (const name of ['validateComposition', 'validatePhase', 'validateStructure', 'validateSpecimen'] as const) requireValue(typeof services.contracts[name] === 'function');
    requireValue(Array.isArray(services.contracts.elements) && services.contracts.elements.length === 118 && new Set(services.contracts.elements).size === 118);
    this.#pins = immutable(clone([...pins])); this.#contracts = { ...services.contracts, elements: immutable([...services.contracts.elements]) };
    this.#hash = services.hash; this.#Fraction = services.Fraction; this.#yield = services.yieldControl;
  }
  async #sha(value: unknown): Promise<string> { const result = await this.#hash(proposalCanonical(value)); digest(result); return result; }
  /** Transfer an issued batch capability across the executor's canonical JSON capture.
   * The captured value must be structurally identical to a batch issued by this authority.
   */
  bindCapturedBatch(original: ProposalBatch, captured: ProposalBatch): void {
    const scope = original && issuedBatches.get(original);
    requireValue(scope && scope.native.authority === this, 'PROTOTYPE_NOT_ADMITTED');
    wire(captured, 8 * 1024 * 1024);
    requireValue(proposalCanonical(original) === proposalCanonical(captured), 'INTEGRITY_MISMATCH');
    issuedBatches.set(captured, scope);
  }
  async admit(prototypeInput: unknown, policyInput: unknown): Promise<AdmittedPrototype> {
    wire(prototypeInput, proposalProfile.prototypeBytes); wire(policyInput, proposalProfile.policyBytes);
    keys(prototypeInput, ['schema', 'id', 'family', 'composition', 'phase', 'structure']); keys(policyInput, ['schema', 'id', 'prototypeSHA256', 'groups', 'compositionLimits', 'limits']);
    const prototype = clone(prototypeInput) as unknown as PrototypeBundle, policy = clone(policyInput) as unknown as SelectionPolicy;
    requireValue(prototype.schema === 1 && policy.schema === 1); id(prototype.id); id(prototype.family); id(policy.id); digest(policy.prototypeSHA256);
    const prototypeSHA256 = await this.#sha(prototype), policySHA256 = await this.#sha(policy);
    const pin = this.#pins.find(item => item.prototypeSHA256 === prototypeSHA256 && item.policySHA256 === policySHA256);
    requireValue(pin, 'PROTOTYPE_NOT_ADMITTED'); requireValue(policy.prototypeSHA256 === prototypeSHA256, 'INTEGRITY_MISMATCH');
    requireValue(prototype.structure && typeof prototype.structure === 'object' && Array.isArray(prototype.structure.sites));
    integer(prototype.structure.sites.length, 1, proposalProfile.maxSites);
    const structure = requireOrderedStructure(prototype.structure, this.#contracts), phase = validatePhase(prototype.phase, this.#contracts);
    requireValue(structure.periodic.every(value => value), 'UNSUPPORTED');
    const arithmetic = new RationalArithmetic(this.#Fraction), composition = normalizeComposition(prototype.composition, this.#contracts, arithmetic);
    requireValue(phase.compositionId === composition.id && structure.phaseId === phase.id && phase.structureIds.length === 1 && phase.structureIds[0] === structure.id);
    requireValue(new Set([prototype.id, composition.id, phase.id, structure.id, policy.id]).size === 5);
    requireValue(composition.basisStatus === 'exact', 'UNSUPPORTED');
    const counts = new Map<Element, number>();
    for (const site of structure.sites) counts.set(site.species[0].element, (counts.get(site.species[0].element) ?? 0) + 1);
    requireValue(counts.size === composition.elements.length);
    let ratio: string | undefined;
    for (const entry of composition.elements) {
      const count = counts.get(entry.element); requireValue(count !== undefined);
      const value = arithmetic.text(arithmetic.div(arithmetic.positive(String(count)), arithmetic.positive(entry.amount)));
      if (ratio === undefined) ratio = value; else requireValue(ratio === value);
    }
    keys(policy.limits, ['maxCandidates', 'maxSites', 'maxTuples', 'maxSiteVisits']);
    integer(policy.limits.maxCandidates, 1, 128); integer(policy.limits.maxSites, 1, 256); integer(policy.limits.maxTuples, 1, 4096); integer(policy.limits.maxSiteVisits, 1, 32768);
    requireValue(structure.sites.length <= policy.limits.maxSites);
    keys(policy.compositionLimits, ['maxDistinctElements', 'counts']); integer(policy.compositionLimits.maxDistinctElements, 1, 118);
    requireValue(Array.isArray(policy.compositionLimits.counts) && policy.compositionLimits.counts.length <= 118);
    const countElements = new Set<Element>();
    for (const count of policy.compositionLimits.counts) { keys(count, ['element', 'minimum', 'maximum']); requireValue(this.#contracts.elements.includes(count.element) && !countElements.has(count.element)); countElements.add(count.element); integer(count.minimum, 0, 256); integer(count.maximum, count.minimum, 256); }
    requireValue(Array.isArray(policy.groups) && policy.groups.length > 0 && policy.groups.length <= 16);
    const occupied = new Set<string>(), groupIds = new Set<string>(), order = new Map(this.#contracts.elements.map((element, index) => [element, index]));
    let total = 1;
    for (const group of policy.groups) {
      keys(group, ['id', 'siteIds', 'allowedElements']); id(group.id); requireValue(!groupIds.has(group.id)); groupIds.add(group.id);
      requireValue(Array.isArray(group.siteIds) && group.siteIds.length > 0 && group.siteIds.length <= 256);
      for (const siteId of group.siteIds) { id(siteId); requireValue(!occupied.has(siteId) && structure.sites.some(site => site.id === siteId)); occupied.add(siteId); }
      requireValue(Array.isArray(group.allowedElements) && group.allowedElements.length > 0 && group.allowedElements.length <= 16);
      requireValue(new Set(group.allowedElements).size === group.allowedElements.length && group.allowedElements.every(element => order.has(element)));
      total *= group.allowedElements.length; requireValue(total <= 4096, 'RESOURCE_LIMIT');
    }
    const groups = clone(policy.groups).map(group => ({ ...group, siteIds: group.siteIds.sort(), allowedElements: group.allowedElements.sort((a, b) => order.get(a)! - order.get(b)!) }))
      .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const token = immutable({ prototypeSHA256, policySHA256, scope: pin.scope });
    admitted.set(token, { authority: this, token, prototype: immutable(prototype), policy: immutable(policy), groups: immutable(groups), total,
      sourceFingerprint: await this.#sha(geometry(structure)), symmetrySHA256: await this.#sha(structure.symmetry) });
    return token;
  }
  async generate(token: AdmittedPrototype, requestInput: ProposalRequest, options: { signal?: { readonly aborted: boolean }; previousBatch?: ProposalBatch } = {}): Promise<ProposalBatch> {
    const native = token && admitted.get(token); requireValue(native && native.authority === this, 'PROTOTYPE_NOT_ADMITTED');
    wire(requestInput, 4096); keys(requestInput, ['runId', 'seed', 'budget']); keys(requestInput.budget, ['maxCandidates', 'maxTuples', 'maxSiteVisits']);
    id(requestInput.runId); id(requestInput.seed); const request = clone(requestInput), { prototype, policy, groups } = native;
    integer(request.budget.maxCandidates, 1, policy.limits.maxCandidates); integer(request.budget.maxTuples, 1, policy.limits.maxTuples); integer(request.budget.maxSiteVisits, 1, policy.limits.maxSiteVisits);
    const prior = options.previousBatch && issuedBatches.get(options.previousBatch);
    if (options.previousBatch) requireValue(prior && prior.native === native && prior.runId === request.runId && prior.seed === request.seed, 'PROTOTYPE_NOT_ADMITTED');
    const seen = new Map((prior?.retained ?? []).map(item => [item.fingerprint, item.id]));
    const offset = parseInt((await this.#sha({ method: proposalMethod, seed: request.seed })).slice(0, 8), 16) % native.total;
    const result: ProposalBatch = { schema: 1, method: proposalMethod, parentPrototype: prototype, policy, admission: token, runId: request.runId, seed: request.seed,
      traversal: { method: 'mixed-radix-cyclic-offset-v1', offset, totalTuples: native.total }, candidates: [], decisions: [],
      accounting: { visitedTuples: 0, retained: 0, unchangedSource: 0, duplicates: 0, compositionLimited: 0, cancelledTuples: 0, siteVisits: 0, unvisitedTuples: native.total, stop: 'complete' },
      duplicateScope: { kind: prior ? 'one-prior-issued-batch-and-current-batch' : 'current-batch', priorScopeSHA256: prior ? await this.#sha(prior.retained) : null },
      referenceComparison: 'not-performed', limitations: [...limitations] };
    const stopped = () => options.signal?.aborted === true;
    for (let traversalIndex = 0; traversalIndex < native.total; traversalIndex++) {
      const a = result.accounting;
      if (stopped()) { a.stop = 'cancelled'; break; }
      if (a.retained >= request.budget.maxCandidates) { a.stop = 'candidate-budget'; break; }
      if (a.visitedTuples >= request.budget.maxTuples) { a.stop = 'tuple-budget'; break; }
      if (prototype.structure.sites.length > request.budget.maxSiteVisits - a.siteVisits) { a.stop = 'site-budget'; break; }
      await this.#yield(); if (stopped()) { a.stop = 'cancelled'; break; }
      const tupleIndex = (offset + traversalIndex) % native.total;
      let radix = tupleIndex;
      const choices = new Array<Element>(groups.length);
      for (let index = groups.length - 1; index >= 0; index--) { choices[index] = groups[index].allowedElements[radix % groups[index].allowedElements.length]; radix = Math.floor(radix / groups[index].allowedElements.length); }
      const decision: ProposalDecision = { traversalIndex, tupleIndex, choices: groups.map((group, index) => ({ groupId: group.id, targetElement: choices[index] })), disposition: 'cancelled' };
      a.visitedTuples++; a.siteVisits += prototype.structure.sites.length; a.unvisitedTuples--;
      const assignments = new Map<string, Element>(); groups.forEach((group, index) => group.siteIds.forEach(siteId => assignments.set(siteId, choices[index])));
      const sites: Site[] = prototype.structure.sites.map((site): Site => ({ ...clone(site), species: [{ element: assignments.get(site.id) ?? site.species[0].element, occupancy: 1 }] }));
      requireValue(sites.length > 0);
      const decoratedSites: Structure['sites'] = [sites[0], ...sites.slice(1)];
      const fingerprint = await this.#sha(geometry({ ...prototype.structure, sites: decoratedSites })); decision.fingerprint = fingerprint;
      if (stopped()) { a.cancelledTuples++; result.decisions.push(decision); a.stop = 'cancelled'; break; }
      if (fingerprint === native.sourceFingerprint) { decision.disposition = 'unchanged-source'; a.unchangedSource++; }
      else if (seen.has(fingerprint)) { decision.disposition = 'duplicate'; decision.duplicateOf = seen.get(fingerprint)!; a.duplicates++; }
      else {
        const counts = new Map<Element, number>(); for (const site of sites) counts.set(site.species[0].element, (counts.get(site.species[0].element) ?? 0) + 1);
        if (counts.size > policy.compositionLimits.maxDistinctElements || policy.compositionLimits.counts.some(bound => (counts.get(bound.element) ?? 0) < bound.minimum || (counts.get(bound.element) ?? 0) > bound.maximum)) {
          decision.disposition = 'composition-limit'; a.compositionLimited++;
        } else {
          const content = await this.#sha({ method: proposalMethod, prototypeSHA256: token.prototypeSHA256, policySHA256: token.policySHA256, runId: request.runId, seed: request.seed, fingerprint });
          if (stopped()) { a.cancelledTuples++; result.decisions.push(decision); a.stop = 'cancelled'; break; }
          const candidateId = 'candidate:' + content, compositionId = 'candidate:composition:' + content, phaseId = 'candidate:phase:' + content, structureId = 'candidate:structure:' + content;
          const provenance: Provenance = { origin: 'heuristic', extraction: 'derived', review: 'validated_schema', phaseMatch: 'unresolved',
            sources: clone(prototype.structure.provenance.sources), methodId: proposalMethod, methodVersion: '1',
            inputIds: [prototype.id, prototype.composition.id, prototype.phase.id, prototype.structure.id, policy.id], limitations: [...limitations] };
          const elements = this.#contracts.elements.filter(element => counts.has(element)).map(element => ({ element, amount: String(counts.get(element)!) }));
          const label = elements.map(entry => entry.element + (entry.amount === '1' ? '' : entry.amount)).join('');
          const composition = normalizeComposition({ id: compositionId, kind: 'composition', formulaLabel: label, basis: 'fully expanded ordered cell site counts', basisStatus: 'exact', elements, provenance }, this.#contracts, new RationalArithmetic(this.#Fraction));
          const phase: Phase = { id: phaseId, kind: 'phase', compositionId, formulaLabel: label, structureIds: [structureId], label: 'Hypothetical unrelaxed substitution', provenance: clone(provenance) };
          const lineage = sites.map((site, index) => ({ siteId: 'candidate:site:' + content + ':' + index, parentSiteId: site.id }));
          const generatedSites: Site[] = sites.map((site, index): Site => ({ ...site, id: lineage[index].siteId }));
          const structure: Structure = { id: structureId, kind: 'structure', phaseId, lattice: clone(prototype.structure.lattice), periodic: clone(prototype.structure.periodic),
            sites: [generatedSites[0], ...generatedSites.slice(1)], symmetry: { status: 'not-assigned', parentSymmetrySHA256: native.symmetrySHA256 }, provenance: clone(provenance) };
          validatePhase(phase, this.#contracts); requireOrderedStructure(structure, this.#contracts);
          const transforms = groups.map((group, index) => ({ groupId: group.id, targetElement: choices[index], sites: group.siteIds.map(parentSiteId => ({ parentSiteId, fromElement: prototype.structure.sites.find(site => site.id === parentSiteId)!.species[0].element })) }));
          result.candidates.push({ id: candidateId, geometryStatus: 'hypothetical_unrelaxed', composition, phase, structure, inheritedProperties: [], referenceComparison: 'not-performed',
            generation: { method: proposalMethod, runId: request.runId, seed: request.seed, traversalIndex, tupleIndex,
              parent: { ...token, prototypeId: prototype.id, family: prototype.family, compositionId: prototype.composition.id, phaseId: prototype.phase.id, structureId: prototype.structure.id },
              transforms, siteLineage: lineage, canonicalComposition: clone(composition.elements), fingerprint, parentSymmetrySHA256: native.symmetrySHA256 } });
          decision.disposition = 'retained'; decision.candidateId = candidateId; seen.set(fingerprint, candidateId); a.retained++;
        }
      }
      result.decisions.push(decision);
    }
    requireValue(result.accounting.visitedTuples === result.decisions.length && result.accounting.visitedTuples + result.accounting.unvisitedTuples === native.total);
    requireValue(result.decisions.length === result.accounting.retained + result.accounting.unchangedSource + result.accounting.duplicates + result.accounting.compositionLimited + result.accounting.cancelledTuples);
    immutable(result); issuedBatches.set(result, { native, runId: request.runId, seed: request.seed, retained: result.candidates.map(item => ({ fingerprint: item.generation.fingerprint, id: item.id })) });
    return result;
  }
}
