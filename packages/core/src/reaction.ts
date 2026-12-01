import type { Element, Provenance } from '../../contracts/generated/dtos.js';
import { inspectJson, JsonWireError } from '../../contracts/src/json.ts';
import { immutable, type CompositionContracts } from './composition.ts';
import { normalizeNativeSpecies, type NativeSpecies } from './species.ts';
import { CompositionError, invalid, limited, type RationalArithmetic } from './rational.ts';
import { convertQuantity, PropertyError, type Quantity } from './properties.ts';
import { analyzeConservationMatrix, type MatrixAnalysis } from './reaction-matrix.ts';
export interface ReactionContracts extends CompositionContracts { validateProvenance(value: unknown): boolean }
export interface ReactionSupply { readonly conditionRef: string; readonly evidenceRef: string; readonly availability: 'available' | 'unknown' | 'unavailable' }
export type ReactionTerm = { readonly kind: 'material'; readonly species: NativeSpecies; readonly coefficient: string; readonly supply?: ReactionSupply }
  | { readonly kind: 'electron'; readonly speciesId: string; readonly charge: '-1'; readonly coefficient: string; readonly supply: ReactionSupply };
export interface ReactionConditions { readonly id: string; readonly temperature?: { readonly lower: Quantity; readonly upper: Quantity }; readonly pressure?: { readonly lower: Quantity; readonly upper: Quantity }; readonly atmosphere?: string; readonly limitations: readonly string[] }
export interface ReactionEvidence { readonly references: readonly string[]; readonly provenance: Provenance }
export interface ReactionThermodynamics {
  readonly quantityType: 'reaction_energy' | 'formation_energy_difference' | 'enthalpy' | 'gibbs_energy' | 'energy_above_hull' | 'chemical_potential' | 'heuristic_score';
  readonly quantity: Quantity; readonly referenceState: string; readonly methodId: string; readonly methodVersion: string; readonly conditionsRef: string;
  readonly temperatureModel: 'zero_temperature' | 'finite_temperature' | 'not_applicable'; readonly methodKind: 'zero_temperature_dft' | 'thermodynamic_model' | 'experimental' | 'heuristic';
  readonly coverage: { readonly speciesIds: readonly string[]; readonly completeness: 'complete' | 'partial' | 'unknown' }; readonly limitations: readonly string[];
}
/** Native-only record, not a newly activated public SDK contract or evidence of reaction feasibility. */
export interface NativeReaction {
  readonly id: string; readonly basis: string; readonly reactants: readonly ReactionTerm[]; readonly products: readonly ReactionTerm[];
  readonly direction: 'forward' | 'reverse-candidate'; readonly reverseOf?: string; readonly reverseAuthorizationRef?: string;
  readonly reverse: { readonly status: 'not-authorized' } | { readonly status: 'authorized'; readonly authorizationRef: string };
  readonly conditions: ReactionConditions; readonly evidence: ReactionEvidence; readonly phaseSpecificity: 'explicit' | 'unresolved'; readonly thermodynamics?: ReactionThermodynamics;
}
export interface ReactionDiagnostic { readonly code: string; readonly message: string }
export interface ReactionValidation {
  readonly status: 'nominal-exact' | 'not-conserved' | 'indeterminate' | 'invalid' | 'unsupported'; readonly diagnostics: readonly ReactionDiagnostic[]; readonly record?: NativeReaction;
  readonly conservation?: { readonly rows: readonly string[]; readonly residuals: readonly string[]; readonly chargeKnown: boolean; readonly basisExact: boolean };
}
function object(value: unknown, allowed: readonly string[], required: readonly string[] = allowed): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Reaction data object required');
  const data = value as Record<string, unknown>; if (Object.keys(data).some(key => !allowed.includes(key)) || required.some(key => !Object.hasOwn(data, key))) invalid('Unknown or missing reaction field'); return data;
}
function text(value: unknown, max = 256): asserts value is string { if (typeof value !== 'string' || !value.length || value.length > max) invalid('Invalid bounded reaction text'); }
function identifier(value: unknown): asserts value is string { text(value, 160); if (!/^[A-Za-z0-9][A-Za-z0-9_.:@-]*$/.test(value)) invalid('Invalid reaction/species/reference identity'); }
function strings(value: unknown, min = 0, max = 128): asserts value is string[] { if (!Array.isArray(value) || value.length < min || value.length > max) invalid('Invalid reaction reference list'); for (const item of value) text(item, 2048); if (new Set(value).size !== value.length) invalid('Duplicate reaction reference'); }
function unsupported(message: string): never { throw new PropertyError('UNSUPPORTED_CAPABILITY', message); }
function stable(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stable((value as Record<string, unknown>)[key])).join(',') + '}';
  return JSON.stringify(value) as string;
}
function conditions(value: unknown): ReactionConditions {
  const data = object(value, ['id', 'temperature', 'pressure', 'atmosphere', 'limitations'], ['id', 'limitations']); identifier(data.id); strings(data.limitations);
  const result: Record<string, unknown> = { id: data.id, limitations: [...data.limitations] };
  for (const key of ['temperature', 'pressure'] as const) if (data[key] !== undefined) {
    const range = object(data[key], ['lower', 'upper']), target = key === 'temperature' ? 'K' : 'Pa';
    const lower = convertQuantity(range.lower as Quantity, target), upper = convertQuantity(range.upper as Quantity, target);
    if (lower.value > upper.value || lower.value < 0) invalid('Invalid reaction condition interval'); result[key] = { lower, upper };
  }
  if (data.atmosphere !== undefined) { text(data.atmosphere); result.atmosphere = data.atmosphere; }
  return result as unknown as ReactionConditions;
}
function evidence(value: unknown, contracts: ReactionContracts): ReactionEvidence {
  const data = object(value, ['references', 'provenance']); strings(data.references, 1);
  if (!contracts.validateProvenance(data.provenance)) invalid('Reaction provenance schema rejected');
  return { references: [...data.references], provenance: data.provenance as Provenance };
}
const speciesId = (term: ReactionTerm): string => term.kind === 'electron' ? term.speciesId : term.species.speciesId;
function supply(value: unknown, context: ReactionConditions, sources: ReactionEvidence): ReactionSupply {
  const data = object(value, ['conditionRef', 'evidenceRef', 'availability']); identifier(data.conditionRef); text(data.evidenceRef, 2048);
  if (data.conditionRef !== context.id || !sources.references.includes(data.evidenceRef)) invalid('Unresolved reservoir condition/evidence reference');
  if (!['available', 'unknown', 'unavailable'].includes(data.availability as string)) invalid('Invalid reservoir supply availability'); return data as unknown as ReactionSupply;
}
function terms(value: unknown, context: ReactionConditions, sources: ReactionEvidence, contracts: ReactionContracts, arithmetic: RationalArithmetic): ReactionTerm[] {
  if (!Array.isArray(value) || !value.length) invalid('Every reaction side must contain explicit terms');
  if (value.length > 64) limited('Reaction term bound exceeded'); const seen = new Set<string>();
  return value.map(item => {
    if (!item || !['material', 'electron'].includes(item.kind)) unsupported('Unsupported reaction/reservoir species kind');
    const raw = item.kind === 'material' ? object(item, ['kind', 'species', 'coefficient', 'supply'], ['kind', 'species', 'coefficient']) : object(item, ['kind', 'speciesId', 'charge', 'coefficient', 'supply']);
    const coefficient = arithmetic.positiveText(arithmetic.positive(raw.coefficient as string)); let term: ReactionTerm;
    if (raw.kind === 'electron') {
      identifier(raw.speciesId); if (raw.charge !== '-1') invalid('Electron reservoir has explicit charge-1 and no material composition');
      term = { kind: 'electron', speciesId: raw.speciesId, charge: '-1', coefficient, supply: supply(raw.supply, context, sources) };
    } else {
      const species = normalizeNativeSpecies(raw.species, contracts, arithmetic);
      const requiresSupply = species.role === 'reservoir' || species.role === 'gas' || species.state.status === 'known' && species.state.value === 'gas';
      if (requiresSupply && raw.supply === undefined) invalid('Open gas/material reservoir requires explicit supply conditions');
      term = { kind: 'material', species, coefficient, ...(raw.supply === undefined ? {} : { supply: supply(raw.supply, context, sources) }) };
    }
    const key = speciesId(term); if (seen.has(key)) invalid('Duplicate species term on one reaction side'); seen.add(key); return term;
  });
}
function thermo(value: unknown, record: NativeReaction): ReactionThermodynamics {
  const data = object(value, ['quantityType', 'quantity', 'referenceState', 'methodId', 'methodVersion', 'conditionsRef', 'temperatureModel', 'methodKind', 'coverage', 'limitations']);
  if (!['reaction_energy', 'formation_energy_difference', 'enthalpy', 'gibbs_energy', 'energy_above_hull', 'chemical_potential', 'heuristic_score'].includes(data.quantityType as string)) invalid('Unknown thermodynamic quantity type');
  for (const key of ['referenceState', 'methodId', 'methodVersion', 'conditionsRef']) text(data[key]);
  if (data.conditionsRef !== record.conditions.id) invalid('Thermodynamic condition reference mismatch');
  if (!['zero_temperature', 'finite_temperature', 'not_applicable'].includes(data.temperatureModel as string) || !['zero_temperature_dft', 'thermodynamic_model', 'experimental', 'heuristic'].includes(data.methodKind as string)) invalid('Unknown thermodynamic model metadata');
  const inputQuantity = object(data.quantity, ['value', 'unit', 'basis'], ['value', 'unit', 'basis']);
  const quantity = convertQuantity(inputQuantity as unknown as Quantity, inputQuantity.unit as string);
  if (data.quantityType === 'heuristic_score') { if (quantity.unit !== '1') invalid('Heuristic score requires dimensionless unit'); }
  else if (!['J', 'eV', 'J/atom', 'eV/atom'].includes(quantity.unit)) unsupported('Unsupported thermodynamic quantity normalization');
  if (['reaction_energy', 'enthalpy', 'gibbs_energy'].includes(data.quantityType as string) && (!['J', 'eV'].includes(quantity.unit) || quantity.basis !== record.basis)) invalid('Reaction thermodynamics require explicit matching reaction basis; no per-atom/molar inference');
  if (data.temperatureModel === 'finite_temperature' && !record.conditions.temperature) invalid('Finite-temperature annotation requires temperature conditions');
  if (data.methodKind === 'zero_temperature_dft' && data.temperatureModel !== 'zero_temperature') invalid('Zero-temperature DFT cannot be relabeled finite-temperature');
  if (data.quantityType === 'gibbs_energy' && data.temperatureModel !== 'finite_temperature') invalid('Gibbs annotation requires an explicit finite-temperature model');
  const coverage = object(data.coverage, ['speciesIds', 'completeness']); strings(coverage.speciesIds, 1, 64);
  const coveredSpecies = coverage.speciesIds;
  const actual = new Set([...record.reactants, ...record.products].map(speciesId));
  if (coverage.speciesIds.some(id => !actual.has(id)) || !['complete', 'partial', 'unknown'].includes(coverage.completeness as string)) invalid('Invalid thermodynamic source coverage');
  if (coverage.completeness === 'complete' && [...actual].some(id => !coveredSpecies.includes(id))) invalid('Thermodynamic complete coverage omitted species'); strings(data.limitations);
  return { ...data, quantity, coverage } as unknown as ReactionThermodynamics;
}
function normalize(value: unknown, contracts: ReactionContracts, arithmetic: RationalArithmetic): NativeReaction {
  inspectJson(value, { maxBytes: 1_048_576, maxNodes: 50_000, maxDepth: 40, maxArrayLength: 1024 });
  const data = object(value, ['id', 'basis', 'reactants', 'products', 'direction', 'reverseOf', 'reverseAuthorizationRef', 'reverse', 'conditions', 'evidence', 'phaseSpecificity', 'thermodynamics'], ['id', 'basis', 'reactants', 'products', 'direction', 'reverse', 'conditions', 'evidence', 'phaseSpecificity']);
  identifier(data.id); text(data.basis);
  if (data.direction !== 'forward' && data.direction !== 'reverse-candidate') invalid('Explicit reaction direction required');
  if (data.phaseSpecificity !== 'explicit' && data.phaseSpecificity !== 'unresolved') invalid('Explicit phase specificity required');
  const context = conditions(data.conditions), sources = evidence(data.evidence, contracts), reverseData = object(data.reverse, ['status', 'authorizationRef'], ['status']);
  let reverse: NativeReaction['reverse'];
  if (reverseData.status === 'authorized') { text(reverseData.authorizationRef, 2048); if (!sources.references.includes(reverseData.authorizationRef)) invalid('Reverse authorization evidence missing'); reverse = { status: 'authorized', authorizationRef: reverseData.authorizationRef }; }
  else { if (reverseData.status !== 'not-authorized' || reverseData.authorizationRef !== undefined) invalid('Invalid reverse authorization'); reverse = { status: 'not-authorized' }; }
  const reactants = terms(data.reactants, context, sources, contracts, arithmetic), products = terms(data.products, context, sources, contracts, arithmetic);
  if (reactants.length + products.length > 64) limited('Total reaction species bound exceeded');
  const identities = new Map<string, string>();
  for (const term of [...reactants, ...products]) { const identity = stable(term.kind === 'material' ? { kind: term.kind, species: term.species } : { kind: term.kind, charge: term.charge }); const old = identities.get(speciesId(term)); if (old !== undefined && old !== identity) invalid('Conflicting reaction species identity'); identities.set(speciesId(term), identity); }
  if (![...reactants, ...products].some(term => term.kind === 'material')) unsupported('Electron-only reaction model unsupported');
  let lineage: Pick<NativeReaction, 'reverseOf' | 'reverseAuthorizationRef'> = {};
  if (data.direction === 'reverse-candidate') { identifier(data.reverseOf); text(data.reverseAuthorizationRef, 2048); if (!sources.references.includes(data.reverseAuthorizationRef)) invalid('Reverse candidate evidence missing'); lineage = { reverseOf: data.reverseOf, reverseAuthorizationRef: data.reverseAuthorizationRef }; }
  else if (data.reverseOf !== undefined || data.reverseAuthorizationRef !== undefined) invalid('Forward record cannot claim reverse lineage');
  const record: NativeReaction = { id: data.id, basis: data.basis, reactants, products, direction: data.direction, reverse, conditions: context, evidence: sources, phaseSpecificity: data.phaseSpecificity, ...lineage };
  return immutable(JSON.parse(JSON.stringify({ ...record, ...(data.thermodynamics === undefined ? {} : { thermodynamics: thermo(data.thermodynamics, record) }) })) as NativeReaction);
}
function matrix(record: NativeReaction, contracts: ReactionContracts, arithmetic: RationalArithmetic) {
  const all = [...record.reactants, ...record.products], included = new Set<Element>(); let chargeKnown = true, basisExact = true;
  for (const term of all) if (term.kind === 'material') { for (const entry of term.species.composition.elements) included.add(entry.element); chargeKnown &&= term.species.charge.status === 'known'; basisExact &&= term.species.composition.basisStatus === 'exact'; }
  const rows: string[] = contracts.elements.filter(element => included.has(element)); if (chargeKnown) rows.push('charge');
  const values = rows.map(row => all.map((term, i) => {
    let amount: string;
    if (row === 'charge') {
      if (term.kind === 'electron') amount = '-1';
      else if (term.species.charge.status === 'known') amount = term.species.charge.value;
      else invalid('Unknown charge cannot enter an exact conservation matrix');
    } else amount = term.kind === 'electron' ? '0' : term.species.composition.elements.find(entry => entry.element === row)?.amount ?? '0';
    const value = arithmetic.signed(amount); return arithmetic.text(i < record.reactants.length ? arithmetic.sub(arithmetic.signed('0'), value) : value);
  }));
  return { rows, values, all, chargeKnown, basisExact };
}
function failure(error: unknown): ReactionValidation {
  if (!(error instanceof CompositionError || error instanceof JsonWireError || error instanceof PropertyError)) throw error;
  return immutable({ status: error.code === 'RESOURCE_LIMIT' || error.code === 'UNSUPPORTED_CAPABILITY' ? 'unsupported' : 'invalid', diagnostics: [{ code: error.code, message: error.message }] });
}
/** These convenience helpers still require prior validateReaction; reject malformed/empty data rather than produce a vacuous proof. */
function helperRecord(value: unknown): asserts value is NativeReaction {
  inspectJson(value, { maxBytes: 1_048_576, maxNodes: 50_000, maxDepth: 40, maxArrayLength: 1024 });
  const data = object(value, ['id', 'basis', 'reactants', 'products', 'direction', 'reverseOf', 'reverseAuthorizationRef', 'reverse', 'conditions', 'evidence', 'phaseSpecificity', 'thermodynamics'], ['id', 'basis', 'reactants', 'products', 'direction', 'reverse', 'conditions', 'evidence', 'phaseSpecificity']);
  identifier(data.id); text(data.basis);
  if (!['forward', 'reverse-candidate'].includes(data.direction as string)) invalid('Invalid normalized reaction direction');
  let count = 0;
  for (const side of [data.reactants, data.products]) {
    if (!Array.isArray(side) || !side.length) invalid('Normalized reaction sides must be nonempty');
    count += side.length; if (count > 64) limited('Reaction term bound exceeded');
    for (const term of side) {
      if (!term || typeof term !== 'object' || Array.isArray(term)) invalid('Malformed normalized reaction term');
      if (typeof term.coefficient !== 'string' || !/^[1-9][0-9]{0,39}(?:\/[1-9][0-9]{0,39})?$/.test(term.coefficient)) invalid('Invalid normalized reaction coefficient');
      if (term.kind === 'material') {
        const species = object(term.species, ['speciesId', 'composition', 'state', 'charge', 'phaseId', 'role'], ['speciesId', 'composition', 'state', 'charge']); identifier(species.speciesId);
        if (!species.composition || typeof species.composition !== 'object' || !Array.isArray((species.composition as Record<string, unknown>).elements) || !(species.composition as { elements: unknown[] }).elements.length) invalid('Material composition must be nonempty');
      } else if (term.kind === 'electron') { identifier(term.speciesId); if (term.charge !== '-1' || !term.supply || Object.hasOwn(term, 'composition')) invalid('Malformed electron reservoir'); }
      else invalid('Unknown normalized reaction term kind');
      if (term.supply !== undefined) {
        const supplied = object(term.supply, ['conditionRef', 'evidenceRef', 'availability']); identifier(supplied.conditionRef); text(supplied.evidenceRef, 2048);
        if (!['available', 'unknown', 'unavailable'].includes(supplied.availability as string)) invalid('Invalid normalized supply availability');
      }
    }
  }
}
export function validateReaction(value: unknown, contracts: ReactionContracts, arithmetic: RationalArithmetic, original?: NativeReaction): ReactionValidation {
  try {
    const record = normalize(value, contracts, arithmetic);
    if (record.direction === 'reverse-candidate') {
      if (!original) invalid('Reverse candidate requires its explicitly authorized original record');
      const parent = normalize(original, contracts, arithmetic);
      if (parent.direction !== 'forward' || parent.id !== record.reverseOf || parent.reverse.status !== 'authorized' || parent.reverse.authorizationRef !== record.reverseAuthorizationRef) invalid('Reverse candidate requires its explicitly authorized original record');
      const inverse = (side: readonly ReactionTerm[]) => stable([...side].sort((a, b) => speciesId(a).localeCompare(speciesId(b))).map(term => { const { supply: _supply, ...content } = term; return content; }));
      if (inverse(record.reactants) !== inverse(parent.products) || inverse(record.products) !== inverse(parent.reactants) || record.basis !== parent.basis) invalid('Reverse candidate is not the authorized exact inverse');
    }
    const data = matrix(record, contracts, arithmetic), zero = arithmetic.signed('0');
    const residuals = data.values.map(row => { let total = zero; for (let i = 0; i < row.length; i++) total = arithmetic.add(total, arithmetic.mul(arithmetic.signed(row[i]), arithmetic.positive(data.all[i].coefficient))); return arithmetic.text(total); });
    const conserved = residuals.every(value => value === '0');
    return immutable({ status: !conserved ? 'not-conserved' : !data.chargeKnown || !data.basisExact ? 'indeterminate' : 'nominal-exact', record,
      conservation: { rows: data.rows, residuals, chargeKnown: data.chargeKnown, basisExact: data.basisExact },
      diagnostics: !conserved ? [{ code: 'EXACT_RESIDUAL_NONZERO', message: 'Declared reaction is not exactly conserved.' }] : !data.chargeKnown || !data.basisExact ? [{ code: 'NOMINAL_INPUT_UNCERTAIN', message: 'Unknown charge or approximate/unknown composition cannot establish exact conservation.' }] : [] });
  } catch (error) { return failure(error); }
}
export function balanceReaction(value: unknown, contracts: ReactionContracts, arithmetic: RationalArithmetic): { readonly status: 'balanced' | 'ambiguous' | 'sign-incompatible' | 'unsupported' | 'invalid'; readonly diagnostics: readonly ReactionDiagnostic[]; readonly analysis?: MatrixAnalysis; readonly validation?: ReactionValidation; readonly record?: NativeReaction } {
  try {
    const record = normalize(value, contracts, arithmetic); if (record.direction !== 'forward') unsupported('Balance a forward record before constructing an authorized reverse candidate');
    const data = matrix(record, contracts, arithmetic); if (!data.chargeKnown || !data.basisExact) unsupported('Balancing requires explicit known charge and exact declared composition');
    const analysis = analyzeConservationMatrix(data.values, arithmetic);
    if (analysis.status !== 'unique-positive-ray') return immutable({ status: analysis.status === 'only-zero' ? 'sign-incompatible' : analysis.status, diagnostics: [{ code: analysis.status === 'ambiguous' ? 'AMBIGUOUS_NULLSPACE' : 'NO_STRICTLY_POSITIVE_SOLUTION', message: 'No unique strictly positive requested-side solution was selected.' }], analysis });
    const coefficients = analysis.coefficients!;
    if (record.thermodynamics && data.all.some((term, i) => term.coefficient !== coefficients[i])) unsupported('Balancing changes the equation normalization; thermodynamic annotation requires explicit rebasing');
    const candidate: NativeReaction = { ...record, reactants: record.reactants.map((term, i) => ({ ...term, coefficient: coefficients[i] })), products: record.products.map((term, i) => ({ ...term, coefficient: coefficients[i + record.reactants.length] })) };
    const validation = validateReaction(candidate, contracts, arithmetic); if (validation.status !== 'nominal-exact') invalid('Normalized balancing result failed independent exact reaction verification');
    return immutable({ status: 'balanced', diagnostics: [], analysis, validation, record: validation.record });
  } catch (error) { const rejected = failure(error); return { status: rejected.status === 'unsupported' ? 'unsupported' : 'invalid', diagnostics: rejected.diagnostics }; }
}
export function canonicalReactionKey(record: NativeReaction, arithmetic: RationalArithmetic): string {
  helperRecord(record);
  const terms = [...record.reactants].sort((a, b) => speciesId(a).localeCompare(speciesId(b))), anchor = arithmetic.positive(terms[0].coefficient);
  const side = (values: readonly ReactionTerm[]) => values.map(term => ({ ...term, coefficient: arithmetic.positiveText(arithmetic.div(arithmetic.positive(term.coefficient), anchor)) })).sort((a, b) => speciesId(a).localeCompare(speciesId(b)));
  const { id: _id, ...content } = record; return stable({ ...content, reactants: side(record.reactants), products: side(record.products),
    ...(record.thermodynamics ? { thermodynamicEquationScale: arithmetic.text(anchor) } : {}) });
}
/** Presence/supply check only, never an executable-chemistry or amount/feasibility claim. ALL reactants are checked together. */
export function checkRequiredReactants(record: NativeReaction, availableSpeciesIds: readonly string[]) {
  helperRecord(record);
  inspectJson(availableSpeciesIds); if (!Array.isArray(availableSpeciesIds) || availableSpeciesIds.length > 1024) invalid('Invalid supplied species list'); for (const id of availableSpeciesIds) identifier(id);
  const missing = record.reactants.map(speciesId).filter(id => !availableSpeciesIds.includes(id));
  const unresolvedSupply = record.reactants.filter(term => term.supply && term.supply.availability !== 'available').map(term => ({ speciesId: speciesId(term), availability: term.supply!.availability }));
  return immutable({ allRequiredPresent: missing.length === 0 && unresolvedSupply.length === 0, missingSpeciesIds: missing, unresolvedSupply, scope: 'identity presence and declared supply only; amounts/conditions/feasibility not inferred' });
}
export function reverseReaction(forward: NativeReaction, context: { id: string; authorizationRef: string; conditions: ReactionConditions; evidence: ReactionEvidence; supplies?: Readonly<Record<string, ReactionSupply>>; thermodynamics?: ReactionThermodynamics }, contracts: ReactionContracts, arithmetic: RationalArithmetic): ReactionValidation {
  try {
    inspectJson(context, { maxBytes: 1_048_576, maxNodes: 50_000, maxDepth: 40, maxArrayLength: 1024 });
    object(context, ['id', 'authorizationRef', 'conditions', 'evidence', 'supplies', 'thermodynamics'], ['id', 'authorizationRef', 'conditions', 'evidence']);
    const original = validateReaction(forward, contracts, arithmetic); if (original.status !== 'nominal-exact' || !original.record) invalid('Forward reaction must be exactly validated before reversal');
    const base = original.record;
    if (base.reverse.status !== 'authorized' || base.reverse.authorizationRef !== context.authorizationRef) invalid('Reaction data does not explicitly authorize this reverse candidate');
    const rebind = (term: ReactionTerm): ReactionTerm => {
      if (!term.supply) return term; const next = context.supplies?.[speciesId(term)]; if (!next) invalid('Reverse reservoir requires newly explicit supply binding'); return { ...term, supply: next };
    };
    const candidate: NativeReaction = { id: context.id, basis: base.basis, reactants: base.products.map(rebind), products: base.reactants.map(rebind), direction: 'reverse-candidate', reverseOf: base.id, reverseAuthorizationRef: context.authorizationRef,
      reverse: { status: 'not-authorized' }, conditions: context.conditions, evidence: context.evidence, phaseSpecificity: base.phaseSpecificity, ...(context.thermodynamics ? { thermodynamics: context.thermodynamics } : {}) };
    return validateReaction(candidate, contracts, arithmetic, base);
  } catch (error) { return failure(error); }
}
