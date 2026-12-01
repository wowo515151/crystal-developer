import { inspectJson } from '../../contracts/src/json.ts';
import { freeze } from '../../imports/src/json.ts';

export const thermalTailLimits = Object.freeze({ inputBytes: 1024, rationalBits: 4096, intermediateBits: 8192,
  rationalOperations: 64, gcdIterations: 1048576, maximumFloorX0: 2500 });
export class ThermalTailError extends Error {
  readonly code = 'THERMAL_TAIL_REJECTED'; readonly field: string;
  constructor(field: string) { super('Coarse thermal tail request rejected'); this.name = 'ThermalTailError'; this.field = field; }
}
function reject(field: string): never { throw new ThermalTailError(field); }
const bits = (value: bigint): number => value === 0n ? 0 : value.toString(2).length;
interface Ratio { n: bigint; d: bigint }
interface Work { rationalOperations: number; gcdIterations: number; maximumIntermediateBits: number }
function checked(value: bigint, work?: Work, limit: number = thermalTailLimits.intermediateBits): bigint {
  // Reject oversized caller rationals before allocating their binary strings.
  if (value < 0n || value >= 1n << BigInt(limit)) reject('BIGINT_WORK_BOUND');
  const length = bits(value); if (length > limit) reject('BIGINT_WORK_BOUND');
  if (work && length > work.maximumIntermediateBits) work.maximumIntermediateBits = length;
  return value;
}
function ratio(n: bigint, d: bigint, work: Work): Ratio {
  if (n <= 0n || d <= 0n) reject('POSITIVE_RATIONAL');
  if (++work.rationalOperations > thermalTailLimits.rationalOperations) reject('RATIONAL_OPERATION_BOUND');
  checked(n, work); checked(d, work); let a = n, b = d;
  while (b) { if (++work.gcdIterations > thermalTailLimits.gcdIterations) reject('GCD_WORK_BOUND'); const r = a % b; a = b; b = r; }
  n /= a; d /= a; checked(n, work, thermalTailLimits.rationalBits); checked(d, work, thermalTailLimits.rationalBits);
  return { n, d };
}
function multiply(a: Ratio, b: Ratio, work: Work): Ratio { return ratio(checked(a.n * b.n, work), checked(a.d * b.d, work), work); }
function divide(a: Ratio, b: Ratio, work: Work): Ratio { return ratio(checked(a.n * b.d, work), checked(a.d * b.n, work), work); }
function cube(a: Ratio, work: Work): Ratio { return ratio(checked(a.n ** 3n, work), checked(a.d ** 3n, work), work); }
function exactBinary64(value: number, work: Work): Ratio {
  const view = new DataView(new ArrayBuffer(8)); view.setFloat64(0, value, false); const word = view.getBigUint64(0, false);
  const exponent = Number((word >> 52n) & 2047n), fraction = word & ((1n << 52n) - 1n);
  const significand = exponent === 0 ? fraction : (1n << 52n) + fraction, shift = exponent === 0 ? -1074 : exponent - 1023 - 52;
  return shift >= 0 ? ratio(significand << BigInt(shift), 1n, work) : ratio(significand, 1n << BigInt(-shift), work);
}
function fromBits(word: bigint): number { const view = new DataView(new ArrayBuffer(8)); view.setBigUint64(0, word, false); return view.getFloat64(0, false); }
const MAX_FINITE_INTEGER = ((1n << 53n) - 1n) << 971n;
function ceilDivide(n: bigint, d: bigint): bigint { return (n + d - 1n) / d; }

/** Least finite binary64 >= a bounded positive rational, encoded by integer bits.
 * Exact exponent/significand arithmetic; no floating logarithm or rounding guess.
 * Positive underflow returns MIN_VALUE. Values above MAX_VALUE reject.
 */
export function roundPositiveRationalUp(n: bigint, d: bigint): number {
  if (typeof n !== 'bigint' || typeof d !== 'bigint' || n <= 0n || d <= 0n) reject('POSITIVE_RATIONAL');
  checked(n, undefined, thermalTailLimits.rationalBits); checked(d, undefined, thermalTailLimits.rationalBits);
  if (n > checked(MAX_FINITE_INTEGER * d)) reject('BINARY64_OVERFLOW');
  const minimumNormalComparison = checked(n << 1022n);
  if (minimumNormalComparison < d) {
    const significand = ceilDivide(checked(n << 1074n), d);
    // Subnormal bit pattern; 2^52 also encodes the minimum normal exactly.
    return fromBits(significand);
  }
  let exponent = bits(n) - bits(d);
  const atLeastPower = exponent >= 0 ? n >= checked(d << BigInt(exponent)) : checked(n << BigInt(-exponent)) >= d;
  if (!atLeastPower) exponent--;
  const shift = 52 - exponent;
  let significand = shift >= 0 ? ceilDivide(checked(n << BigInt(shift)), d) : ceilDivide(n, checked(d << BigInt(-shift)));
  if (significand === 1n << 53n) { significand >>= 1n; exponent++; }
  if (exponent > 1023 || exponent < -1022 || significand < 1n << 52n || significand >= 1n << 53n) reject('BINARY64_ENCODING_BOUND');
  return fromBits((BigInt(exponent + 1023) << 52n) | (significand - (1n << 52n)));
}

