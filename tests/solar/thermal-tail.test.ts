import { boundThermalTail, roundPositiveRationalUp, thermalTailLimits } from '../../packages/solar/src/thermal-tail.ts';
type Observe = (name: string, work: () => void | Promise<void>) => Promise<void>;
interface Ratio { numerator: string; denominator: string }
interface Case { temperatureK: number; cutoffEV: number; floorX0: number; x0Rational: Ratio; exactCoarseUpper: Ratio;
  upwardBits: string; blackbodyTail90: string; seriesRemainderEstimate90: string; seriesTerms: number; handX0EqualsOne: boolean }
interface Oracles { schema: 1; scope: string; precision: number; cases: Case[]; rounding: (Ratio & { name: string; upwardBits: string })[] }
function assert(value: unknown): asserts value { if (!value) throw new Error('Thermal tail synthetic assertion failed'); }
function rejected(work: () => unknown): void { let caught = false; try { work(); } catch { caught = true; } assert(caught); }
function word(value: number): bigint { const view = new DataView(new ArrayBuffer(8)); view.setFloat64(0, value, false); return view.getBigUint64(0, false); }
function fromWord(value: bigint): number { const view = new DataView(new ArrayBuffer(8)); view.setBigUint64(0, value, false); return view.getFloat64(0, false); }
function hex(value: number): string { return word(value).toString(16).padStart(16, '0'); }
function binaryRatio(value: number): { n: bigint; d: bigint } {
  const bits = word(value), e = Number((bits >> 52n) & 2047n), n = (e ? 1n << 52n : 0n) + (bits & ((1n << 52n) - 1n));
  const shift = e ? e - 1023 - 52 : -1074;
  return shift >= 0 ? { n: n << BigInt(shift), d: 1n } : { n, d: 1n << BigInt(-shift) };
}
function decimalRatio(value: string): { n: bigint; d: bigint } {
  assert(/^[0-9]+(?:\.[0-9]+)?(?:E[+-]?[0-9]+)?$/.test(value));
  const [mantissa, exponentText = '0'] = value.split('E'), [whole, fraction = ''] = mantissa.split('.');
  const exponent = Number(exponentText) - fraction.length; assert(Number.isSafeInteger(exponent) && exponent >= -10000 && exponent <= 10000);
  const n = BigInt(whole + fraction);
  return exponent >= 0 ? { n: n * 10n ** BigInt(exponent), d: 1n } : { n, d: 10n ** BigInt(-exponent) };
}
function leastUpper(value: number, n: bigint, d: bigint): void {
  assert(Number.isFinite(value) && value > 0); const actual = binaryRatio(value), previous = binaryRatio(fromWord(word(value) - 1n));
  assert(actual.n * d >= n * actual.d && previous.n * d < n * previous.d);
}

