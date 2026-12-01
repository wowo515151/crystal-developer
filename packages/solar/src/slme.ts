import { inspectJson } from '../../contracts/src/json.ts';
import { convertAxisPoint, photonEnergyJ, positiveCoordinate, spectralSI } from '../../spectra/src/constants.ts';
import { getSpectrum, sampleSpectrum, type CanonicalSpectrum } from '../../spectra/src/series.ts';
import { integrateRadiation } from '../../spectra/src/integrate.ts';
export interface SLMEScenario {
  readonly schemaVersion: 1; readonly id: string; readonly version: string; readonly fundamentalGapEV: number; readonly directAllowedGapEV: number;
  readonly thicknessM: number; readonly temperatureK: number; readonly absorptionOrientation: string; readonly referenceOrientation: string;
  readonly opticalModel: 'ideal-double-pass-screening'; readonly subGapPolicy: 'cutoff-below-direct-allowed';
  readonly thermalBandEV: { readonly min: number; readonly max: number };
}
export interface SLMEOptions { readonly maxEvaluations?: number; readonly maxIntervals?: number; readonly relativeTolerance?: number }
export const slmeLimits = Object.freeze({ bytes: 16384, evaluations: 200000, intervals: 32768, depth: 20, voltageIterations: 96 });
export class SLMEError extends Error {
  readonly code: 'VALIDATION_FAILED' | 'UNSUPPORTED_CAPABILITY' | 'RESOURCE_LIMIT' | 'NUMERIC_RANGE'; readonly field: string;
  constructor(code: SLMEError['code'], field: string) { super('Native SLME calculation rejected'); this.name = 'SLMEError'; this.code = code; this.field = field; }
}
function fail(field: string, code: SLMEError['code'] = 'VALIDATION_FAILED'): never { throw new SLMEError(code, field); }
function object(raw: unknown, keys: readonly string[]): Record<string, unknown> { if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('object'); const value = raw as Record<string, unknown>; if (Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) fail('fields'); return value; }
function numeric(raw: unknown, field: string, min: number, max: number): asserts raw is number { if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < min || raw > max) fail(field, 'NUMERIC_RANGE'); }
function checked(raw: number, field: string, positive = false): number { if (!Number.isFinite(raw) || raw < 0 || raw > 1e150 || positive && raw === 0) fail(field, 'NUMERIC_RANGE'); return raw; }
function text(raw: unknown): asserts raw is string { if (typeof raw !== 'string' || !raw.trim() || raw.length > 160) fail('text'); }
function freeze<T>(raw: T): T { if (raw && typeof raw === 'object') { for (const value of Object.values(raw)) freeze(value); Object.freeze(raw); } return raw; }
const q = 1.602176634e-19, k = 1.380649e-23;
interface Work { sourceSamples: number; integrandEvaluations: number; intervals: number; voltageIterations: number }
class Abstention extends Error { readonly reason: string; readonly component: string; readonly pointEV: number | null; constructor(reason: string, component: string, pointEV: number | null = null) { super('SLME calculation unavailable'); this.reason = reason; this.component = component; this.pointEV = pointEV; } }
/** Yu/Zunger PRL108,068701 (2012), author copy verified2026-12-01:
 * https://www.colorado.edu/faculty/zunger-matter-by-design/sites/default/files/attached-files/627.pdf
 * Double-pass absorptivity and Boltzmann radiative fraction are explicit screening assumptions.
 * Planck photon flux/current/diode equations independently checked against Blank et al., eqs1-3:
 * https://juser.fz-juelich.de/record/837307/files/PhysRevApplied.8.024032.pdf?version=1
 * This finite-band implementation is not infinite-band SLME, measured PCE or pymatgen parity.
 */
