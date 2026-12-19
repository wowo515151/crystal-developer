                                                                              
import { immutable } from './composition.js';
import { invalid, limited,                                        } from './rational.js';
                                                                                                                                                                                                   
/** Deliberately bounded grammar, not a chemical identifier or state/charge inference engine. */
export function parseFormula(text        , elements                    , arithmetic                    )                {
  if (typeof text !== 'string') invalid('Formula must be a string');
  if (text.length > 256 || new TextEncoder().encode(text).length > 512) limited('Formula text budget exceeded');
  if (!text || /\s/.test(text)) invalid('Formula must be nonempty with no whitespace');
  if (/[+\-^δΔ]/.test(text) || /\((?:s|l|g|aq)\)$/.test(text)) invalid('Variables, state and charge notation require separate metadata');
  const allowed = new Set        (elements), order = new Map(elements.map((element, index) => [element, index]));
  let offset = 0, tokens = 0, segments = 0, sawDecimal = false;
  const token = () => { if (++tokens > 256) limited('Formula token budget exceeded'); };
  const count = ()           => {
    if (!/[0-9]/.test(text[offset] ?? '')) return arithmetic.positive('1');
    token(); const start = offset; while (/[0-9]/.test(text[offset] ?? '')) offset++;
    if (text[offset] === '.') { sawDecimal = true; offset++; const afterDot = offset; while (/[0-9]/.test(text[offset] ?? '')) offset++; if (afterDot === offset) invalid('Decimal count needs digits after period at' + offset); }
    const result = arithmetic.decimal(text.slice(start, offset)); arithmetic.positiveText(result); return result;
  };
  const merge = (target                        , source                        , multiplier          ) => {
    for (const [element, amount] of source) { const scaled = arithmetic.mul(amount, multiplier), prior = target.get(element); target.set(element, prior ? arithmetic.add(prior, scaled) : scaled); }
    if (target.size > 118) limited('Distinct element budget exceeded');
  };
  const sequence = (depth        , closing         )                         => {
    if (depth > 16) limited('Formula group depth exceeded');
    const result = new Map                   (); let terms = 0;
    while (offset < text.length && text[offset] !== closing && text[offset] !== '·') {
      token(); terms++; const character = text[offset];
      let term                        ;
      if (character === '(' || character === '[') {
        offset++; const end = character === '(' ? ')' : ']'; term = sequence(depth + 1, end);
        if (text[offset] !== end) invalid('Unmatched formula group at' + offset); offset++;
      } else if (/[A-Z]/.test(character)) {
        const start = offset++; if (/[a-z]/.test(text[offset] ?? '')) offset++;
        const element = text.slice(start, offset); if (!allowed.has(element)) invalid('Unknown element symbol at' + start);
        term = new Map([[element           , arithmetic.positive('1')]]);
      } else invalid('Unsupported formula token at' + offset);
      merge(result, term, count());
    }
    if (!terms) invalid('Empty formula segment/group at' + offset);
    if (closing && text[offset] === '·') invalid('Hydrate separator only supported at top level');
    return result;
  };
  const result = sequence(0);
  while (text[offset] === '·') {
    if (++segments > 15) limited('Hydrate segment budget exceeded'); offset++;
    const multiplier = count(), next = sequence(0); merge(result, next, multiplier);
  }
  if (offset !== text.length) invalid('Trailing formula token at' + offset);
  const amounts = [...result].sort(([left], [right]) => order.get(left)  - order.get(right) ).map(([element, amount]) => ({ element, amount: arithmetic.positiveText(amount) }));
  if (!amounts.length) invalid('Formula requires at least one element');
  const parsed                = { formulaLabel: text, basis: 'as-entered formula unit', elements: [amounts[0], ...amounts.slice(1)],
    interpretation: sawDecimal ? ['ASCII period is a decimal point, never a hydrate separator; use U+00B7 middle dot for hydrates.'] : [] };
  return immutable(parsed);
}
