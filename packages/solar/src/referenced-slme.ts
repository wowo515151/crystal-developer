import { inspectJson } from '../../contracts/src/json.ts';
import { convertAxisPoint, photonEnergyJ, spectralSI } from '../../spectra/src/constants.ts';
import { frozen, getSpectrum, sampleSpectrum, type CanonicalSpectrum } from '../../spectra/src/series.ts';
import { NativeSolarAuthority, type SolarIlluminationToken } from './illumination.ts';
import { boundThermalTail, roundPositiveRationalUp, ThermalTailError } from './thermal-tail.ts';

export interface ReferencedSLMEScenario {
  readonly schemaVersion: 2; readonly id: string; readonly version: string;
  readonly fundamentalGapEV: number; readonly directAllowedGapEV: number;
  readonly thicknessM: number; readonly temperatureK: number; readonly absorptionOrientation: string;
  readonly opticalModel: 'ideal-double-pass-screening'; readonly subGapPolicy: 'cutoff-below-direct-allowed';
  readonly thermalUpperEV: number;
}
export interface ReferencedSLMEOptions { readonly maxEvaluations?: number; readonly maxIntervals?: number; readonly relativeTolerance?: number }
export const referencedSLMELimits = Object.freeze({ bytes: 16384, evaluations: 200000, intervals: 32768, depth: 20, voltageIterationsPerEndpoint: 96 });
export class ReferencedSLMEError extends Error {
  readonly code: 'VALIDATION_FAILED' | 'RESOURCE_LIMIT' | 'UNSUPPORTED_CAPABILITY'; readonly field: string;
  constructor(code: ReferencedSLMEError['code'], field: string) { super('Referenced SLME request rejected'); this.name = 'ReferencedSLMEError'; this.code = code; this.field = field; }
}
function reject(field: string, code: ReferencedSLMEError['code'] = 'VALIDATION_FAILED'): never { throw new ReferencedSLMEError(code, field); }
function object(raw: unknown, fields: readonly string[]): Record<string, unknown> { if (!raw || typeof raw !== 'object' || Array.isArray(raw)) reject('object'); const r = raw as Record<string, unknown>; if (Object.keys(r).length !== fields.length || fields.some(k => !Object.hasOwn(r, k))) reject('fields'); return r; }
function number(value: unknown, field: string, min: number, max: number): asserts value is number { if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) reject(field); }
function text(value: unknown): asserts value is string { if (typeof value !== 'string' || !value.trim() || value.length > 160) reject('text'); }
class Unavailable extends Error { readonly reason: string; readonly component: string; constructor(reason: string, component: string) { super('Referenced SLME unavailable'); this.reason = reason; this.component = component; } }
function unavailable(reason: string, component: string): never { throw new Unavailable(reason, component); }
function calculated(value: number, component: string, positive = false): number { if (!Number.isFinite(value) || value < 0 || value > 1e150 || positive && value === 0) unavailable('NUMERICAL_RANGE_OR_POSITIVE_UNDERFLOW', component); return value; }
const q = spectralSI.joulesPerEV, k = 1.380649e-23;
interface Ratio { n: bigint; d: bigint }
function reduced(n: bigint, d: bigint): Ratio { if (n <= 0n || d <= 0n || n >> 8192n || d >> 8192n) unavailable('THERMAL_BOUND_ARITHMETIC_LIMIT', 'thermal-tail'); let a = n, b = d, steps = 0; while (b) { if (++steps > 16384) unavailable('THERMAL_BOUND_ARITHMETIC_LIMIT', 'thermal-tail'); const t = a % b; a = b; b = t; } return { n: n / a, d: d / a }; }
function exactFloat(value: number): Ratio { const view = new DataView(new ArrayBuffer(8)); view.setFloat64(0, value, false); const word = view.getBigUint64(0, false), exponent = Number((word >> 52n) & 2047n), n = (word & ((1n << 52n) - 1n)) + (exponent ? 1n << 52n : 0n), shift = exponent ? exponent - 1023 - 52 : -1074; return shift >= 0 ? reduced(n << BigInt(shift), 1n) : reduced(n, 1n << BigInt(-shift)); }
function upward(n: bigint, d: bigint): number { const r = reduced(n, d); return roundPositiveRationalUp(r.n, r.d); }

