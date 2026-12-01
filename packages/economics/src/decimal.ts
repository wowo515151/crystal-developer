import type Decimal from 'decimal.js';
export type DecimalConstructor = typeof Decimal;
export class EconomicsError extends Error {
  readonly code: 'VALIDATION_FAILED' | 'RESOURCE_LIMIT' | 'UNSUPPORTED_CAPABILITY';
  constructor(code: EconomicsError['code'], message: string) { super(message); this.name = 'EconomicsError'; this.code = code; }
}
export function invalid(message: string): never { throw new EconomicsError('VALIDATION_FAILED', message); }
export function limited(message: string): never { throw new EconomicsError('RESOURCE_LIMIT', message); }
export function unsupported(message: string): never { throw new EconomicsError('UNSUPPORTED_CAPABILITY', message); }
export const financialPolicy = Object.freeze({ precision: 80, rounding: 'ROUND_HALF_EVEN', roundingCode: 6,
  minExponent: -100, maxExponent: 100, maxOperations: 100000, maxInputDigits: 80,
  display: { CAD: 2, USD: 2, EUR: 2, GBP: 2, JPY: 0, AUD: 2, CNY: 2, CHF: 2 } });
export function decimalLexeme(value: unknown, signed = false): asserts value is string {
  if (typeof value !== 'string' || !new RegExp('^' + (signed ? '-?' : '') + '(?:0|[1-9][0-9]*)(?:[.][0-9]+)?$').test(value)) invalid('Money and economic coefficients require ordinary decimal strings');
  if (value.replace(/[-.]/g, '').length > financialPolicy.maxInputDigits || value.length > 83) limited('Economic decimal input digit bound');
}
/** Public Decimal.js API verified at https://mikemcl.github.io/decimal.js/ .
 * A private cloned constructor isolates80-digit half-even arithmetic from unrelated global settings.
 * Operators round at that documented significant precision; display rounding is a separate explicit boundary.
 */
export class FinancialArithmetic {
  #Decimal: DecimalConstructor; #operations = 0;
  constructor(DecimalType: DecimalConstructor) { this.#Decimal = DecimalType.clone({ precision: financialPolicy.precision, rounding: DecimalType.ROUND_HALF_EVEN,
    minE: financialPolicy.minExponent, maxE: financialPolicy.maxExponent, toExpNeg: -100, toExpPos: 100 }); }
  get operations(): number { return this.#operations; }
  #read(value: string): Decimal { if (typeof value !== 'string' || value.length > 240 || !/^-?(?:0|[1-9][0-9]*)(?:[.][0-9]+)?$/.test(value) || value.replace(/[-.]/g, '').replace(/^0+/, '').length > 80) invalid('Bounded decimal arithmetic string required'); if (++this.#operations > financialPolicy.maxOperations) limited('Economic operation budget'); const result = new this.#Decimal(value); if (result.isZero() && /[1-9]/.test(value)) limited('Nonzero economic input underflow'); return result; }
  #text(value: Decimal): string { if (!value.isFinite()) limited('Economic arithmetic overflow'); const text = value.isZero() ? '0' : value.toFixed(); if (text.length > 240) limited('Economic result byte bound'); return text; }
  normalize(value: string): string { return this.#text(this.#read(value)); }
  add(a: string, b: string): string { return this.#text(this.#read(a).plus(this.#read(b))); }
  sub(a: string, b: string): string { return this.#text(this.#read(a).minus(this.#read(b))); }
  mul(a: string, b: string): string { const left = this.#read(a), right = this.#read(b), result = left.times(right); if (!left.isZero() && !right.isZero() && result.isZero()) limited('Economic underflow'); return this.#text(result); }
  div(a: string, b: string): string { const denominator = this.#read(b); if (denominator.isZero()) invalid('Economic division by zero'); const numerator = this.#read(a), result = numerator.dividedBy(denominator); if (!numerator.isZero() && result.isZero()) limited('Economic underflow'); return this.#text(result); }
  compare(a: string, b: string): number { return this.#read(a).comparedTo(this.#read(b)); }
  fromRational(value: string): string { if (!/^-?(?:0|[1-9][0-9]{0,39})(?:\/[1-9][0-9]{0,39})?$/.test(value)) invalid('Bounded canonical rational required'); const [n, d = '1'] = value.split('/'); return this.div(n, d); }
  /** Explicit physical Number boundary; never used to accept a price or financial total. */
  physical(value: number): string { if (!Number.isFinite(value) || Math.abs(value) > 1e15) invalid('Bounded finite physical quantity required'); const result = new this.#Decimal(value.toString()); if (value !== 0 && result.isZero()) limited('Nonzero physical input underflow'); return this.#text(result); }
  display(value: string, currency: string): string { if (!Object.hasOwn(financialPolicy.display, currency)) unsupported('Unsupported declared currency'); return this.#read(value).toFixed(financialPolicy.display[currency as keyof typeof financialPolicy.display], this.#Decimal.ROUND_HALF_EVEN); }
}
