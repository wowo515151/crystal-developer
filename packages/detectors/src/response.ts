import { convertAxisPoint, photonEnergyJ, type SpectralAxis } from '../../spectra/src/constants.ts';
import { sampleSpectrum } from '../../spectra/src/series.ts';
import { checked, detectorData, detectorLimits, elementaryChargeC, freeze, inspect, numeric, object, powerWithinScenario, reject, type NativeDetector } from './context.ts';
export interface MonochromaticPoint { readonly axis: SpectralAxis; readonly x: number }
export type Illumination = { readonly kind: 'total-power'; readonly value: number; readonly unit: 'W'; readonly coupling: 'incident-on-active-area' } | { readonly kind: 'irradiance'; readonly value: number; readonly unit: 'W/m2'; readonly coupling: 'uniform-over-active-area' };
/** Verified 2026-12-01 against Hamamatsu Si photodiodes section2-3 and NIST SI definitions.
 * R=externalEQE*q/Ephoton=externalEQE*q*lambda/(h*c), no internal gain or collection inference.
 * https://www.hamamatsu.com/content/dam/hamamatsu-photonics/sites/documents/99_SALES_LIBRARY/ssd/si_pd_kspd9001e.pdf
 * https://www.nist.gov/pml/special-publication-330/sp-330-section-2
 */
export function spectralResponsivity(token: NativeDetector, point: MonochromaticPoint) {
  const data = detectorData(token); inspect(point); object(point, ['axis', 'x']);
  const sampled = sampleSpectrum(data.eqe, { axis: point.axis, x: point.x, quantity: 'eqe' });
  const metadata = { method: 'external-eqe-responsivity-v1', unit: 'A/W', deviceId: data.scenario.deviceId, scenarioId: data.scenario.id, scenarioVersion: data.scenario.version, biasV: data.scenario.biasV, temperatureK: data.scenario.temperatureK, gain: 1, eqeSource: data.eqe.source, scenarioSource: data.scenario.source, evidence: 'derived-from-declared-inputs-unverified' };
  if (sampled.status === 'unknown') return freeze({ ...metadata, status: 'unknown' as const, value: null, reason: sampled.reason });
  const value = checked(sampled.value * elementaryChargeC / photonEnergyJ(point.x, point.axis), 'responsivity', sampled.value > 0);
  return freeze({ ...metadata, status: 'known' as const, value, wavelengthNm: convertAxisPoint(point.x, point.axis, 'nm'), eqe: sampled.value, sourceIndices: sampled.sourceIndices, numericalErrorBound: null, experimentalUncertainty: null });
}
export function monochromaticCurrent(token: NativeDetector, request: { readonly point: MonochromaticPoint; readonly illumination: Illumination }) {
  const data = detectorData(token); inspect(request); object(request, ['point', 'illumination']); const illumination = object(request.illumination, ['kind', 'value', 'unit', 'coupling']); numeric(illumination.value, 'illumination.value', 0, 1e12);
  if (illumination.kind === 'total-power') { if (illumination.unit !== 'W' || illumination.coupling !== 'incident-on-active-area') reject('illumination.totalPower', 'UNSUPPORTED_CAPABILITY'); }
  else if (illumination.kind === 'irradiance') { if (illumination.unit !== 'W/m2' || illumination.coupling !== 'uniform-over-active-area') reject('illumination.irradiance', 'UNSUPPORTED_CAPABILITY'); }
  else reject('illumination.kind', 'UNSUPPORTED_CAPABILITY');
  const response = spectralResponsivity(token, request.point), metadata = { method: 'monochromatic-photocurrent-v1', unit: 'A', convention: 'collected-current-magnitude', response, areaM2: data.areaM2, illumination: { ...request.illumination } };
  if (response.status === 'unknown') return freeze({ ...metadata, status: 'unknown' as const, value: null, reason: response.reason });
  if (illumination.kind === 'irradiance' && data.areaM2 === null) return freeze({ ...metadata, status: 'unknown' as const, value: null, reason: 'ACTIVE_AREA_UNKNOWN' });
  const powerW = checked(illumination.value * (illumination.kind === 'irradiance' ? data.areaM2! : 1), 'incidentPower', illumination.value > 0); numeric(powerW, 'incidentPower.profile', 0, detectorLimits.maxPowerW);
  if (!powerWithinScenario(powerW, data)) return freeze({ ...metadata, status: 'unknown' as const, value: null, reason: 'OUTSIDE_DECLARED_LINEAR_POWER_RANGE' });
  const value = checked(response.value * powerW, 'photocurrent', response.value > 0 && powerW > 0);
  return freeze({ ...metadata, status: 'known' as const, value, incidentPowerW: powerW, experimentalUncertainty: null });
}
export function detectorResponseTime(token: NativeDetector) { const data = detectorData(token); return freeze({ status: 'unknown', value: null, unit: 's', deviceId: data.scenario.deviceId, reason: 'VALIDATED_CIRCUIT_OR_TRANSPORT_MODEL_REQUIRED' }); }
