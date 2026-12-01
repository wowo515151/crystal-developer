/** Primary SI definitions checked against NIST SP330 section2/BIPM on2026-12-01.
 * https://www.nist.gov/pml/special-publication-330/sp-330-section-2
 * https://www.bipm.org/en/measurement-units/si-defining-constants
 * Constants are exact in SI; numerical arithmetic here is finite binary64.
 */
export const spectralSI = Object.freeze({ hJs: 6.62607015e-34, cMetresPerSecond: 299792458, joulesPerEV: 1.602176634e-19,
  definitions: Object.freeze({ h: '6.62607015e-34 J s exactly', c: '299792458 m/s exactly', eV: '1.602176634e-19 J exactly' }) });
export const hcJNm = spectralSI.hJs * spectralSI.cMetresPerSecond * 1e9;
export const hcEVNm = hcJNm / spectralSI.joulesPerEV;
export const spectralLimits = Object.freeze({ bytes: 1048576, samples: 4096, queryPoints: 4096, minWavelengthNm: 1e-3, maxWavelengthNm: 1e7, minPositiveValue: 1e-200, maxValue: 1e100, maxCalculatedValue: 1e150 });
export type SpectralAxis = 'nm' | 'eV';
export class SpectralError extends Error {
  readonly code: 'VALIDATION_FAILED' | 'RESOURCE_LIMIT' | 'UNSUPPORTED_CAPABILITY' | 'NUMERIC_RANGE'; readonly field: string;
  constructor(code: SpectralError['code'], field: string) { super('Native spectral operation rejected'); this.name = 'SpectralError'; this.code = code; this.field = field; }
}
export function fail(field: string, code: SpectralError['code'] = 'VALIDATION_FAILED'): never { throw new SpectralError(code, field); }
export function axis(value: unknown): asserts value is SpectralAxis { if (value !== 'nm' && value !== 'eV') fail('axis', 'UNSUPPORTED_CAPABILITY'); }
export function positiveCoordinate(value: unknown, unit: SpectralAxis): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) fail('axis.coordinate');
  const min = unit === 'nm' ? spectralLimits.minWavelengthNm : hcEVNm / spectralLimits.maxWavelengthNm, max = unit === 'nm' ? spectralLimits.maxWavelengthNm : hcEVNm / spectralLimits.minWavelengthNm;
  if (value < min || value > max) fail('axis.profile', 'RESOURCE_LIMIT');
}
export function convertAxisPoint(value: number, from: SpectralAxis, to: SpectralAxis): number {
  axis(from); axis(to); positiveCoordinate(value, from);
  // Pair the stored numerical profile endpoints exactly; no observational coverage is extended.
  const fromMin = from === 'nm' ? spectralLimits.minWavelengthNm : hcEVNm / spectralLimits.maxWavelengthNm, fromMax = from === 'nm' ? spectralLimits.maxWavelengthNm : hcEVNm / spectralLimits.minWavelengthNm;
  const toMin = to === 'nm' ? spectralLimits.minWavelengthNm : hcEVNm / spectralLimits.maxWavelengthNm, toMax = to === 'nm' ? spectralLimits.maxWavelengthNm : hcEVNm / spectralLimits.minWavelengthNm;
  const converted = from === to ? value : value === fromMin ? toMax : value === fromMax ? toMin : hcEVNm / value;
  if (!Number.isFinite(converted) || converted <= 0) fail('axis.converted', 'NUMERIC_RANGE'); return converted;
}
export function photonEnergyJ(value: number, unit: SpectralAxis): number { axis(unit); positiveCoordinate(value, unit); return unit === 'nm' ? hcJNm / value : value * spectralSI.joulesPerEV; }
/** f_target=f_source*abs(dx_source/dx_target); ordinates such as EQE/absorption are not densities.
 * This follows conservation f_E dE=f_lambda dLambda and E[eV]=hc[eV nm]/lambda[nm].
 * Definition of spectral photon irradiance: https://goldbook.iupac.org/terms/view/14094
 * Photon relation: https://publications.iupac.org/analytical_compendium/Cha10sec323.pdf
 */
export function densityJacobian(value: number, from: SpectralAxis, to: SpectralAxis): number {
  axis(from); axis(to); positiveCoordinate(value, from); return from === to ? 1 : value * (value / hcEVNm);
}
