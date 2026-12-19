                                        
                                                                  
                                                   
export class CompositionError extends Error {
           code                                        ;
  constructor(code                          , message        ) { super(message); this.code = code; this.name = 'CompositionError'; }
}
export function invalid(message        )        { throw new CompositionError('VALIDATION_FAILED', message); }
export function limited(message        )        { throw new CompositionError('RESOURCE_LIMIT', message); }
const positivePattern = /^[1-9][0-9]{0,39}(?:\/[1-9][0-9]{0,39})?$/;
const signedPattern = /^(?:0|-?[1-9][0-9]{0,39}(?:\/[1-9][0-9]{0,39})?)$/;
                                                              
function reduceRatio(n        , d        )              {
  if (!d) invalid('Division by exact zero');
  if (d < 0n) { n = -n; d = -d; }
  let a = n < 0n ? -n : n, b = d;
  while (b) { const remainder = a % b; a = b; b = remainder; }
  return { n: n / a, d: d / a };
}
/** Exact public Fraction.js API, injected so hosts establish execution policy before importing the dependency.
 * Reference verified: https://github.com/rawify/Fraction.js#readme (string input and toFraction; no Number approximation).
 */
export class RationalArithmetic {
  #Fraction                      ; #values = new WeakMap                  (); #nativeValues = new WeakMap                     (); #operations = 0; #maxOperations        ;
  constructor(FractionType                      , options                             = {}) {
    this.#Fraction = FractionType; this.#maxOperations = options.maxOperations ?? 100_000;
    if (!Number.isSafeInteger(this.#maxOperations) || this.#maxOperations < 1 || this.#maxOperations > 100_000) invalid('Invalid arithmetic operation budget');
  }
  get maxOperations()         { return this.#maxOperations; }
  get operations()         { return this.#operations; }
  #charge()       { if (this.#operations >= this.#maxOperations) limited('Arithmetic operation budget exceeded'); this.#operations++; }
  #keep(value          )           {
    const text = value.toFraction();
    if (text.length > 82) limited('Canonical rational digit bound exceeded');
    if (!signedPattern.test(text)) limited('Canonical rational must fit40-digit numerator/denominator bounds');
    const token = Object.freeze({ text }); this.#values.set(token, value); return token;
  }
  #get(value          )           { const fraction = value && this.#values.get(value); if (!fraction) invalid('Rational belongs to a different arithmetic request'); return fraction; }
  #keepNative(n        , d        )           {
    const ratio = reduceRatio(n, d);
    const text = ratio.d === 1n ? ratio.n.toString() : ratio.n.toString() + '/' + ratio.d.toString();
    if (!signedPattern.test(text)) limited('Canonical rational digit bound exceeded');
    const token = Object.freeze({ text }); this.#nativeValues.set(token, ratio); return token;
  }
  #getNative(value          )              {
    const ratio = value && this.#nativeValues.get(value);
    if (!ratio) invalid('Rational belongs to a different arithmetic request');
    return ratio;
  }
  signed(text        )           {
    if (typeof text !== 'string') invalid('Rational input must be a string');
    if (text.length > 82) limited('Rational input digit bound exceeded');
    if (/^-?[0-9]+(?:\/[0-9]+)?$/.test(text) && text.replace(/^-/, '').split('/').some(part => part.length > 40)) limited('Rational component digit bound exceeded');
    if (!signedPattern.test(text)) invalid('Invalid signed rational lexeme');
    this.#charge();
    if (!this.#Fraction) { const [n, d = '1'] = text.split('/'); return this.#keepNative(BigInt(n), BigInt(d)); }
    return this.#keep(new this.#Fraction(text));
  }
  positive(text        )           {
    if (typeof text !== 'string') invalid('Positive rational input must be a string');
    if (text.length > 81) limited('Positive rational input digit bound exceeded');
    if (/^[0-9]+(?:\/[0-9]+)?$/.test(text) && text.split('/').some(part => part.length > 40)) limited('Positive rational component digit bound exceeded');
    if (!positivePattern.test(text)) invalid('Invalid positive rational lexeme');
    return this.signed(text);
  }
  decimal(text        )           {
    if (typeof text !== 'string') invalid('Decimal input must be a string');
    if (text.length > 41) limited('Decimal input digit bound exceeded');
    if (!/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(text)) invalid('Invalid exact decimal lexeme');
    const [whole, fractional = ''] = text.split('.');
    if (whole.length + fractional.length > 40 || fractional.length > 39) limited('Decimal input precision bound exceeded');
    const numerator = (whole + fractional).replace(/^0+/, '') || '0';
    return this.signed(numerator === '0' ? '0' : fractional.length ? numerator + '/' + '1' + '0'.repeat(fractional.length) : numerator);
  }
  text(value          )         { if (this.#Fraction) this.#get(value); else this.#getNative(value); return value.text; }
  positiveText(value          )         { const text = this.text(value); if (!positivePattern.test(text)) invalid('Coefficient/count must be strictly positive'); return text; }
  isZero(value          )          { return this.text(value) === '0'; }
  #binary(left          , right          , operation                               )           {
    if (!this.#Fraction) {
      const a = this.#getNative(left), b = this.#getNative(right);
      if (operation === 'div' && !b.n) invalid('Division by exact zero');
      this.#charge();
      if (operation === 'add') return this.#keepNative(a.n*b.d + b.n*a.d, a.d*b.d);
      if (operation === 'sub') return this.#keepNative(a.n*b.d - b.n*a.d, a.d*b.d);
      if (operation === 'mul') return this.#keepNative(a.n*b.n, a.d*b.d);
      return this.#keepNative(a.n*b.d, a.d*b.n);
    }
    const a = this.#get(left), b = this.#get(right);
    if (operation === 'div' && this.isZero(right)) invalid('Division by exact zero');
    // Each operand has at most40 digits per component, bounding unreduced add/sub to81 and mul/div to80 digits.
    this.#charge(); return this.#keep(a[operation](b));
  }
  add(left          , right          )           { return this.#binary(left, right, 'add'); }
  sub(left          , right          )           { return this.#binary(left, right, 'sub'); }
  mul(left          , right          )           { return this.#binary(left, right, 'mul'); }
  div(left          , right          )           { return this.#binary(left, right, 'div'); }
}
