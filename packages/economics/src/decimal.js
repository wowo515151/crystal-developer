                                      
                                                
export class EconomicsError extends Error {
           code                                                                   ;
  constructor(code                        , message        ) { super(message); this.name = 'EconomicsError'; this.code = code; }
}
export function invalid(message        )        { throw new EconomicsError('VALIDATION_FAILED', message); }
export function limited(message        )        { throw new EconomicsError('RESOURCE_LIMIT', message); }
export function unsupported(message        )        { throw new EconomicsError('UNSUPPORTED_CAPABILITY', message); }
export const financialPolicy = Object.freeze({ precision: 80, rounding: 'ROUND_HALF_EVEN', roundingCode: 6,
  minExponent: -100, maxExponent: 100, maxOperations: 100000, maxInputDigits: 80,
  display: { CAD: 2, USD: 2, EUR: 2, GBP: 2, JPY: 0, AUD: 2, CNY: 2, CHF: 2 } });
export function decimalLexeme(value         , signed = false)                          {
  if (typeof value !== 'string' || !new RegExp('^' + (signed ? '-?' : '') + '(?:0|[1-9][0-9]*)(?:[.][0-9]+)?$').test(value)) invalid('Money and economic coefficients require ordinary decimal strings');
  if (value.replace(/[-.]/g, '').length > financialPolicy.maxInputDigits || value.length > 83) limited('Economic decimal input digit bound');
}
                                      
const magnitude = (n        ) => n < 0n ? -n : n;
function power10(n        )         {
  if (!Number.isSafeInteger(n) || n < 0 || n > 1000) limited('Economic scale bound');
  return 10n ** BigInt(n);
}
function exponent({ n, d }       )         {
  const a = magnitude(n);
  if (!a) return 0;
  let e = a.toString().length - d.toString().length;
  if (e >= 0 ? a < d * power10(e) : a * power10(-e) < d) e--;
  return e;
}
function bounded(value       )        {
  if (value.n && exponent(value) < financialPolicy.minExponent) limited('Economic underflow');
  if (value.n && exponent(value) > financialPolicy.maxExponent) limited('Economic arithmetic overflow');
  return value;
}
function roundScaled(value       , scale        )         {
  let a = magnitude(value.n), b = value.d;
  if (scale >= 0) a *= power10(scale); else b *= power10(-scale);
  let q = a / b;
  const twice = 2n * (a % b);
  if (twice > b || twice === b && q % 2n !== 0n) q++;
  return value.n < 0n ? -q : q;
}
function formatScaled(n        , scale        , fixed = false, negativeZero = false)         {
  const sign = n < 0n || n === 0n && negativeZero ? '-' : '';
  const digits = magnitude(n).toString();
  if (scale <= 0) return sign + (n === 0n ? '0' : digits + '0'.repeat(-scale));
  const padded = digits.padStart(scale + 1, '0');
  const whole = padded.slice(0, -scale), fraction = fixed ? padded.slice(-scale) : padded.slice(-scale).replace(/0+$/, '');
  return sign + whole + (fraction ? '.' + fraction : '');
}
function parseOrdinary(value        )        {
  const negative = value.startsWith('-'), [whole, fraction = ''] = (negative ? value.slice(1) : value).split('.');
  return { n: BigInt((negative ? '-' : '') + whole + fraction), d: power10(fraction.length) };
}
/** Native financial decimal arithmetic. Exact integer ratios are rounded once per
 * operation to the declared significant precision, with half-even ties. */
