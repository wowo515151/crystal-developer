import { axis, convertAxisPoint, fail, hcJNm, positiveCoordinate, spectralSI, type SpectralAxis } from './constants.ts';
import { checked, contextIssue, frozen, getSpectrum, inspect, isDensity, nativeCoordinate, object, type CanonicalSpectrum } from './series.ts';
type Radiation = 'irradiance' | 'photon-flux';
export interface SpectralRange { readonly min: number; readonly max: number }
export interface IntegrationRequest { readonly axis: SpectralAxis; readonly min: number; readonly max: number; readonly quantity: Radiation; readonly coverage: 'require-full' | 'intersection' }
export interface SpectralCoverage {
  readonly axis: SpectralAxis; readonly requested: SpectralRange; readonly covered: readonly SpectralRange[]; readonly missing: readonly SpectralRange[];
  readonly axisSpanFraction: number; readonly fractionMeaning: 'fraction-of-requested-axis-span-not-power'; readonly complete: boolean;
}
/** Integral of linearly interpolated y(x)/x. With r=(v-u)/u,
 * integral=yu*(ln(1+r)-phi)+yv*phi, phi=1-ln(1+r)/r.
 * The small-r series avoids cancellation; derived from NIST DLMF4.6.1:
 * https://dlmf.nist.gov/4.6.E1 (verified2026-12-01).
 */
function reciprocalMoment(u: number, v: number, yu: number, yv: number): number {
  const r = (v - u) / u, log = Math.log1p(r);
  const phi = r < 1e-3 ? r * (1 / 2 + r * (-1 / 3 + r * (1 / 4 + r * (-1 / 5 + r * (1 / 6 + r * (-1 / 7 + r * (1 / 8 - r / 9))))))) : 1 - log / r;
  return yu * (log - phi) + yv * phi;
}
/** Exact polynomial moment of the declared linear segment: integral x*y(x) dx. */
function firstMoment(u: number, v: number, yu: number, yv: number): number { return (v - u) / 6 * ((2 * u + v) * yu + (u + 2 * v) * yv); }
function area(series: CanonicalSpectrum, quantity: Radiation, u: number, v: number, yu: number, yv: number): number {
  let result: number;
  if (series.quantity === quantity) result = (v - u) * (yu / 2 + yv / 2);
  else if (series.axis === 'nm') result = quantity === 'photon-flux' ? firstMoment(u, v, yu, yv) / hcJNm : reciprocalMoment(u, v, yu, yv) * hcJNm;
  else result = quantity === 'photon-flux' ? reciprocalMoment(u, v, yu, yv) / spectralSI.joulesPerEV : firstMoment(u, v, yu, yv) * spectralSI.joulesPerEV;
  return checked(result, 'integration.segment', yu > 0 || yv > 0);
}
function append(ranges: SpectralRange[], range: SpectralRange): void { const previous = ranges.at(-1); if (previous && previous.max === range.min) ranges[ranges.length - 1] = { min: previous.min, max: range.max }; else ranges.push(range); }
function coverage(series: CanonicalSpectrum, request: IntegrationRequest, nativeMin: number, nativeMax: number, covered: readonly SpectralRange[]): SpectralCoverage {
  const knots = new Set(series.samples.map(point => point.x));
  const coordinate = (x: number): number => {
    // Retain actual source knot boundaries, including one-ULP outside requests that round to a knot.
    if (knots.has(x)) return convertAxisPoint(x, series.axis, request.axis);
    if (x === nativeMin) return series.axis === request.axis ? request.min : request.max;
    if (x === nativeMax) return series.axis === request.axis ? request.max : request.min;
    return convertAxisPoint(x, series.axis, request.axis);
  };
  const map = (range: SpectralRange): SpectralRange => { const a = coordinate(range.min), b = coordinate(range.max); return { min: Math.max(request.min, Math.min(a, b)), max: Math.min(request.max, Math.max(a, b)) }; };
  const mapped = covered.map(map).filter(range => range.min < range.max).sort((a, b) => a.min - b.min), missing: SpectralRange[] = []; let cursor = request.min;
  for (const range of mapped) { if (cursor < range.min) missing.push({ min: cursor, max: range.min }); cursor = range.max; }
  if (cursor < request.max) missing.push({ min: cursor, max: request.max });
  const span = mapped.reduce((sum, range) => sum + range.max - range.min, 0), fraction = span / (request.max - request.min);
  if (!Number.isFinite(fraction) || fraction < -1e-14 || fraction > 1 + 1e-14) fail('coverage.numeric', 'NUMERIC_RANGE');
  return frozen({ axis: request.axis, requested: { min: request.min, max: request.max }, covered: mapped, missing, axisSpanFraction: Math.min(1, Math.max(0, fraction)), fractionMeaning: 'fraction-of-requested-axis-span-not-power', complete: missing.length === 0 });
}
/** Integrate in the ORIGINAL declared linear basis. Converted point samples are not re-linearized.
 * Change-of-variable Jacobian and photon energy follow NIST/IUPAC sources in constants.ts.
 * Closed-form segments give the integral of that interpolation, not a sampling/measurement error bound.
 */
