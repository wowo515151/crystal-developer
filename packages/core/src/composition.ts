import type { Composition, Element } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';
import { invalid, type RationalArithmetic } from './rational.ts';
export interface CompositionContracts { validateComposition(value: unknown): boolean; elements: readonly Element[] }
export function immutable<T>(value: T): T { if (value && typeof value === 'object') { for (const item of Object.values(value)) immutable(item); Object.freeze(value); } return value; }
/** Formula label is deliberately not parsed: explicit rational amounts and basis are authoritative. */
export function normalizeComposition(value: unknown, contracts: CompositionContracts, arithmetic: RationalArithmetic): Composition {
  inspectJson(value, { maxBytes: 262_144, maxNodes: 10_000, maxDepth: 32 });
  if (!contracts.validateComposition(value)) invalid('Composition schema rejected');
  const composition = value as Composition, seen = new Set<string>(), order = new Map(contracts.elements.map((element, index) => [element, index]));
  const elements = composition.elements.map(entry => {
    if (!order.has(entry.element) || seen.has(entry.element)) invalid('Unknown or duplicate explicit composition element');
    seen.add(entry.element); return { element: entry.element, amount: arithmetic.positiveText(arithmetic.positive(entry.amount)) };
  }).sort((left, right) => order.get(left.element)! - order.get(right.element)!);
  if (!elements.length) invalid('Composition requires at least one explicit element');
  const result: Composition = { ...JSON.parse(JSON.stringify(composition)) as Composition, elements: [elements[0], ...elements.slice(1)] };
  if (!contracts.validateComposition(result)) invalid('Normalized composition schema rejected');
  return immutable(result);
}