export function calculateSLME(absorptionToken: CanonicalSpectrum, referenceToken: CanonicalSpectrum, raw: unknown, options: SLMEOptions = {}) {
  inspectJson(raw, { maxBytes: slmeLimits.bytes, maxDepth: 8, maxNodes: 128, maxArrayLength: 16, maxProperties: 16 }); inspectJson(options, { maxBytes: 1024, maxDepth: 2, maxNodes: 16, maxProperties: 3 });
  const absorption = getSpectrum(absorptionToken), reference = getSpectrum(referenceToken), data = object(raw, ['schemaVersion', 'id', 'version', 'fundamentalGapEV', 'directAllowedGapEV', 'thicknessM', 'temperatureK', 'absorptionOrientation', 'referenceOrientation', 'opticalModel', 'subGapPolicy', 'thermalBandEV']);
  if (data.schemaVersion !== 1 || data.opticalModel !== 'ideal-double-pass-screening' || data.subGapPolicy !== 'cutoff-below-direct-allowed') fail('scenario.profile', 'UNSUPPORTED_CAPABILITY');
  text(data.id); text(data.version); text(data.absorptionOrientation); text(data.referenceOrientation); numeric(data.fundamentalGapEV, 'gap.fundamental', 0.01, 20); numeric(data.directAllowedGapEV, 'gap.directAllowed', data.fundamentalGapEV, 20); numeric(data.thicknessM, 'thicknessM', 1e-12, 0.1); numeric(data.temperatureK, 'temperatureK', 100, 1000);
  const thermal = object(data.thermalBandEV, ['min', 'max']); positiveCoordinate(thermal.min, 'eV'); positiveCoordinate(thermal.max, 'eV'); if (thermal.min >= thermal.max) fail('thermalBand.order');
  if (absorption.quantity !== 'absorption' || reference.quantity !== 'irradiance') fail('spectra.quantities', 'UNSUPPORTED_CAPABILITY');
  if (Object.keys(options).some(key => !['maxEvaluations', 'maxIntervals', 'relativeTolerance'].includes(key))) fail('options');
  const maxEvaluations = options.maxEvaluations ?? slmeLimits.evaluations, maxIntervals = options.maxIntervals ?? slmeLimits.intervals, tolerance = options.relativeTolerance ?? 1e-8;
  numeric(maxEvaluations, 'options.maxEvaluations', 1, slmeLimits.evaluations); numeric(maxIntervals, 'options.maxIntervals', 1, slmeLimits.intervals); if (!Number.isInteger(maxEvaluations) || !Number.isInteger(maxIntervals)) fail('options.integer'); numeric(tolerance, 'options.relativeTolerance', 1e-10, 1e-3);
  const scenario = freeze(JSON.parse(JSON.stringify(raw)) as SLMEScenario), refFirst = reference.samples[0].x, refLast = reference.samples.at(-1)!.x, refEnergyA = convertAxisPoint(refFirst, reference.axis, 'eV'), refEnergyB = convertAxisPoint(refLast, reference.axis, 'eV');
  const solarBandEV = { min: Math.min(refEnergyA, refEnergyB), max: Math.max(refEnergyA, refEnergyB) }, work: Work = { sourceSamples: 0, integrandEvaluations: 0, intervals: 0, voltageIterations: 0 };
  const coverage = { incidentReference: 'unchecked', absorptionSolar: 'unchecked', absorptionThermal: 'unchecked' };
  const metadata = { method: 'finite-band-yu-zunger-slme-v1', scope: 'finite-band-screening-only', scenario, referenceSource: reference.source, absorptionSource: absorption.source, referenceBand: { axis: reference.axis, min: refFirst, max: refLast }, solarBandEV,
    thermalTruncation: { integratedBandEV: scenario.thermalBandEV, outsideBand: 'not-integrated', infiniteBandEquivalent: false, omittedTailBound: null },
    interpolation: { absorption: { axis: absorption.axis, ...absorption.interpolation }, reference: { axis: reference.axis, ...reference.interpolation } },
    numericalPolicy: { method: 'bounded-source-grid-adaptive-simpson-v1', relativeTolerance: tolerance, maxEvaluations, maxIntervals, maxDepth: slmeLimits.depth, errorMeaning: 'Simpson-refinement-estimate-not-certified-error' },
    assumptions: ['Ideal double pass with no modeled reflection losses and perfect back reflection.', 'Ideal conversion of absorbed photons to current is a screening assumption, not established carrier collection.', 'Boltzmann radiative-fraction approximation, ideality factor one and finite thermal band.', 'No source accuracy, coating, material/device efficiency, real reference or public availability is established.'], experimentalUncertainty: null, publicAvailability: 'unavailable' };
  function tick(kind: 'sourceSamples' | 'integrandEvaluations'): void { if (work.sourceSamples + work.integrandEvaluations >= maxEvaluations) throw new Abstention('NUMERICAL_WORK_LIMIT', 'quadrature'); work[kind]++; }
  function sample(series: CanonicalSpectrum, energyEV: number, component: string): number {
    tick('sourceSamples'); const value = sampleSpectrum(series, { axis: 'eV', x: energyEV }); if (value.status !== 'known') throw new Abstention(value.reason, component, energyEV); return value.value;
  }
  function grid(min: number, max: number, solar: boolean): number[] {
    const points = new Set<number>([min, max]);
    for (const series of solar ? [absorption, reference] : [absorption]) for (const row of series.samples) { const x = convertAxisPoint(row.x, series.axis, 'eV'); if (x > min && x < max) points.add(x); }
    if (scenario.directAllowedGapEV > min && scenario.directAllowedGapEV < max) points.add(scenario.directAllowedGapEV);
    const result = [...points].sort((a, b) => a - b); if (result.length - 1 > maxIntervals) throw new Abstention('NUMERICAL_WORK_LIMIT', 'source-grid'); return result;
  }
  function verifyCoverage(points: readonly number[], solar: boolean): void {
    for (let i = 0; i < points.length; i++) { sample(absorption, points[i], solar ? 'absorption-solar' : 'absorption-thermal'); if (solar) sample(reference, points[i], 'reference'); if (i) { const mid = points[i - 1] + (points[i] - points[i - 1]) / 2; sample(absorption, mid, solar ? 'absorption-solar' : 'absorption-thermal'); if (solar) sample(reference, mid, 'reference'); } }
  }
  function absorptivity(energyEV: number): number { const alpha = sample(absorption, energyEV, 'absorption'); return energyEV < scenario.directAllowedGapEV ? 0 : checked(-Math.expm1(-2 * alpha * scenario.thicknessM), 'absorptivity', alpha > 0); }
  function photonBBperEV(energyEV: number): number {
    const energyJ = photonEnergyJ(energyEV, 'eV'), z = energyJ / (k * scenario.temperatureK), logDenominator = z > 50 ? z + Math.log1p(-Math.exp(-z)) : Math.log(Math.expm1(z));
    // Per-eV Jacobian q and front-hemisphere pi are both explicit.
    const logFlux = Math.log(2 * Math.PI) + 2 * Math.log(energyJ) + Math.log(q) - 3 * Math.log(spectralSI.hJs) - 2 * Math.log(spectralSI.cMetresPerSecond) - logDenominator;
    return checked(Math.exp(logFlux), 'blackbody.photonFlux', true);
  }
  function integrate(points: readonly number[], fn: (x: number) => number) {
    let value = 0, estimate = 0;
    const evaluate = (x: number) => { tick('integrandEvaluations'); return checked(fn(x), 'quadrature.integrand'); };
    interface Frame { a: number; b: number; fa: number; fm: number; fb: number; area: number; depth: number }
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i]; if (b <= scenario.directAllowedGapEV) continue;
      const m = a + (b - a) / 2, fa = evaluate(a), fm = evaluate(m), fb = evaluate(b), initial = checked((b - a) / 6 * (fa + 4 * fm + fb), 'quadrature.initial', fa > 0 || fm > 0 || fb > 0);
      const stack: Frame[] = [{ a, b, fa, fm, fb, area: initial, depth: 0 }];
      while (stack.length) {
        if (work.intervals >= maxIntervals) throw new Abstention('NUMERICAL_WORK_LIMIT', 'quadrature'); work.intervals++;
        const frame = stack.pop()!, mid = frame.a + (frame.b - frame.a) / 2, l = frame.a + (mid - frame.a) / 2, r = mid + (frame.b - mid) / 2;
        if (!(l > frame.a && l < mid && r > mid && r < frame.b)) throw new Abstention('QUADRATURE_AXIS_RESOLUTION', 'quadrature');
        const fl = evaluate(l), fr = evaluate(r), left = checked((mid - frame.a) / 6 * (frame.fa + 4 * fl + frame.fm), 'quadrature.left'), right = checked((frame.b - mid) / 6 * (frame.fm + 4 * fr + frame.fb), 'quadrature.right'), refined = checked(left + right, 'quadrature.refined'), difference = refined - frame.area, error = Math.abs(difference) / 15;
        if (error <= tolerance * refined || refined === 0 && frame.area === 0) { value = checked(value + checked(refined + difference / 15, 'quadrature.corrected'), 'quadrature.sum'); estimate = checked(estimate + error, 'quadrature.errorEstimate'); }
        else { if (frame.depth >= slmeLimits.depth) throw new Abstention('QUADRATURE_NOT_CONVERGED', 'quadrature'); stack.push({ a: mid, b: frame.b, fa: frame.fm, fm: fr, fb: frame.fb, area: right, depth: frame.depth + 1 }, { a: frame.a, b: mid, fa: frame.fa, fm: fl, fb: frame.fm, area: left, depth: frame.depth + 1 }); }
      }
    }
    return { value, estimate };
  }
  try {
    if (absorption.context.orientation === null || reference.context.orientation === null || absorption.context.temperatureK === null) throw new Abstention('SPECTRAL_CONTEXT_UNKNOWN', 'context');
    if (absorption.context.temperatureK !== scenario.temperatureK || absorption.context.orientation !== scenario.absorptionOrientation || reference.context.orientation !== scenario.referenceOrientation) throw new Abstention('SPECTRAL_CONTEXT_MISMATCH', 'context');
    if (absorption.interpolation.kind !== 'linear' || reference.interpolation.kind !== 'linear') throw new Abstention('INTERPOLATION_UNAVAILABLE', 'context');
    const incident = integrateRadiation(reference, { axis: reference.axis, min: refFirst, max: refLast, quantity: 'irradiance', coverage: 'require-full' });
    if (incident.status !== 'complete' || incident.value === null) throw new Abstention('REFERENCE_COVERAGE_UNAVAILABLE', 'reference'); coverage.incidentReference = 'full'; if (incident.value <= 0) throw new Abstention('NONPOSITIVE_INCIDENT_POWER', 'reference');
    const solarGrid = grid(solarBandEV.min, solarBandEV.max, true), thermalGrid = grid(scenario.thermalBandEV.min, scenario.thermalBandEV.max, false);
    verifyCoverage(solarGrid, true); coverage.absorptionSolar = 'full'; verifyCoverage(thermalGrid, false); coverage.absorptionThermal = 'full';
    const fr = Math.exp(-(scenario.directAllowedGapEV - scenario.fundamentalGapEV) * q / (k * scenario.temperatureK)); if (fr === 0) throw new Abstention('RADIATIVE_FRACTION_UNDERFLOW', 'radiative-fraction');
    const solarIntegral = integrate(solarGrid, energyEV => { const a = absorptivity(energyEV), irradiancePerEV = sample(reference, energyEV, 'reference'); return checked(a * irradiancePerEV / photonEnergyJ(energyEV, 'eV'), 'solar.photonProduct', a > 0 && irradiancePerEV > 0); });
    const thermalIntegral = integrate(thermalGrid, energyEV => { const a = absorptivity(energyEV); return a === 0 ? 0 : checked(a * photonBBperEV(energyEV), 'thermal.photonProduct', true); });
    const jsc = checked(q * solarIntegral.value, 'current.shortCircuit', solarIntegral.value > 0), j0rad = checked(q * thermalIntegral.value, 'current.radiative', thermalIntegral.value > 0); if (j0rad <= 0) throw new Abstention('NONPOSITIVE_RADIATIVE_CURRENT', 'thermal');
    const j0 = checked(j0rad / fr, 'current.totalSaturation', true), logRatio = jsc > 0 ? Math.log(jsc) - Math.log(j0) : -Infinity, xVoc = logRatio > 0 ? logRatio + Math.log1p(Math.exp(-logRatio)) : Math.log1p(Math.exp(logRatio));
    if (jsc > 0 && xVoc === 0) fail('voltage.ratioUnderflow', 'NUMERIC_RANGE');
    let low = 0, high = xVoc;
    for (let i = 0; i < slmeLimits.voltageIterations && high - low > 1e-12 * (1 + xVoc); i++) { const mid = low + (high - low) / 2; if (mid + Math.log1p(mid) < xVoc) low = mid; else high = mid; work.voltageIterations++; }
    const xMpp = low + (high - low) / 2, voltageScale = k * scenario.temperatureK / q, vMpp = checked(voltageScale * xMpp, 'voltage.maximumPower', xMpp > 0), vOc = checked(voltageScale * xVoc, 'voltage.openCircuit', xVoc > 0), jMpp = checked((jsc + j0) * -Math.expm1(xMpp - xVoc), 'current.maximumPower', xMpp < xVoc), pMpp = checked(vMpp * jMpp, 'power.maximumPower', vMpp > 0 && jMpp > 0), efficiency = checked(pMpp / incident.value, 'efficiency', pMpp > 0);
    if (efficiency > 1 || vMpp > scenario.fundamentalGapEV) throw new Abstention('DIODE_APPROXIMATION_OUTSIDE_DOMAIN', 'maximum-power');
    return freeze({ ...metadata, status: 'calculated-finite-band' as const, efficiencyFraction: efficiency, incidentPowerWPerM2: incident.value, shortCircuitAPerM2: jsc, radiativeSaturationAPerM2: j0rad, totalSaturationAPerM2: j0, radiativeFraction: fr, openCircuitV: vOc, maximumPower: { voltageV: vMpp, currentAPerM2: jMpp, powerWPerM2: pMpp }, refinementEstimates: { solarPhotons: solarIntegral.estimate, thermalPhotons: thermalIntegral.estimate }, coverage: { ...coverage }, work: { ...work } });
  } catch (error) {
    if (!(error instanceof Abstention)) throw error;
    return freeze({ ...metadata, status: 'unknown' as const, efficiencyFraction: null, reason: error.reason, component: error.component, unsupportedPointEV: error.pointEV, coverage: { ...coverage }, work: { ...work } });
  }
}