export async function runThermalTailChecks(raw: unknown, test: Observe) {
  const f = raw as Oracles;
  await test('fixed boundary grid matches independent exact Fraction expressions and upward float bits', () => {
    assert(f.schema === 1 && f.precision === 90 && f.cases.length === 15);
    for (const row of f.cases) {
      const result = boundThermalTail({ temperatureK: row.temperatureK, cutoffEV: row.cutoffEV });
      assert(result.exactUpperRational.numerator === row.exactCoarseUpper.numerator && result.exactUpperRational.denominator === row.exactCoarseUpper.denominator);
      assert(result.x0Rational.numerator === row.x0Rational.numerator && result.x0Rational.denominator === row.x0Rational.denominator);
      assert(result.proof.floorX0 === row.floorX0 && hex(result.upperCurrentDensityAm2) === row.upwardBits);
    }
  });
  await test('independent high precision blackbody exponential series plus remainder stays below exact coarse bound', () => {
    for (const row of f.cases) {
      const actual = decimalRatio(row.blackbodyTail90), remainder = decimalRatio(row.seriesRemainderEstimate90), n = BigInt(row.exactCoarseUpper.numerator), d = BigInt(row.exactCoarseUpper.denominator);
      assert(actual.n > 0n && remainder.n >= 0n && row.seriesTerms >= 1 && row.seriesTerms <= 8192);
      assert((actual.n * remainder.d + remainder.n * actual.d) * d <= n * actual.d * remainder.d);
    }
  });
  await test('outward conversion matches independent Python nextafter oracle across normal subnormal ties and carry', () => {
    assert(f.rounding.length === 12);
    for (const row of f.rounding) assert(hex(roundPositiveRationalUp(BigInt(row.numerator), BigInt(row.denominator))) === row.upwardBits);
  });
  await test('every returned upper is not below its exact rational and its predecessor is strictly below', () => {
    for (const row of f.rounding) leastUpper(roundPositiveRationalUp(BigInt(row.numerator), BigInt(row.denominator)), BigInt(row.numerator), BigInt(row.denominator));
    for (const row of f.cases) leastUpper(boundThermalTail({ temperatureK: row.temperatureK, cutoffEV: row.cutoffEV }).upperCurrentDensityAm2, BigInt(row.exactCoarseUpper.numerator), BigInt(row.exactCoarseUpper.denominator));
  });
  await test('exact dyadic hand case x0 one reduces the analytic expression to forty times prefactor', () => {
    const row = f.cases.find(value => value.handX0EqualsOne); assert(row);
    const result = boundThermalTail({ temperatureK: row.temperatureK, cutoffEV: row.cutoffEV }), t = binaryRatio(row.temperatureK);
    assert(result.x0Rational.numerator === '1' && result.x0Rational.denominator === '1');
    assert(result.proof.floorX0 === 1 && result.proof.denominatorRational.numerator === '1' && result.proof.denominatorRational.denominator === '1');
    const n = 40n * 1602176634n * 1380649n ** 3n * t.n ** 3n * (10n ** 42n) ** 3n;
    const d = 10n ** 28n * (10n ** 29n) ** 3n * t.d ** 3n * 662607015n ** 3n * 299792458n ** 2n;
    assert(BigInt(result.exactUpperRational.numerator) * d === n * BigInt(result.exactUpperRational.denominator));
  });
  await test('floor and denominator branches are exact immediately below at and above x0 one', () => {
    const neighbors = f.cases.slice(-3), results = neighbors.map(row => boundThermalTail({ temperatureK: row.temperatureK, cutoffEV: row.cutoffEV }));
    assert(results[0].proof.floorX0 === 0 && results[1].proof.floorX0 === 1 && results[2].proof.floorX0 === 1);
    assert(results[0].proof.denominatorLowerBound === 'x0' && results[1].proof.denominatorLowerBound === 'two-to-floor-minus-one');
    assert(results[0].proof.denominatorRational.numerator === results[0].x0Rational.numerator && results[0].proof.denominatorRational.denominator === results[0].x0Rational.denominator);
  });
  await test('extreme positive underflow returns minimum subnormal instead of a false zero', () => {
    const result = boundThermalTail({ temperatureK: 100, cutoffEV: 20 });
    assert(result.upperCurrentDensityAm2 === Number.MIN_VALUE && result.proof.positiveUnderflowRoundedToMinimum);
    assert(BigInt(result.exactUpperRational.numerator) > 0n && (BigInt(result.exactUpperRational.numerator) << 1074n) < BigInt(result.exactUpperRational.denominator));
    assert(roundPositiveRationalUp(1n, 1n << 4095n) === Number.MIN_VALUE);
  });
  await test('temperature cutoff fields types and finite domain bounds reject without silent changes', () => {
    for (const temperatureK of [0, 99.999999999, 1000.000000001, NaN, Infinity, '300', true]) rejected(() => boundThermalTail({ temperatureK, cutoffEV: 1 }));
    for (const cutoffEV of [0, -1, 0.009999999999, 20.000000001, NaN, Infinity, '1', true]) rejected(() => boundThermalTail({ temperatureK: 300, cutoffEV }));
    rejected(() => boundThermalTail({ temperatureK: 300 })); rejected(() => boundThermalTail({ temperatureK: 300, cutoffEV: 1, absorptivity: 1 }));
  });
  await test('unsafe JSON accessors extra structure and oversized inputs remain inert rejected data', () => {
    let called = 0; rejected(() => boundThermalTail({ get temperatureK() { called++; return 300; }, cutoffEV: 1 })); assert(called === 0);
    rejected(() => boundThermalTail({ temperatureK: 300, cutoffEV: { value: 1 } })); rejected(() => boundThermalTail({ padding: 'x'.repeat(1025) }));
    rejected(() => boundThermalTail(null)); rejected(() => boundThermalTail([300, 1]));
  });
  await test('rational conversion rejects zero negative unsafe type size and finite overflow', () => {
    for (const [n, d] of [[0n, 1n], [-1n, 1n], [1n, 0n], [1n, -1n], [1n << 4096n, 1n], [1n, 1n << 4096n]]) rejected(() => roundPositiveRationalUp(n, d));
    const maximum = ((1n << 53n) - 1n) << 971n;
    rejected(() => roundPositiveRationalUp(maximum + 1n, 1n));
    rejected(() => Reflect.apply(roundPositiveRationalUp, null, [1, 1]));
    const original = BigInt.prototype.toString; let converted = false;
    try { BigInt.prototype.toString = function (this: bigint, radix?: number) { converted = true; return Reflect.apply(original, this, [radix]); }; rejected(() => roundPositiveRationalUp(1n << 100000n, 1n)); assert(!converted); }
    finally { BigInt.prototype.toString = original; }
    assert(roundPositiveRationalUp(maximum, 1n) === Number.MAX_VALUE);
  });
  await test('domain work rational and output metadata bounds hold and snapshots are immutable', () => {
    for (const row of f.cases) {
      const input = { temperatureK: row.temperatureK, cutoffEV: row.cutoffEV }, result = boundThermalTail(input);
      assert(result.work.rationalOperations <= thermalTailLimits.rationalOperations && result.work.gcdIterations <= thermalTailLimits.gcdIterations && result.work.maximumIntermediateBits <= thermalTailLimits.intermediateBits);
      assert(result.proof.floorX0 < thermalTailLimits.maximumFloorX0 && result.exactUpperRational.numerator.length <= 1234 && result.exactUpperRational.denominator.length <= 1234);
      assert(Object.isFrozen(result) && Object.isFrozen(result.exactUpperRational) && Object.isFrozen(result.work));
      assert(input.temperatureK === row.temperatureK && input.cutoffEV === row.cutoffEV);
    }
  });
  await test('native proof and conversion do not call floating exponential or logarithm functions', () => {
    const exp = Math.exp, log = Math.log, log2 = Math.log2;
    try { Math.exp = Math.log = Math.log2 = () => { throw new Error('Forbidden transcendental'); }; assert(boundThermalTail({ temperatureK: 300, cutoffEV: 1 }).upperCurrentDensityAm2 > 0); }
    finally { Math.exp = exp; Math.log = log; Math.log2 = log2; }
  });
  await test('scope is an omitted tail upper only without total quadrature or experimental uncertainty claims', () => {
    const result = boundThermalTail({ temperatureK: 300, cutoffEV: 1 });
    assert(result.kind === 'coarse-front-vacuum-hemisphere-planck-tail-upper-v1' && result.scope === 'omitted-thermal-tail-only-no-total-SLME-or-quadrature-certificate');
    assert(result.experimentalUncertainty === null && result.publicAvailability === 'unavailable' && result.proof.hemisphereFactorUpper === 8);
    assert(!Object.hasOwn(result, 'efficiency') && !Object.hasOwn(result, 'AdmittedModel') && !Object.hasOwn(result, 'calibration'));
  });
}
