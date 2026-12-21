import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';
import { normalizeSpectrum, type SpectralInput } from '../../spectra/src/series.ts';
import { freeze, inspect, object, prepareDetector, reject, type DetectorScenario } from './context.ts';
import { detectorResponseTime, monochromaticCurrent, spectralResponsivity, type Illumination, type MonochromaticPoint } from './response.ts';
import { detectorNoise, type DetectorNoise } from './noise.ts';

export interface DeclaredDetectorStudyRequest {
  readonly schemaVersion: 1;
  readonly spectrum: SpectralInput;
  readonly scenario: DetectorScenario;
  readonly point: MonochromaticPoint;
  readonly illumination: Illumination | null;
  readonly noise: DetectorNoise | null;
}

export const declaredDetectorStudyProfile = Object.freeze({
  id: 'declared-detector-study', version: 1, scope: 'native-declared-inputs-only',
  methods: Object.freeze(['detectors.describe', 'detectors.evaluate']), maxRequestBytes: 32768,
  scientificAdmission: false, publicR1Available: false,
});

function cancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw Object.assign(new Error('Detector study cancelled.'), { code: 'CANCELLED' });
}

/** Explicit declared-input calculation. Native tokens never leave this call. */
export async function evaluateDeclaredDetectorStudy(raw: unknown, signal?: AbortSignal) {
  cancelled(signal);
  inspect(raw);
  object(raw, ['schemaVersion', 'spectrum', 'scenario', 'point', 'illumination', 'noise']);
  const input = JSON.parse(JSON.stringify(raw)) as DeclaredDetectorStudyRequest;
  if (input.schemaVersion !== 1) reject('study.version', 'UNSUPPORTED_CAPABILITY');
  const spectrum = normalizeSpectrum(input.spectrum);
  const detector = prepareDetector(input.scenario, spectrum);
  const response = spectralResponsivity(detector, input.point);
  const current = input.illumination === null
    ? { status: 'unknown' as const, value: null, unit: 'A', reason: 'ILLUMINATION_UNKNOWN' }
    : monochromaticCurrent(detector, { point: input.point, illumination: input.illumination });
  const noise = input.noise === null
    ? { status: 'unknown' as const, reason: 'NOISE_INPUT_UNKNOWN', spectral: null,
      rms: { status: 'unknown' as const, reason: 'NOISE_INPUT_UNKNOWN' },
      detectivity: { status: 'unknown' as const, reason: 'NOISE_INPUT_UNKNOWN' } }
    : detectorNoise(detector, { point: input.point, noise: input.noise });
  const result = { response, current, noise, responseTime: detectorResponseTime(detector),
    evidence: 'derived-from-unverified-declarations', scientificAdmission: false,
    sourceAssociation: 'caller-declared-not-verified' };
  const inputSHA256 = await sha256Text(canonical(input));
  const body = { schemaVersion: 1 as const, method: 'declared-detector-study-v1', inputSHA256, result };
  inspectJson(body, { maxBytes: 262144, maxDepth: 24, maxNodes: 8192 });
  const resultSHA256 = await sha256Text(canonical(body));
  cancelled(signal);
  return freeze({ ...body, input, resultSHA256 });
}
