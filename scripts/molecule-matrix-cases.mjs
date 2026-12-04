export const MOLECULE_CASES = Object.freeze([
  { query: 'methane', cid: '297', formula: 'CH4', group: 'simple-hydrocarbon', representation: '3d-or-labeled-2d' },
  { query: 'ammonia', cid: '222', formula: 'H3N', group: 'simple-inorganic', representation: '3d-or-labeled-2d' },
  { query: 'carbon dioxide', cid: '280', formula: 'CO2', group: 'simple-inorganic', representation: '3d-or-labeled-2d' },
  { query: 'ethanol', cid: '702', formula: 'C2H6O', group: 'organic-open-chain', representation: '3d-or-labeled-2d' },
  { query: 'acetone', cid: '180', formula: 'C3H6O', group: 'organic-carbonyl', representation: '3d-or-labeled-2d' },
  { query: 'benzene', cid: '241', formula: 'C6H6', group: 'aromatic', representation: '3d-or-labeled-2d', image: 'molecule-benzene.png', interactions: true, export: true },
  { query: 'caffeine', cid: '2519', formula: 'C8H10N4O2', group: 'aromatic-complex', representation: '3d-or-labeled-2d', image: 'molecule-caffeine.png' },
  { query: 'aspirin', cid: '2244', formula: 'C9H8O4', group: 'aromatic-complex', representation: '3d-or-labeled-2d', image: 'molecule-aspirin.png' },
  { query: 'D-glucose', cid: '5793', formula: 'C6H12O6', group: 'stereochemical-cyclic', representation: '3d-or-labeled-2d', image: 'molecule-d-glucose.png', stereochemistryNote: 'Source-labelled D-glucose; no independent stereochemical validation.' },
  { query: 'sulfur hexafluoride', cid: '17358', formula: 'F6S', group: 'simple-inorganic', representation: '3d-or-labeled-2d' },
]);

export const CRYSTAL_CASES = Object.freeze([
  { query: 'NaCl', formula: 'NaCl', description: 'sodium chloride', representation: 'periodic-cell-required' },
  { query: 'Si', formula: 'Si', description: 'silicon', knownRecordId: 'e0680921-2121-47f5-b5e3-c536835594d8', representation: 'periodic-cell-required', image: 'crystal-silicon.png', interactions: true, export: true },
  { query: 'TiO2', formula: 'TiO2', description: 'titanium dioxide', representation: 'periodic-cell-required' },
  { query: 'C', formula: 'C', description: 'elemental carbon crystal; allotrope not asserted', representation: 'periodic-cell-required' },
]);

export function formulaCounts(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.replace(/[₀₁₂₃₄₅₆₇₈₉]/gu, digit => String('₀₁₂₃₄₅₆₇₈₉'.indexOf(digit))).replace(/\s+/gu, '');
  const token = /([A-Z][a-z]?)(\d*)/gu;
  const counts = new Map(); let offset = 0;
  for (const match of normalized.matchAll(token)) {
    if (match.index !== offset) return null;
    const count = match[2] ? Number(match[2]) : 1;
    if (!Number.isSafeInteger(count) || count < 1) return null;
    counts.set(match[1], (counts.get(match[1]) || 0) + count);
    offset += match[0].length;
  }
  return offset === normalized.length && counts.size ? counts : null;
}

export function sameFormula(left, right) {
  const a = formulaCounts(left), b = formulaCounts(right);
  if (!a || !b || a.size !== b.size) return false;
  return [...a].every(([element, count]) => b.get(element) === count);
}

export function sameMolecularFrameComposition(elements, formula, { allowImplicitHydrogens = false } = {}) {
  const expected = formulaCounts(formula);
  if (!expected || !elements || typeof elements !== 'object') return false;
  const actual = new Map();
  for (const [element, count] of Object.entries(elements)) {
    if (!/^[A-Z][a-z]?$/u.test(element) || !Number.isSafeInteger(count) || count < 1) return false;
    actual.set(element, count);
  }
  for (const element of new Set([...expected.keys(), ...actual.keys()])) {
    if (element === 'H' && allowImplicitHydrogens && !actual.has('H')) continue;
    if (expected.get(element) !== actual.get(element)) return false;
  }
  return true;
}

function gcd(left, right) {
  let a = left, b = right;
  while (b) [a, b] = [b, a % b];
  return a;
}

export function sameReducedComposition(left, right) {
  const a = formulaCounts(left), b = formulaCounts(right);
  if (!a || !b || a.size !== b.size) return false;
  const reduce = counts => {
    const divisor = [...counts.values()].reduce((current, value) => gcd(current, value));
    return [...counts].map(([element, count]) => [element, count / divisor]).sort(([leftElement], [rightElement]) => leftElement.localeCompare(rightElement));
  };
  return JSON.stringify(reduce(a)) === JSON.stringify(reduce(b));
}