class NativeFinancialArithmetic {
  #operations = 0;
  get operations()         { return this.#operations; }
  #read(value        )        {
    if (typeof value !== 'string' || value.length > 240 || !/^-?(?:0|[1-9][0-9]*)(?:[.][0-9]+)?$/.test(value) || value.replace(/[-.]/g, '').replace(/^0+/, '').length > 80) invalid('Bounded decimal arithmetic string required');
    if (++this.#operations > financialPolicy.maxOperations) limited('Economic operation budget');
    return bounded(parseOrdinary(value));
  }
  #result(value       )         {
    if (!value.n) return '0';
    const scale = financialPolicy.precision - 1 - exponent(value);
    const rounded = roundScaled(value, scale);
    const result = formatScaled(rounded, scale);
    bounded(parseOrdinary(result));
    if (result.length > 240) limited('Economic result byte bound');
    return result;
  }
  normalize(value        )         { const v = this.#read(value); return this.#result(v); }
  add(a        , b        )         { const x = this.#read(a), y = this.#read(b); return this.#result({ n: x.n*y.d + y.n*x.d, d: x.d*y.d }); }
  sub(a        , b        )         { const x = this.#read(a), y = this.#read(b); return this.#result({ n: x.n*y.d - y.n*x.d, d: x.d*y.d }); }
  mul(a        , b        )         { const x = this.#read(a), y = this.#read(b); return this.#result({ n: x.n*y.n, d: x.d*y.d }); }
  div(a        , b        )         {
    const y = this.#read(b); if (!y.n) invalid('Economic division by zero');
    const x = this.#read(a), sign = y.n < 0n ? -1n : 1n;
    return this.#result({ n: x.n*y.d*sign, d: x.d*y.n*sign });
  }
  compare(a        , b        )         {
    const x = this.#read(a), y = this.#read(b), diff = x.n*y.d - y.n*x.d;
    return diff < 0n ? -1 : diff > 0n ? 1 : 0;
  }
  physical(value        )         {
    if (!Number.isFinite(value) || Math.abs(value) > 1e15) invalid('Bounded finite physical quantity required');
    const [mantissa, exponentText = '0'] = value.toString().toLowerCase().split('e');
    const parsed = parseOrdinary(mantissa), e = Number(exponentText);
    if (e >= 0) parsed.n *= power10(e); else parsed.d *= power10(-e);
    bounded(parsed);
    const scale = Math.max(0, (mantissa.split('.')[1]?.length ?? 0) - e);
    const n = roundScaled(parsed, scale);
    return formatScaled(n, scale);
  }
  display(value        , currency        )         {
    if (!Object.hasOwn(financialPolicy.display, currency)) unsupported('Unsupported declared currency');
    const v = this.#read(value), scale = financialPolicy.display[currency                                        ];
    return formatScaled(roundScaled(v, scale), scale, true, v.n < 0n);
  }
}
/** Public Decimal.js API verified at https://mikemcl.github.io/decimal.js/ .
 * A private cloned constructor isolates80-digit half-even arithmetic from unrelated global settings.
 * Operators round at that documented significant precision; display rounding is a separate explicit boundary.
 */
export class FinancialArithmetic {
  #Decimal                     ; #operations = 0; #native                            ;
  constructor(DecimalType                     ) { if (!DecimalType) { this.#native = new NativeFinancialArithmetic(); return; } this.#Decimal = DecimalType.clone({ precision: financialPolicy.precision, rounding: DecimalType.ROUND_HALF_EVEN,
    minE: financialPolicy.minExponent, maxE: financialPolicy.maxExponent, toExpNeg: -100, toExpPos: 100 }); }
  get operations()         { return this.#native?.operations ?? this.#operations; }
  #read(value        )          { if (typeof value !== 'string' || value.length > 240 || !/^-?(?:0|[1-9][0-9]*)(?:[.][0-9]+)?$/.test(value) || value.replace(/[-.]/g, '').replace(/^0+/, '').length > 80) invalid('Bounded decimal arithmetic string required'); if (++this.#operations > financialPolicy.maxOperations) limited('Economic operation budget'); const result = new this.#Decimal(value); if (result.isZero() && /[1-9]/.test(value)) limited('Nonzero economic input underflow'); return result; }
  #text(value         )         { if (!value.isFinite()) limited('Economic arithmetic overflow'); const text = value.isZero() ? '0' : value.toFixed(); if (text.length > 240) limited('Economic result byte bound'); return text; }
  normalize(value        )         { return this.#native ? this.#native.normalize(value) : this.#text(this.#read(value)); }
  add(a        , b        )         { return this.#native ? this.#native.add(a,b) : this.#text(this.#read(a).plus(this.#read(b))); }
  sub(a        , b        )         { return this.#native ? this.#native.sub(a,b) : this.#text(this.#read(a).minus(this.#read(b))); }
  mul(a        , b        )         { if (this.#native) return this.#native.mul(a,b); const left = this.#read(a), right = this.#read(b), result = left.times(right); if (!left.isZero() && !right.isZero() && result.isZero()) limited('Economic underflow'); return this.#text(result); }
  div(a        , b        )         { if (this.#native) return this.#native.div(a,b); const denominator = this.#read(b); if (denominator.isZero()) invalid('Economic division by zero'); const numerator = this.#read(a), result = numerator.dividedBy(denominator); if (!numerator.isZero() && result.isZero()) limited('Economic underflow'); return this.#text(result); }
  compare(a        , b        )         { return this.#native ? this.#native.compare(a,b) : this.#read(a).comparedTo(this.#read(b)); }
  fromRational(value        )         { if (!/^-?(?:0|[1-9][0-9]{0,39})(?:\/[1-9][0-9]{0,39})?$/.test(value)) invalid('Bounded canonical rational required'); const [n, d = '1'] = value.split('/'); return this.div(n, d); }
  /** Explicit physical Number boundary; never used to accept a price or financial total. */
  physical(value        )         { if (this.#native) return this.#native.physical(value); if (!Number.isFinite(value) || Math.abs(value) > 1e15) invalid('Bounded finite physical quantity required'); const result = new this.#Decimal(value.toString()); if (value !== 0 && result.isZero()) limited('Nonzero physical input underflow'); return this.#text(result); }
  display(value        , currency        )         { if (this.#native) return this.#native.display(value,currency); if (!Object.hasOwn(financialPolicy.display, currency)) unsupported('Unsupported declared currency'); return this.#read(value).toFixed(financialPolicy.display[currency                                        ], this.#Decimal.ROUND_HALF_EVEN); }
}