export interface ThermalTailBound {
  schemaVersion: 1; kind: 'coarse-front-vacuum-hemisphere-planck-tail-upper-v1'; temperatureK: number; cutoffEV: number;
  upperCurrentDensityAm2: number; exactUpperRational: { numerator: string; denominator: string };
  x0Rational: { numerator: string; denominator: string };
  proof: { absorptivity: 'any-function-between-zero-and-one'; hemisphereFactorUpper: 8; floorX0: number;
    denominatorLowerBound: 'two-to-floor-minus-one' | 'x0'; denominatorRational: { numerator: string; denominator: string };
    constants: 'exact-SI-q-k-h-c'; inputInterpretation: 'supplied-binary64-values-exact'; rounding: 'least-finite-binary64-not-below-exact-rational';
    positiveUnderflowRoundedToMinimum: boolean };
  work: Work; scope: 'omitted-thermal-tail-only-no-total-SLME-or-quadrature-certificate'; experimentalUncertainty: null; publicAvailability: 'unavailable';
}

/** For x>=x0>0, 1/(e^x-1)<=e^-x/(1-e^-x0). Integrating x²e^-x gives
 * (x0²+2x0+2)/(e^x0-1). Use pi<4, e>2 and e^x-1>=x; all remaining
 * arithmetic is exact rational. SI definitions verified against BIPM:
 * https://www.bipm.org/en/measurement-units/ and NIST SP330 section2.
 * This is a coarse front vacuum hemisphere current-density tail bound only.
 */
export function boundThermalTail(raw: unknown): Readonly<ThermalTailBound> {
  inspectJson(raw, { maxBytes: thermalTailLimits.inputBytes, maxDepth: 2, maxNodes: 8, maxProperties: 2, maxArrayLength: 0 });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) reject('INPUT_FIELDS');
  const data = raw as Record<string, unknown>;
  if (Object.keys(data).length !== 2 || !Object.hasOwn(data, 'temperatureK') || !Object.hasOwn(data, 'cutoffEV')) reject('INPUT_FIELDS');
  const temperature = data.temperatureK, cutoff = data.cutoffEV;
  if (typeof temperature !== 'number' || !Number.isFinite(temperature) || temperature < 100 || temperature > 1000) reject('TEMPERATURE_DOMAIN');
  if (typeof cutoff !== 'number' || !Number.isFinite(cutoff) || cutoff < 0.01 || cutoff > 20) reject('CUTOFF_DOMAIN');
  const work: Work = { rationalOperations: 0, gcdIterations: 0, maximumIntermediateBits: 0 };
  // Exact decimal defining values; never binary64 approximations of SI constants.
  const q = ratio(1602176634n, 10n ** 28n, work), k = ratio(1380649n, 10n ** 29n, work),
    h = ratio(662607015n, 10n ** 42n, work), cSquared = ratio(299792458n ** 2n, 1n, work);
  const t = exactBinary64(temperature, work), energy = exactBinary64(cutoff, work), kt = multiply(k, t, work),
    x0 = divide(multiply(energy, q, work), kt, work);
  if (x0.n >= 2500n * x0.d) reject('DIMENSIONLESS_DOMAIN_BOUND');
  const n = x0.n / x0.d;
  const denominator = n >= 1n ? ratio((1n << n) - 1n, 1n, work) : x0;
  const polynomial = ratio(checked(x0.n * x0.n + 2n * x0.n * x0.d + 2n * x0.d * x0.d, work), checked(x0.d * x0.d, work), work);
  const prefactor = divide(multiply(ratio(8n, 1n, work), multiply(q, cube(kt, work), work), work), multiply(cube(h, work), cSquared, work), work);
  const bound = multiply(prefactor, divide(polynomial, denominator, work), work);
  const upper = roundPositiveRationalUp(bound.n, bound.d);
  const result: ThermalTailBound = { schemaVersion: 1, kind: 'coarse-front-vacuum-hemisphere-planck-tail-upper-v1', temperatureK: temperature, cutoffEV: cutoff,
    upperCurrentDensityAm2: upper, exactUpperRational: { numerator: bound.n.toString(), denominator: bound.d.toString() },
    x0Rational: { numerator: x0.n.toString(), denominator: x0.d.toString() },
    proof: { absorptivity: 'any-function-between-zero-and-one', hemisphereFactorUpper: 8, floorX0: Number(n),
      denominatorLowerBound: n >= 1n ? 'two-to-floor-minus-one' : 'x0', denominatorRational: { numerator: denominator.n.toString(), denominator: denominator.d.toString() },
      constants: 'exact-SI-q-k-h-c', inputInterpretation: 'supplied-binary64-values-exact', rounding: 'least-finite-binary64-not-below-exact-rational',
      positiveUnderflowRoundedToMinimum: (bound.n << 1074n) < bound.d },
    work, scope: 'omitted-thermal-tail-only-no-total-SLME-or-quadrature-certificate', experimentalUncertainty: null, publicAvailability: 'unavailable' };
  return freeze(result);
}
