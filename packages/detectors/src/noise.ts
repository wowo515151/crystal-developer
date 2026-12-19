import type { SpectralSource } from '../../spectra/src/series.ts';
import { band, checked, detectorData, detectorLimits, elementaryChargeC, freeze, inspect, nonzero, numeric, object, powerWithinScenario, reject, source, type FrequencyBand, type NativeDetector } from './context.ts';
import { spectralResponsivity, type MonochromaticPoint } from './response.ts';
/** k exact in SI, verified against NIST SP330 section2 on2026-12-01. */
export const boltzmannJK = 1.380649e-23;
export interface NoiseContext { readonly deviceId: string; readonly biasV: number; readonly temperatureK: number; readonly areaM2: number | null; readonly opticalPowerW: number; readonly source: SpectralSource }
export type DetectorNoise = {
  readonly kind: 'measured-asd'; readonly context: NoiseContext; readonly densityConvention: 'one-sided-amplitude'; readonly unit: 'A/sqrt(Hz)'; readonly value: number | null; readonly frequencyHz: number;
  readonly included: 'detector-only' | 'detector-and-readout'; readonly flatBand: FrequencyBand | null;
} | {
  /** Engineering reference transfer, never a measured current ASD. Reference response is
   * supplied at the reference wavelength; wavelength-independent current noise is conditional. */
  readonly kind: 'reference-nep'; readonly context: NoiseContext; readonly densityConvention: 'one-sided-amplitude';
  readonly reference: { readonly nep: number | null; readonly unit: 'W/sqrt(Hz)'; readonly responsivityAW: number | null; readonly wavelengthNm: number };
  readonly transfer: 'wavelength-independent-current-noise-declared' | null; readonly flatBand: FrequencyBand | null;
} | {
  readonly kind: 'white-components'; readonly context: NoiseContext; readonly densityConvention: 'one-sided-amplitude'; readonly band: FrequencyBand;
  readonly independence: 'uncorrelated-declared' | null; readonly stationarity: 'white-over-declared-band' | null;
  readonly darkCurrentA: number | null; readonly shuntResistanceOhm: number | null; readonly backgroundCurrentA: number | null;
  readonly signalShot: 'include-operating-point' | 'exclude-dark-nep' | null; readonly shotExcessFactor: number | null;
  readonly excessASD: number | null; readonly readoutASD: number | null; readonly componentUnit: 'A/sqrt(Hz)';
};
/** One-sided PSD: shot=2*q*I*F and Johnson=4*k*T/R; independent variances add.
 * NEP spectral=ASD/Rlambda; RMS=ASD*sqrt(ENBW) ONLY for declared white band coverage.
 * Dstar=sqrt(area[cm2])/NEP_spectral, in cm sqrt(Hz)/W (Jones).
 * Verified2026-12-01 against Hamamatsu Si photodiodes section2-4 and WITS guide.
 * https://www.hamamatsu.com/content/dam/hamamatsu-photonics/sites/documents/99_SALES_LIBRARY/ssd/si_pd_kspd9001e.pdf
 * https://hub.hamamatsu.com/us/en/technical-notes/detector-selection/the-wits-guide-to-selecting-a-photodetector.html
 */
