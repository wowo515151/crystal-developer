import { inspectJson } from '../../contracts/src/json.ts';
import { getSpectrum, type CanonicalSpectrum, type SpectralSource } from '../../spectra/src/series.ts';
export const detectorLimits = Object.freeze({ bytes: 32768, minPositive: 1e-120, maxCalculated: 1e150, minAreaM2: 1e-20, maxAreaM2: 1e4, maxPowerW: 1e6, maxFrequencyHz: 1e12 });
/** Elementary charge in C exactly, from NIST SP330 section2 (checked2026-12-01). */
export const elementaryChargeC = 1.602176634e-19;
export class DetectorError extends Error {
  readonly code: 'VALIDATION_FAILED' | 'UNSUPPORTED_CAPABILITY' | 'RESOURCE_LIMIT' | 'NUMERIC_RANGE'; readonly field: string;
  constructor(code: DetectorError['code'], field: string) { super('Native detector calculation rejected'); this.name = 'DetectorError'; this.code = code; this.field = field; }
}
export function reject(field: string, code: DetectorError['code'] = 'VALIDATION_FAILED'): never { throw new DetectorError(code, field); }
export function inspect(raw: unknown): void { inspectJson(raw, { maxBytes: detectorLimits.bytes, maxDepth: 12, maxNodes: 2048, maxArrayLength: 32, maxProperties: 32 }); }
export function object(raw: unknown, fields: readonly string[]): Record<string, unknown> { if (!raw || typeof raw !== 'object' || Array.isArray(raw)) reject('object'); const data = raw as Record<string, unknown>; if (Object.keys(data).length !== fields.length || fields.some(key => !Object.hasOwn(data, key))) reject('fields'); return data; }
export function text(raw: unknown, field: string): asserts raw is string { if (typeof raw !== 'string' || !raw.trim() || raw.length > 160) reject(field); }
export function numeric(raw: unknown, field: string, min: number = 0, max: number = detectorLimits.maxCalculated): asserts raw is number { if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < min || raw > max || raw !== 0 && Math.abs(raw) < detectorLimits.minPositive) reject(field, 'NUMERIC_RANGE'); }
export function nonzero(raw: unknown, field: string, min: number = detectorLimits.minPositive, max: number = detectorLimits.maxCalculated): asserts raw is number { numeric(raw, field, min, max); }
// The input floor is not a unit-independent floor on derived quantities (e.g. ASD squared).
export function checked(raw: number, field: string, positive = false): number { if (!Number.isFinite(raw) || raw < 0 || raw > detectorLimits.maxCalculated || positive && raw === 0) reject(field, 'NUMERIC_RANGE'); return raw; }
export function freeze<T>(raw: T): T { if (raw && typeof raw === 'object') { for (const child of Object.values(raw)) freeze(child); Object.freeze(raw); } return raw; }
export function source(raw: unknown): asserts raw is SpectralSource { const data = object(raw, ['id', 'version', 'sha256', 'origin']); text(data.id, 'source.id'); text(data.version, 'source.version'); if (typeof data.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(data.sha256) || data.origin !== 'synthetic-fixture' && data.origin !== 'declared-source') reject('source'); }
export interface FrequencyBand { readonly minHz: number; readonly maxHz: number }
export function band(raw: unknown): asserts raw is FrequencyBand { const data = object(raw, ['minHz', 'maxHz']); numeric(data.minHz, 'band.minHz', 0, detectorLimits.maxFrequencyHz); nonzero(data.maxHz, 'band.maxHz', detectorLimits.minPositive, detectorLimits.maxFrequencyHz); if (data.minHz >= data.maxHz) reject('band.order'); }
export interface DetectorScenario {
  readonly schemaVersion: 1; readonly id: string; readonly version: string; readonly deviceId: string;
  readonly area: { readonly value: number; readonly unit: 'm2' | 'cm2' } | null; readonly thicknessM: number | null;
  readonly temperatureK: number; readonly biasV: number; readonly orientation: string; readonly gain: { readonly kind: 'none'; readonly value: 1 };
  readonly responseConvention: 'external-eqe-linear-small-signal'; readonly opticalPowerRangeW: { readonly min: number; readonly max: number };
  readonly electrical: FrequencyBand & { readonly enbwHz: number | null; readonly response: 'constant-over-band-declared' | 'unverified' };
  readonly eqeBinding: { readonly spectrumId: string; readonly sourceSHA256: string; readonly deviceId: string; readonly biasV: number; readonly temperatureK: number; readonly orientation: string; readonly areaM2: number | null; readonly thicknessM: number | null };
  readonly source: SpectralSource;
}
export interface NativeDetector { readonly id: string; readonly version: string; readonly deviceId: string }
interface DetectorData { readonly scenario: DetectorScenario; readonly eqe: CanonicalSpectrum; readonly areaM2: number | null }
const issued = new WeakMap<object, DetectorData>();
export function detectorData(token: NativeDetector): DetectorData { const data = token && issued.get(token); if (!data) reject('native.detector'); return data; }
/** Validates explicit declarations, not the scientific truth of their same-device source association. */
export function prepareDetector(raw: unknown, eqeToken: CanonicalSpectrum): NativeDetector {
  inspect(raw); const eqe = getSpectrum(eqeToken), data = object(raw, ['schemaVersion', 'id', 'version', 'deviceId', 'area', 'thicknessM', 'temperatureK', 'biasV', 'orientation', 'gain', 'responseConvention', 'opticalPowerRangeW', 'electrical', 'eqeBinding', 'source']);
  if (data.schemaVersion !== 1 || data.responseConvention !== 'external-eqe-linear-small-signal') reject('scenario.profile', 'UNSUPPORTED_CAPABILITY');
  text(data.id, 'id'); text(data.version, 'version'); text(data.deviceId, 'deviceId'); text(data.orientation, 'orientation'); nonzero(data.temperatureK, 'temperatureK', 1e-6, 1e5); numeric(data.biasV, 'biasV', -1e4, 1e4); if (data.thicknessM !== null) nonzero(data.thicknessM, 'thicknessM', 1e-12, 1);
  const gain = object(data.gain, ['kind', 'value']); if (gain.kind !== 'none' || gain.value !== 1) reject('gain', 'UNSUPPORTED_CAPABILITY');
  let areaM2: number | null = null;
  if (data.area !== null) { const area = object(data.area, ['value', 'unit']); nonzero(area.value, 'area.value'); if (area.unit !== 'm2' && area.unit !== 'cm2') reject('area.unit', 'UNSUPPORTED_CAPABILITY'); areaM2 = area.value * (area.unit === 'cm2' ? 1e-4 : 1); nonzero(areaM2, 'area.profile', detectorLimits.minAreaM2, detectorLimits.maxAreaM2); }
  const power = object(data.opticalPowerRangeW, ['min', 'max']); numeric(power.min, 'opticalPower.min', 0, detectorLimits.maxPowerW); nonzero(power.max, 'opticalPower.max', detectorLimits.minPositive, detectorLimits.maxPowerW); if (power.min >= power.max) reject('opticalPower.range');
  const electrical = object(data.electrical, ['minHz', 'maxHz', 'enbwHz', 'response']); band({ minHz: electrical.minHz, maxHz: electrical.maxHz }); if (electrical.enbwHz !== null) nonzero(electrical.enbwHz, 'electrical.enbwHz', 1e-12, detectorLimits.maxFrequencyHz); if (electrical.response !== 'constant-over-band-declared' && electrical.response !== 'unverified') reject('electrical.response');
  const binding = object(data.eqeBinding, ['spectrumId', 'sourceSHA256', 'deviceId', 'biasV', 'temperatureK', 'orientation', 'areaM2', 'thicknessM']);
  if (eqe.quantity !== 'eqe' || eqe.context.collection !== 'external-qe-no-gain') reject('response.externalEQE', 'UNSUPPORTED_CAPABILITY');
  if (binding.spectrumId !== eqe.id || binding.sourceSHA256 !== eqe.source.sha256 || binding.deviceId !== data.deviceId || binding.biasV !== data.biasV || binding.temperatureK !== data.temperatureK || binding.orientation !== data.orientation || binding.areaM2 !== areaM2 || binding.thicknessM !== data.thicknessM || eqe.context.temperatureK !== data.temperatureK || eqe.context.orientation !== data.orientation) reject('response.contextBinding');
  source(data.source); const scenario = freeze(JSON.parse(JSON.stringify(raw)) as DetectorScenario), token = freeze({ id: scenario.id, version: scenario.version, deviceId: scenario.deviceId }); issued.set(token, { scenario, eqe, areaM2 }); return token;
}
export function powerWithinScenario(powerW: number, data: DetectorData): boolean { return powerW >= data.scenario.opticalPowerRangeW.min && powerW <= data.scenario.opticalPowerRangeW.max; }