export function integrateRadiation(token: CanonicalSpectrum, request: IntegrationRequest) {
  const series = getSpectrum(token); inspect(request); object(request, ['axis', 'min', 'max', 'quantity', 'coverage']); axis(request.axis); positiveCoordinate(request.min, request.axis); positiveCoordinate(request.max, request.axis);
  if (request.min >= request.max) fail('integration.range'); if (!isDensity(series.quantity) || !['irradiance', 'photon-flux'].includes(request.quantity)) fail('integration.quantity', 'UNSUPPORTED_CAPABILITY'); if (!['require-full', 'intersection'].includes(request.coverage)) fail('integration.coverage', 'UNSUPPORTED_CAPABILITY');
  const first = nativeCoordinate(series, request.axis, request.min), last = nativeCoordinate(series, request.axis, request.max), min = Math.min(first.x, last.x), max = Math.max(first.x, last.x), ranges: SpectralRange[] = [];
  // Outside-support endpoints can still be reported as missing by coverage(),
  // even if their reciprocal rounds onto the nearest source endpoint.
  const supportA = convertAxisPoint(series.samples[0].x, series.axis, request.axis), supportB = convertAxisPoint(series.samples.at(-1)!.x, series.axis, request.axis);
  const insideSupport = (x: number) => x >= Math.min(supportA, supportB) && x <= Math.max(supportA, supportB);
  if (first.roundedKnot && insideSupport(request.min) || last.roundedKnot && insideSupport(request.max) || min >= max) fail('integration.axisResolution', 'NUMERIC_RANGE');
  let sum = 0, usedSegments = 0;
  if (series.interpolation.kind === 'linear') for (let i = 1; i < series.samples.length; i++) {
    const left = series.samples[i - 1], right = series.samples[i], u = Math.max(min, left.x), v = Math.min(max, right.x);
    if (u >= v || left.y === null || right.y === null || right.x - left.x > series.interpolation.maxGap) continue;
    const wu = (u - left.x) / (right.x - left.x), wv = (v - left.x) / (right.x - left.x), yu = (1 - wu) * left.y + wu * right.y, yv = (1 - wv) * left.y + wv * right.y;
    sum = checked(sum + area(series, request.quantity, u, v, yu, yv), 'integration.sum', sum > 0 || yu > 0 || yv > 0); append(ranges, { min: u, max: v }); usedSegments++;
  }
  const support = coverage(series, request, min, max, ranges), unit = request.quantity === 'irradiance' ? 'W/m2' : 'photons/(s*m2)', metadata = { quantity: request.quantity, unit, coverage: support, valueScope: 'covered-intervals-only' as const,
    source: series.source, context: series.context, interpolationBasis: { axis: series.axis, quantity: series.quantity, unit: series.unit, ...series.interpolation }, method: 'analytic-source-linear-v1', segmentsUsed: usedSegments, axisRoundtripKnotMatches: Number(first.matched) + Number(last.matched), numericalErrorBound: null, samplingErrorBound: null };
  const issue = contextIssue(series);
  if (issue || !ranges.length || !support.complete && request.coverage === 'require-full') return frozen({ ...metadata, status: 'unknown' as const, value: null, reason: issue ?? (series.interpolation.kind === 'none' ? 'INTERPOLATION_UNAVAILABLE' : ranges.length ? 'INSUFFICIENT_COVERAGE' : 'NO_SUPPORTED_COVERAGE') });
  return frozen({ ...metadata, status: support.complete ? 'complete' as const : 'partial' as const, value: sum });
}