/** Yu/Zunger screening equations; see the unchanged finite-v1 contract for primary references.
 * Full approved reference power is independent of the cutoff active band. Only
 * the omitted Planck tail has an analytic upper bound; finite quadrature does not.
 */
export function calculateReferencedSLME(authority: NativeSolarAuthority, illuminationToken: SolarIlluminationToken, absorptionToken: CanonicalSpectrum, raw: unknown, options: ReferencedSLMEOptions = {}) {
  inspectJson(raw, { maxBytes: referencedSLMELimits.bytes, maxDepth: 3, maxNodes: 64, maxProperties: 16, maxArrayLength: 0 });
  inspectJson(options, { maxBytes: 1024, maxDepth: 2, maxNodes: 8, maxProperties: 3 });
  const data = object(raw, ['schemaVersion', 'id', 'version', 'fundamentalGapEV', 'directAllowedGapEV', 'thicknessM', 'temperatureK', 'absorptionOrientation', 'opticalModel', 'subGapPolicy', 'thermalUpperEV']);
  if (data.schemaVersion !== 2 || data.opticalModel !== 'ideal-double-pass-screening' || data.subGapPolicy !== 'cutoff-below-direct-allowed') reject('profile', 'UNSUPPORTED_CAPABILITY');
  text(data.id); text(data.version); text(data.absorptionOrientation);
  number(data.fundamentalGapEV, 'fundamentalGapEV', .01, 20); number(data.directAllowedGapEV, 'directAllowedGapEV', data.fundamentalGapEV, 20);
  number(data.thicknessM, 'thicknessM', 1e-12, .1); number(data.temperatureK, 'temperatureK', 100, 1000); number(data.thermalUpperEV, 'thermalUpperEV', .01, 20);
  if (data.thermalUpperEV <= data.directAllowedGapEV) reject('thermalUpperEV');
  if (Object.keys(options).some(key => !['maxEvaluations', 'maxIntervals', 'relativeTolerance'].includes(key))) reject('options');
  const maxEvaluations = options.maxEvaluations ?? referencedSLMELimits.evaluations, maxIntervals = options.maxIntervals ?? referencedSLMELimits.intervals, tolerance = options.relativeTolerance ?? 1e-8;
  number(maxEvaluations, 'maxEvaluations', 1, referencedSLMELimits.evaluations); number(maxIntervals, 'maxIntervals', 1, referencedSLMELimits.intervals); number(tolerance, 'relativeTolerance', 1e-10, 1e-3);
  if (!Number.isInteger(maxEvaluations) || !Number.isInteger(maxIntervals)) reject('integerBudgets');
  // Invoke the branded private-WeakMap method, never an arbitrary caller object method.
  const illumination = NativeSolarAuthority.prototype.reference.call(authority, illuminationToken), absorption = getSpectrum(absorptionToken), reference = illumination.activeSpectrum;
  if (absorption.quantity !== 'absorption' || absorption.unit !== '1/m') reject('absorption.quantity', 'UNSUPPORTED_CAPABILITY');
  const scenario = frozen(JSON.parse(JSON.stringify(raw)) as ReferencedSLMEScenario);
  const solarUpperEV = convertAxisPoint(reference.samples[0].x, reference.axis, 'eV');
  const work = { sourceSamples: 0, integrandEvaluations: 0, processedIntervals: 0, voltageIterations: 0 };
  const metadata = { schemaVersion: 2 as const, kind: 'full-reference-active-band-SLME-screening-v2' as const, scenario,
    illumination: { bundleSHA256: illumination.bundleSHA256, sourceSHA256: illumination.sourceSHA256, rightsSHA256: illumination.rightsSHA256, policySHA256: illumination.policySHA256, scope: illumination.scope,
      fullReferencePowerWPerM2: illumination.fullReferencePowerWPerM2, fullReferencePowerDecimal: illumination.fullReferencePowerDecimal, fullReferenceSupportNm: illumination.fullReferenceSupportNm,
      activeSamples: reference.samples.length, orientation: reference.context.orientation, physicalSolarCoverage: 'finite-centre-support-only-not-entire-physical-Sun', uncertaintyOfFullPower: null },
    absorptionSource: { ...absorption.source }, interpolation: { absorption: { axis: absorption.axis, ...absorption.interpolation }, reference: { axis: reference.axis, ...reference.interpolation } },
    solarBandEV: { min: scenario.directAllowedGapEV, max: solarUpperEV }, thermalBandEV: { min: scenario.directAllowedGapEV, max: scenario.thermalUpperEV },
    numericalPolicy: { method: 'bounded-source-knot-adaptive-simpson-v2', relativeTolerance: tolerance, maxEvaluations, maxIntervals, maxDepth: referencedSLMELimits.depth, finiteQuadratureCertified: false },
    assumptions: ['Ideal double pass and ideal absorbed-photon collection are screening assumptions, not established device performance.', 'Absorptivity is zero below the explicitly supplied direct-allowed cutoff; no source spectrum is overwritten.', 'Boltzmann radiative fraction and a front vacuum emitting hemisphere with ideality factor one.', 'The entire approved centre-supported AM0 reference supplies incident power; no long-wave renormalization or UV extrapolation.', 'Conditional thermal omission ranges hold finite numerical estimates fixed; numerical and physical uncertainty are not certified.'],
    infiniteBandEquivalent: false, scientificAdmission: false, slmeValidated: false, achievedDeviceEfficiency: false, publicAvailability: 'unavailable', experimentalUncertainty: null };
  function tick(kind: 'sourceSamples' | 'integrandEvaluations'): void { if (work.sourceSamples + work.integrandEvaluations >= maxEvaluations) unavailable('NUMERICAL_WORK_LIMIT', 'quadrature'); work[kind]++; }
  function sample(series: CanonicalSpectrum, eV: number, component: string): number { tick('sourceSamples'); const r = sampleSpectrum(series, { axis: 'eV', x: eV }); if (r.status !== 'known') unavailable(r.reason, component); return r.value; }
  function grid(upper: number, solar: boolean): number[] {
    const points = new Set<number>([scenario.directAllowedGapEV, upper]);
    for (const series of solar ? [absorption, reference] : [absorption]) for (const point of series.samples) { const energy = convertAxisPoint(point.x, series.axis, 'eV'); if (energy > scenario.directAllowedGapEV && energy < upper) points.add(energy); }
    const result = [...points].sort((a, b) => a - b); if (result.length - 1 > maxIntervals) unavailable('NUMERICAL_WORK_LIMIT', 'source-grid'); return result;
  }
  function coverage(points: readonly number[], solar: boolean): void { for (let i = 0; i < points.length; i++) { const xs = i ? [points[i], points[i - 1] + (points[i] - points[i - 1]) / 2] : [points[i]]; for (const x of xs) { sample(absorption, x, solar ? 'absorption-solar' : 'absorption-thermal'); if (solar) sample(reference, x, 'reference-active'); } } }
  function absorptivity(energy: number): number { const alpha = sample(absorption, energy, 'absorption'); return calculated(-Math.expm1(-2 * alpha * scenario.thicknessM), 'absorptivity', alpha > 0); }
  function blackbody(energy: number): number { const joules = photonEnergyJ(energy, 'eV'), x = joules / (k * scenario.temperatureK), logDenominator = x > 50 ? x + Math.log1p(-Math.exp(-x)) : Math.log(Math.expm1(x)); const logFlux = Math.log(2 * Math.PI) + 2 * Math.log(joules) + Math.log(q) - 3 * Math.log(spectralSI.hJs) - 2 * Math.log(spectralSI.cMetresPerSecond) - logDenominator; return calculated(Math.exp(logFlux), 'blackbody-positive-flux', true); }
  function integrate(points: readonly number[], fn: (energy: number) => number) {
    let value = 0, estimate = 0;
    const evaluate = (x: number) => { tick('integrandEvaluations'); return calculated(fn(x), 'integrand'); };
    interface Frame { a: number; b: number; fa: number; fm: number; fb: number; area: number; depth: number }
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i], fa = evaluate(a), fm = evaluate(a + (b - a) / 2), fb = evaluate(b), area = calculated((b - a) / 6 * (fa + 4 * fm + fb), 'initial-area', fa > 0 || fm > 0 || fb > 0);
      const stack: Frame[] = [{ a, b, fa, fm, fb, area, depth: 0 }];
      while (stack.length) {
        if (work.processedIntervals >= maxIntervals) unavailable('NUMERICAL_WORK_LIMIT', 'quadrature'); work.processedIntervals++;
        const f = stack.pop()!, m = f.a + (f.b - f.a) / 2, l = f.a + (m - f.a) / 2, r = m + (f.b - m) / 2;
        if (!(l > f.a && l < m && r > m && r < f.b)) unavailable('QUADRATURE_AXIS_RESOLUTION', 'quadrature');
        const fl = evaluate(l), fr = evaluate(r), left = calculated((m - f.a) / 6 * (f.fa + 4 * fl + f.fm), 'left-area'), right = calculated((f.b - m) / 6 * (f.fm + 4 * fr + f.fb), 'right-area'), refined = calculated(left + right, 'refined-area', left > 0 || right > 0), difference = refined - f.area, error = Math.abs(difference) / 15;
        if (error <= tolerance * refined || refined === 0 && f.area === 0) { value = calculated(value + calculated(refined + difference / 15, 'corrected-area'), 'integral-sum'); estimate = calculated(estimate + error, 'refinement-estimate'); }
        else { if (f.depth >= referencedSLMELimits.depth) unavailable('QUADRATURE_NOT_CONVERGED', 'quadrature'); stack.push({ a: m, b: f.b, fa: f.fm, fm: fr, fb: f.fb, area: right, depth: f.depth + 1 }, { a: f.a, b: m, fa: f.fa, fm: fl, fb: f.fm, area: left, depth: f.depth + 1 }); }
      }
    }
    return { value, estimate };
  }
  function maximumPower(jsc: number, j0: number) {
    const ratio = calculated(jsc / j0, 'diode-current-ratio', true), xVoc = Math.log1p(ratio), thermalVoltage = k * scenario.temperatureK / q;
    let lo = 0, hi = xVoc;
    for (let i = 0; i < referencedSLMELimits.voltageIterationsPerEndpoint; i++) { const mid = lo + (hi - lo) / 2; work.voltageIterations++; if (mid === lo || mid === hi) break; if (mid + Math.log1p(mid) > xVoc) hi = mid; else lo = mid; }
    const x = lo + (hi - lo) / 2, voltage = calculated(x * thermalVoltage, 'maximum-power-voltage', true), current = calculated((jsc + j0) * -Math.expm1(x - xVoc), 'maximum-power-current', true), power = calculated(voltage * current, 'maximum-power', true);
    if (voltage > scenario.fundamentalGapEV) unavailable('DIODE_VOLTAGE_OUTSIDE_GAP', 'diode');
    return { voltageEstimateV: voltage, currentEstimateAPerM2: current, powerEstimateWPerM2: power, efficiencyFractionEstimate: calculated(power / illumination.fullReferencePowerWPerM2, 'efficiency', true) };
  }
  try {
    if (scenario.fundamentalGapEV < illumination.minimumGapEV) unavailable('OUTSIDE_APPROVED_ACTIVE_DOMAIN', 'illumination');
    if (scenario.directAllowedGapEV >= solarUpperEV) unavailable('NO_ACTIVE_SOLAR_SUPPORT', 'illumination');
    if (absorption.context.orientation === null || absorption.context.temperatureK === null || absorption.context.subGap === null) unavailable('ABSORPTION_CONTEXT_UNKNOWN', 'context');
    if (absorption.context.orientation !== scenario.absorptionOrientation || absorption.context.temperatureK !== scenario.temperatureK || absorption.context.subGap !== 'as-sampled-no-extension') unavailable('ABSORPTION_CONTEXT_MISMATCH', 'context');
    if (absorption.interpolation.kind !== 'linear') unavailable('INTERPOLATION_UNAVAILABLE', 'context');
    const solarGrid = grid(solarUpperEV, true), thermalGrid = grid(scenario.thermalUpperEV, false); coverage(solarGrid, true); coverage(thermalGrid, false);
    const fr = calculated(Math.exp(-(scenario.directAllowedGapEV - scenario.fundamentalGapEV) * q / (k * scenario.temperatureK)), 'radiative-fraction', true);
    const solar = integrate(solarGrid, e => { const a = absorptivity(e), irradiance = sample(reference, e, 'reference-active'); return calculated(a * irradiance / photonEnergyJ(e, 'eV'), 'solar-photon-product', a > 0 && irradiance > 0); });
    const thermal = integrate(thermalGrid, e => { const a = absorptivity(e); return a === 0 ? 0 : calculated(a * blackbody(e), 'thermal-photon-product', true); });
    const jsc = calculated(q * solar.value, 'short-circuit-current'); if (jsc === 0) unavailable('NO_POSITIVE_PHOTOCURRENT', 'diode');
    const j0rad = calculated(q * thermal.value, 'finite-radiative-current'); if (j0rad === 0) unavailable('NO_POSITIVE_FINITE_RADIATIVE_CURRENT', 'diode');
    const j0 = calculated(j0rad / fr, 'finite-total-current', true), tail = boundThermalTail({ temperatureK: scenario.temperatureK, cutoffEV: scenario.thermalUpperEV }), fraction = exactFloat(fr);
    const scaledTail = upward(BigInt(tail.exactUpperRational.numerator) * fraction.d, BigInt(tail.exactUpperRational.denominator) * fraction.n);
    const a = exactFloat(j0), b = exactFloat(scaledTail), upperJ0 = upward(a.n * b.d + b.n * a.d, a.d * b.d);
    const finite = maximumPower(jsc, j0), lower = maximumPower(jsc, upperJ0);
    if (finite.efficiencyFractionEstimate > 1 || lower.efficiencyFractionEstimate > finite.efficiencyFractionEstimate + 1e-14) unavailable('EFFICIENCY_OUTSIDE_SCREENING_DOMAIN', 'diode');
    return frozen({ ...metadata, status: 'calculated-reference-screening' as const, efficiencyFractionFiniteEstimate: finite.efficiencyFractionEstimate,
      shortCircuitCurrentAPerM2: jsc, finiteRadiativeCurrentAPerM2: j0rad, radiativeFractionEstimate: fr, finiteSaturationCurrentAPerM2: j0, finiteMaximumPower: finite,
      thermalOmission: { radiativeTail: tail, nonradiativeTailUpperAtEstimatedFrAPerM2: scaledTail, saturationCurrentUpperAtFixedFiniteEstimateAPerM2: upperJ0,
        conditionalEfficiencyRange: { lowerFraction: lower.efficiencyFractionEstimate, upperFraction: finite.efficiencyFractionEstimate, numericalEndpointEstimates: true, meaning: 'vary-only-omitted-thermal-emission-with-fixed-finite-estimates-and-screening-assumptions', overallCertified: false },
        frMeaning: 'computed-binary64-radiative-fraction-held-fixed-not-an-interval-for-exp' },
      refinementEstimates: { solarPhotons: solar.estimate, thermalPhotons: thermal.estimate, meaning: 'observed-Simpson-refinement-not-certified-global-error' }, coverage: { absorptionSolar: 'full-above-cutoff', absorptionThermal: 'full-finite-band', belowCutoff: 'not-required-by-explicit-model' }, work: { ...work } });
  } catch (error) {
    if (error instanceof ThermalTailError) return frozen({ ...metadata, status: 'unknown' as const, efficiencyFractionFiniteEstimate: null, reason: 'THERMAL_BOUND_NUMERIC_RANGE', component: 'thermal-tail', work: { ...work } });
    if (!(error instanceof Unavailable)) throw error;
    return frozen({ ...metadata, status: 'unknown' as const, efficiencyFractionFiniteEstimate: null, reason: error.reason, component: error.component, work: { ...work } });
  }
}