export function detectorNoise(token: NativeDetector, request: { readonly point: MonochromaticPoint; readonly noise: DetectorNoise }) {
  const data = detectorData(token); inspect(request); object(request, ['point', 'noise']); const raw = request.noise;
  if (!raw || typeof raw !== 'object') reject('noise');
  if (raw.kind === 'measured-asd') object(raw, ['kind', 'context', 'densityConvention', 'unit', 'value', 'frequencyHz', 'included', 'flatBand']);
  else if (raw.kind === 'reference-nep') object(raw, ['kind', 'context', 'densityConvention', 'reference', 'transfer', 'flatBand']);
  else if (raw.kind === 'white-components') object(raw, ['kind', 'context', 'densityConvention', 'band', 'independence', 'stationarity', 'darkCurrentA', 'shuntResistanceOhm', 'backgroundCurrentA', 'signalShot', 'shotExcessFactor', 'excessASD', 'readoutASD', 'componentUnit']);
  else reject('noise.kind', 'UNSUPPORTED_CAPABILITY');
  if (raw.densityConvention !== 'one-sided-amplitude') reject('noise.densityConvention', 'UNSUPPORTED_CAPABILITY');
  const ctx = object(raw.context, ['deviceId', 'biasV', 'temperatureK', 'areaM2', 'opticalPowerW', 'source']); source(ctx.source); numeric(ctx.opticalPowerW, 'noise.opticalPowerW', 0, detectorLimits.maxPowerW);
  if (ctx.deviceId !== data.scenario.deviceId || ctx.biasV !== data.scenario.biasV || ctx.temperatureK !== data.scenario.temperatureK || ctx.areaM2 !== data.areaM2) reject('noise.deviceContext');
  const response = spectralResponsivity(token, request.point), reasons: string[] = [], components: { id: string; psdA2PerHz: number }[] = [];
  // Establish applicability before deriving any component values. The raw
  // declarations remain available in noiseInputs even when the model abstains.
  if (!powerWithinScenario(ctx.opticalPowerW as number, data)) reasons.push('NOISE_BASELINE_OUTSIDE_LINEAR_POWER_RANGE');
  if (data.scenario.electrical.response === 'unverified') reasons.push('FREQUENCY_RESPONSE_UNKNOWN');
  if (response.status === 'unknown') reasons.push(response.reason);
  let asd: number | null = null, flatBand: FrequencyBand | null = null;
  if (raw.kind === 'measured-asd') {
    if (raw.unit !== 'A/sqrt(Hz)' || raw.included !== 'detector-only' && raw.included !== 'detector-and-readout') reject('noise.measuredConvention', 'UNSUPPORTED_CAPABILITY'); nonzero(raw.frequencyHz, 'noise.frequencyHz', 1e-12, detectorLimits.maxFrequencyHz);
    if (raw.value !== null) numeric(raw.value, 'noise.measuredASD', 0, 1e6);
    if (raw.flatBand !== null) { band(raw.flatBand); if (raw.frequencyHz < raw.flatBand.minHz || raw.frequencyHz > raw.flatBand.maxHz) reject('noise.measurementFrequency'); flatBand = raw.flatBand; }
    if (raw.frequencyHz < data.scenario.electrical.minHz || raw.frequencyHz > data.scenario.electrical.maxHz) reject('noise.frequencyContext');
    if (raw.value === null) reasons.push('MEASURED_NOISE_UNKNOWN'); else if (raw.value === 0) reasons.push('ZERO_NOISE_NOT_A_FINITE_SENSITIVITY'); else asd = raw.value;
  } else if (raw.kind === 'reference-nep') {
    object(raw.reference, ['nep', 'unit', 'responsivityAW', 'wavelengthNm']);
    if (raw.reference.unit !== 'W/sqrt(Hz)' || raw.transfer !== null && raw.transfer !== 'wavelength-independent-current-noise-declared') reject('noise.referenceConvention', 'UNSUPPORTED_CAPABILITY');
    nonzero(raw.reference.wavelengthNm, 'noise.referenceWavelengthNm', 1e-3, 1e7);
    if (raw.reference.nep === null) reasons.push('REFERENCE_NEP_UNKNOWN'); else nonzero(raw.reference.nep, 'noise.referenceNEP', detectorLimits.minPositive, 1e6);
    if (raw.reference.responsivityAW === null) reasons.push('REFERENCE_RESPONSIVITY_UNKNOWN'); else nonzero(raw.reference.responsivityAW, 'noise.referenceResponsivity', detectorLimits.minPositive, 1e6);
    if (raw.transfer === null) reasons.push('CURRENT_NOISE_TRANSFER_UNKNOWN');
    const referenceResponse = spectralResponsivity(token, { axis: 'nm', x: raw.reference.wavelengthNm });
    if (referenceResponse.status !== 'known' || referenceResponse.value === 0) reasons.push('REFERENCE_RESPONSE_UNAVAILABLE');
    else if (raw.reference.responsivityAW !== null && Math.abs(raw.reference.responsivityAW - referenceResponse.value) > referenceResponse.value * 2e-12) reject('noise.referenceResponsivityContext');
    if (ctx.opticalPowerW !== 0) reject('noise.referenceDarkBaseline');
    if (raw.flatBand !== null) { band(raw.flatBand); flatBand = raw.flatBand; }
    if (!reasons.length) asd = checked(raw.reference.nep! * raw.reference.responsivityAW!, 'noise.referenceDerivedASD', true);
  } else {
    band(raw.band); flatBand = raw.band;
    if (raw.componentUnit !== 'A/sqrt(Hz)' || raw.independence !== null && raw.independence !== 'uncorrelated-declared' || raw.stationarity !== null && raw.stationarity !== 'white-over-declared-band') reject('noise.componentConvention', 'UNSUPPORTED_CAPABILITY');
    if (raw.independence === null) reasons.push('COVARIANCE_ASSUMPTION_UNKNOWN'); if (raw.stationarity === null) reasons.push('STATIONARITY_UNKNOWN');
    const parameters = [['darkCurrentA', raw.darkCurrentA, 0, 1e6], ['shuntResistanceOhm', raw.shuntResistanceOhm, 1e-6, 1e24], ['backgroundCurrentA', raw.backgroundCurrentA, 0, 1e6], ['shotExcessFactor', raw.shotExcessFactor, 1, 1e6], ['excessASD', raw.excessASD, 0, 1e6], ['readoutASD', raw.readoutASD, 0, 1e6]] as const;
    for (const [name, value, min, max] of parameters) { if (value === null) reasons.push(`MISSING_${name}`); else numeric(value, `noise.${name}`, min, max); }
    if (raw.signalShot === null) reasons.push('SIGNAL_SHOT_CONVENTION_UNKNOWN'); else if (raw.signalShot !== 'include-operating-point' && raw.signalShot !== 'exclude-dark-nep') reject('noise.signalShot', 'UNSUPPORTED_CAPABILITY');
    if (raw.signalShot === 'exclude-dark-nep' && ctx.opticalPowerW !== 0) reject('noise.darkBaseline');
    if (raw.band.minHz > data.scenario.electrical.minHz || raw.band.maxHz < data.scenario.electrical.maxHz) reasons.push('WHITE_MODEL_BAND_INSUFFICIENT');
    if (!reasons.length && response.status === 'known') {
      const signal = raw.signalShot === 'include-operating-point' ? checked(response.value * (ctx.opticalPowerW as number), 'noise.signalCurrent', response.value > 0 && (ctx.opticalPowerW as number) > 0) : 0;
      components.push({ id: 'dark-shot', psdA2PerHz: checked(2 * elementaryChargeC * raw.darkCurrentA! * raw.shotExcessFactor!, 'noise.darkShot', raw.darkCurrentA! > 0) },
        { id: 'signal-shot', psdA2PerHz: checked(2 * elementaryChargeC * signal * raw.shotExcessFactor!, 'noise.signalShot', signal > 0) },
        { id: 'background-shot', psdA2PerHz: checked(2 * elementaryChargeC * raw.backgroundCurrentA! * raw.shotExcessFactor!, 'noise.backgroundShot', raw.backgroundCurrentA! > 0) },
        { id: 'shunt-johnson', psdA2PerHz: checked(4 * boltzmannJK * data.scenario.temperatureK / raw.shuntResistanceOhm!, 'noise.johnson', true) },
        { id: 'excess', psdA2PerHz: checked(raw.excessASD! ** 2, 'noise.excessVariance', raw.excessASD! > 0) }, { id: 'readout', psdA2PerHz: checked(raw.readoutASD! ** 2, 'noise.readoutVariance', raw.readoutASD! > 0) });
      asd = checked(Math.sqrt(components.reduce((sum, part) => checked(sum + part.psdA2PerHz, 'noise.varianceSum'), 0)), 'noise.asd', true);
    }
  }
  // Zero responsivity prevents input-referred sensitivity, while a valid
  // white model can still describe its output-current noise components.
  if (response.status === 'known' && response.value === 0) reasons.push('ZERO_RESPONSIVITY');
  const noiseInputs = JSON.parse(JSON.stringify(raw)) as DetectorNoise;
  const metadata = { method: 'one-sided-detector-noise-v1', response, deviceId: data.scenario.deviceId, context: noiseInputs.context, inputKind: raw.kind, noiseInputs, source: noiseInputs.context.source, convention: 'one-sided-current-amplitude-spectral-density', components, evidence: raw.kind === 'measured-asd' ? 'derived-from-declared-measurement-unverified' : raw.kind === 'reference-nep' ? 'derived-from-engineering-reference-nep-unverified' : 'declared-white-independent-component-model-unverified', areaM2: data.areaM2, responseTime: { status: 'unknown', value: null, unit: 's', reason: 'VALIDATED_CIRCUIT_OR_TRANSPORT_MODEL_REQUIRED' }, experimentalUncertainty: null };
  if (reasons.length || asd === null || response.status !== 'known') return freeze({ ...metadata, status: 'unknown' as const, reasons, spectral: null, rms: { status: 'unknown', reason: 'SPECTRAL_NOISE_UNAVAILABLE', currentA: null, equivalentPowerW: null }, detectivity: { status: 'unknown', reason: 'SPECTRAL_NOISE_UNAVAILABLE', value: null, unit: 'cm*sqrt(Hz)/W' } });
  const nep = checked(asd / response.value, 'noise.nep', true), spectral = { currentASD: asd, currentUnit: 'A/sqrt(Hz)', nep, nepUnit: 'W/sqrt(Hz)', frequencyHz: raw.kind === 'measured-asd' ? raw.frequencyHz : null, applicability: !flatBand && raw.kind === 'measured-asd' ? 'single-frequency-only' : !flatBand && raw.kind === 'reference-nep' ? 'reference-frequency-unspecified' : 'declared-white-band' };
  const electrical = data.scenario.electrical, rmsReason = electrical.enbwHz === null ? 'ENBW_UNKNOWN' : electrical.response !== 'constant-over-band-declared' ? 'FREQUENCY_RESPONSE_UNKNOWN' : !flatBand || flatBand.minHz > electrical.minHz || flatBand.maxHz < electrical.maxHz || electrical.enbwHz > electrical.maxHz - electrical.minHz ? 'WHITE_BAND_COVERAGE_INSUFFICIENT' : null;
  const rms = rmsReason ? { status: 'unknown', reason: rmsReason, currentA: null, equivalentPowerW: null } : { status: 'known', reason: null, currentA: checked(asd * Math.sqrt(electrical.enbwHz!), 'noise.rms', true), equivalentPowerW: checked(nep * Math.sqrt(electrical.enbwHz!), 'noise.rmsPower', true) };
  const detectivity = data.areaM2 === null ? { status: 'unknown', reason: 'ACTIVE_AREA_UNKNOWN', value: null, unit: 'cm*sqrt(Hz)/W' } : { status: 'known', reason: null, value: checked(Math.sqrt(data.areaM2 * 1e4) / nep, 'noise.detectivity', true), unit: 'cm*sqrt(Hz)/W' };
  return freeze({ ...metadata, status: 'known' as const, reasons: [], spectral, rms, detectivity, areaCm2: data.areaM2 === null ? null : data.areaM2 * 1e4 });
}
