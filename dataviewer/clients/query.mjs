// Search intent resolution shared by browser database clients.
const ELEMENTS = new Set(('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og').split(' '));

// A small, explicit phase vocabulary. Criteria are database properties, not names
// synthesized from a query. Other carbon allotropes remain ordinary carbon searches.
export const phaseAliases = Object.freeze({
  diamond: Object.freeze({ formula: 'C', spaceGroupITNumber: 227, phase: 'diamond' }),
  graphite: Object.freeze({ formula: 'C', spaceGroupITNumber: 194, phase: 'graphite' }),
});

export function parseFormula(input) {
  if (typeof input !== 'string') return null;
  const value = input.trim();
  if (!value || value.length > 64) return null;
  const counts = new Map();
  let offset = 0;
  const token = /([A-Z][a-z]?)([0-9]*)/uy;
  while (offset < value.length) {
    token.lastIndex = offset;
    const match = token.exec(value);
    if (!match || !ELEMENTS.has(match[1])) return null;
    const amount = match[2] ? Number(match[2]) : 1;
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1_000_000) return null;
    counts.set(match[1], (counts.get(match[1]) || 0) + amount);
    offset = token.lastIndex;
  }
  if (!counts.size) return null;
  let divisor = 0;
  for (const count of counts.values()) divisor = gcd(divisor, count);
  const hill = counts.has('C') ? (element) => element === 'C' ? 0 : element === 'H' ? 1 : 2 : () => 0;
  const reduced = [...counts].map(([element, count]) => [element, count / divisor]).sort(([a], [b]) => hill(a) - hill(b) || a.localeCompare(b));
  const exact = [...counts].sort(([a], [b]) => hill(a) - hill(b) || a.localeCompare(b));
  return Object.freeze({ counts, reduced, canonical: reduced.map(([element, count]) => `${element}${count === 1 ? '' : count}`).join(''), molecularFormula: exact.map(([element, count]) => `${element}${count === 1 ? '' : count}`).join('') });
}

function gcd(a, b) { while (b) [a, b] = [b, a % b]; return a; }

export function sameFormula(left, right) {
  const a = typeof left === 'string' ? parseFormula(left) : left;
  const b = typeof right === 'string' ? parseFormula(right) : right;
  return Boolean(a && b && a.canonical === b.canonical);
}

export function sameMolecularFormula(left, right) {
  const a = typeof left === 'string' ? parseFormula(left) : left;
  const b = typeof right === 'string' ? parseFormula(right) : right;
  return Boolean(a && b && a.molecularFormula === b.molecularFormula);
}

export function resolveQuery(value, { broadText = false } = {}) {
  const text = String(value ?? '').trim();
  if (!text || text.length > 120 || /[\u0000-\u001f\u007f]/u.test(text)) throw new TypeError('query must contain 1–120 printable characters');
  const alias = phaseAliases[text.toLocaleLowerCase('en-US')];
  if (alias) return Object.freeze({ text, normalized: text.toLocaleLowerCase('en-US'), intent: 'phase', exact: true, related: false, phase: alias });
  const explicitId = /^id:([A-Za-z0-9_-][A-Za-z0-9._-]{0,115})$/iu.exec(text);
  if (explicitId) return Object.freeze({ text, normalized: explicitId[1].toLocaleUpperCase('en-US'), intent: 'identifier', exact: true, related: false, recordId: explicitId[1] });
  const formula = parseFormula(text);
  if (formula) return Object.freeze({ text, normalized: formula.canonical, intent: 'formula', exact: true, related: false, formula });
  if (/^\d{1,10}$/u.test(text)) return Object.freeze({ text, normalized: text, intent: 'identifier', exact: true, related: false, numericId: text });
  if (/^[A-Z][A-Za-z0-9]*\d[A-Za-z0-9]*$/u.test(text)) throw new TypeError('invalid chemical formula: use valid element symbols and positive integer stoichiometry');
  // Require at least one digit so words such as iron, gold, and water cannot
  // accidentally be treated as PDB accessions.
  if (/^(?=.*\d)[A-Za-z0-9]{4}$/u.test(text)) return Object.freeze({ text, normalized: text.toUpperCase(), intent: 'identifier', exact: true, related: false, recordId: text.toUpperCase() });
  return Object.freeze({ text, normalized: text.toLocaleLowerCase('en-US'), intent: broadText ? 'broad-text' : 'name', exact: !broadText, related: Boolean(broadText), broadText: Boolean(broadText) });
}

export function resultScore(result, query) {
  const q = query.normalized.toLocaleLowerCase('en-US');
  const meta = result?.metadata ?? {};
  if (result?.source === 'iochem-bd-molecular-electronics') {
    if (query.intent === 'formula' && meta.matchedBy === 'ioChem-BD indexed exact formula field'
      && sameMolecularFormula(meta.searchedFormula, query.formula)) return 1000;
    if (query.intent === 'identifier' && meta.matchedBy === 'ioChem-BD item title field'
      && String(meta.searchedIdentifier || '') === String(query.recordId || query.numericId || '')) return 1000;
    if (query.intent === 'identifier' && meta.matchedBy === 'ioChem-BD exact item UUID'
      && String(result.id).toLowerCase() === String(query.recordId).toLowerCase()) return 1000;
    if (query.broadText && ['name', 'broad-text'].includes(query.intent) && meta.matchedBy === 'ioChem-BD collection full-text search') return 100;
  }
  const names = [result?.title, meta.title, meta.iupacName, meta.commonName, meta.name, meta.formula, meta.chemicalFormula, meta.reducedFormula].filter((item) => typeof item === 'string').map((item) => item.trim().toLocaleLowerCase('en-US'));
  if (query.intent === 'identifier') return String(result?.id).toUpperCase() === query.normalized ? 1000 : 0;
  if (query.intent === 'formula') {
    const formulaValues = [meta.chemicalFormula, meta.reducedFormula, meta.formula].filter((item) => typeof item === 'string');
    const matches = result?.source === 'pubchem'
      ? sameMolecularFormula(meta.formula, query.formula)
      : formulaValues.some((value) => sameFormula(value, query.formula));
    return matches ? 1000 : 0;
  }
  if (query.intent === 'phase') return meta.phaseIdentity === query.phase.phase && meta.spaceGroupITNumber === query.phase.spaceGroupITNumber ? 1000 : 0;
  if (query.intent === 'name' && meta.matchedBy === 'PubChem name lookup') return 1000;
  if (names.some((name) => name === q)) return 1000;
  if (names.some((name) => name.startsWith(`${q} `) || name.startsWith(`${q},`))) return 700;
  return query.broadText ? 100 : 0;
}
