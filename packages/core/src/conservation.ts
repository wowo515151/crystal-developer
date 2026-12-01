import type { Element } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';
import { immutable, type CompositionContracts } from './composition.ts';
import { normalizeNativeSpecies, type NativeSpecies } from './species.ts';
import { invalid, limited, type Rational, type RationalArithmetic } from './rational.ts';
export interface NativeReactionTerm { readonly species: NativeSpecies; readonly coefficient: string }
export interface ConservationResult {
  readonly status: 'nominal_exact' | 'nominal_not_conserved' | 'indeterminate'; readonly nominalElementsConserved: boolean; readonly chargeConserved: boolean | null;
  readonly elementResiduals: readonly { element: Element; residual: string }[]; readonly chargeResidual: string | null;
  readonly uncertainty: readonly { speciesId: string; basisStatus: string; chargeStatus: string }[];
  readonly scope: 'declared nominal composition and explicit species charge only; no physical reaction feasibility';
}
/** Exact conservation residual, NOT a reaction solver.
 * Verified reference: IUPAC Gold Book S06025 and Green Book2nd ed conservation matrix discussion:
 * products have positive stoichiometric numbers; reactants negative; element-count matrix times this vector is zero for conservation.
 * https://goldbook.iupac.org/terms/view/S06025
 * https://publications.iupac.org/books/gbook/green_book_2ed.pdf
 */
export function verifyConservation(reactants: readonly NativeReactionTerm[], products: readonly NativeReactionTerm[], contracts: CompositionContracts, arithmetic: RationalArithmetic): ConservationResult {
  inspectJson({ reactants, products }, { maxBytes: 1_048_576, maxNodes: 50_000, maxDepth: 32, maxArrayLength: 1024 });
  if (!Array.isArray(reactants) || !Array.isArray(products) || !reactants.length || !products.length) invalid('Both explicit reaction sides must be nonempty');
  if (reactants.length + products.length > 64) limited('Reaction species budget exceeded');
  const sums = new Map<Element, Rational>(), identities = new Map<string, string>(), uncertainty: { speciesId: string; basisStatus: string; chargeStatus: string }[] = [];
  const zero = arithmetic.signed('0'); let chargeSum = zero, chargeKnown = true;
  for (const [side, terms] of [['reactants', reactants], ['products', products]] as const) for (const term of terms) {
    if (!term || typeof term !== 'object' || Array.isArray(term)) invalid('Reaction term must be an object');
    if (Object.keys(term).some(key => !['species', 'coefficient'].includes(key))) invalid('Unexpected reaction term');
    const species = normalizeNativeSpecies(term.species, contracts, arithmetic), coefficient = arithmetic.positive(term.coefficient);
    const identity = JSON.stringify({ compositionId: species.composition.id, basis: species.composition.basis, basisStatus: species.composition.basisStatus,
      elements: species.composition.elements, charge: species.charge.status === 'known' ? ['known', species.charge.value] : ['unknown', species.charge.reason],
      state: species.state.status === 'known' ? ['known', species.state.value] : ['unknown', species.state.reason], phaseId: species.phaseId ?? null, role: species.role ?? null });
    const priorIdentity = identities.get(species.speciesId);
    if (priorIdentity !== undefined && priorIdentity !== identity) invalid('Conflicting native species identity'); identities.set(species.speciesId, identity);
    const sign = side === 'products' ? coefficient : arithmetic.sub(zero, coefficient);
    for (const entry of species.composition.elements) {
      const amount = arithmetic.positive(entry.amount), scaled = arithmetic.mul(sign, amount); sums.set(entry.element, arithmetic.add(sums.get(entry.element) ?? zero, scaled));
    }
    if (species.charge.status === 'known') chargeSum = arithmetic.add(chargeSum, arithmetic.mul(sign, arithmetic.signed(species.charge.value)));
    else chargeKnown = false;
    if (species.composition.basisStatus !== 'exact' || species.charge.status !== 'known') uncertainty.push({ speciesId: species.speciesId, basisStatus: species.composition.basisStatus, chargeStatus: species.charge.status });
  }
  const order = new Map(contracts.elements.map((element, index) => [element, index]));
  const elementResiduals = [...sums].sort(([a], [b]) => order.get(a)! - order.get(b)!).map(([element, amount]) => ({ element, residual: arithmetic.text(amount) }));
  const nominalElementsConserved = elementResiduals.every(entry => entry.residual === '0'), chargeResidual = chargeKnown ? arithmetic.text(chargeSum) : null, chargeConserved = chargeKnown ? chargeResidual === '0' : null;
  const status = !nominalElementsConserved || chargeConserved === false ? 'nominal_not_conserved' : uncertainty.length ? 'indeterminate' : 'nominal_exact';
  return immutable({ status, nominalElementsConserved, chargeConserved, elementResiduals, chargeResidual, uncertainty,
    scope: 'declared nominal composition and explicit species charge only; no physical reaction feasibility' });
}
