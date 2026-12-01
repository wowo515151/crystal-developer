import { normalizeSpectrum, sampleSpectrum, type SpectralSource } from '../../packages/spectra/src/series.ts';
import { convertAxisPoint } from '../../packages/spectra/src/constants.ts';
import { prepareDetector, type DetectorScenario } from '../../packages/detectors/src/context.ts';
import { spectralResponsivity, detectorResponseTime } from '../../packages/detectors/src/response.ts';
import { detectorNoise } from '../../packages/detectors/src/noise.ts';

type Observe = (name: string, work: () => void | Promise<void>) => Promise<void>;
interface Reference { state: 'proposed-not-adopted'; sourceSHA256: string; facts: { biasV: number; pairs: { wavelengthNm: number; eqePercent: number; responsivityAW: number }[];
  unmatchedNoiseBiasV: number; reportedElectricalBandwidthHz: number; enbwHz: null; temperatureK: null; orientation: null; experimentalUncertainty: null };
  oracles: { schema: number; precision: number; displayToleranceAW: string; arithmeticRelativeTolerance: string;
    rows: { wavelengthNm: string; eqePercent: string; reportedResponsivityAW: string; calculatedResponsivityAW: string; absoluteDisplayDifferenceAW: string }[] } }
function assert(value: unknown): asserts value { if (!value) throw Object.assign(new Error(), { code: 'DETECTOR_REFERENCE_ASSERTION' }); }
function rejected(work: () => unknown, field: string): void {
  let caught = false; try { work(); } catch (error) { caught = true; assert(error && typeof error === 'object' && 'field' in error && error.field === field); } assert(caught);
}
/** Only reported knots are sampled. Required scenario declarations below are explicitly
 * software-only assumptions, never claims about the source device's missing context.
 */
export async function runDetectorReferenceChecks(raw: unknown, test: Observe) {
  const reference = raw as Reference;
  assert(reference.state === 'proposed-not-adopted' && /^[a-f0-9]{64}$/.test(reference.sourceSHA256));
  const facts = reference.facts, oracles = reference.oracles;
  assert(facts.pairs.length === 2 && facts.biasV === -2 && facts.unmatchedNoiseBiasV === -1);
  assert(oracles.schema === 1 && oracles.precision === 50 && oracles.rows.length === 2);
  assert(oracles.displayToleranceAW === '0.005' && oracles.arithmeticRelativeTolerance === '2e-12');
  const source: SpectralSource = { id: 'source:liu-natcommun-2023-40620-response-reference', version: 'proposal-1', sha256: reference.sourceSHA256, origin: 'declared-source' };
  const input = { schemaVersion: 1 as const, id: 'eqe:liu-2023-two-reported-knots', quantity: 'eqe' as const, axis: 'nm' as const,
    wavelength: 'vacuum' as const, unit: '1', samples: facts.pairs.map(row => ({ x: row.wavelengthNm, y: row.eqePercent / 100 })),
    interpolation: { kind: 'none' as const, maxGap: null }, context: { temperatureK: null, orientation: null, collection: 'external-qe-no-gain' as const,
      subGap: 'as-sampled-no-extension' as const }, source };
  const unresolved = normalizeSpectrum(input);
  // These declarations exercise the existing formula. They are not reported conditions.
  const temperatureK = 300, orientation = 'software-only declared orientation; not source-measured';
  const eqe = normalizeSpectrum({ ...input, context: { ...input.context, temperatureK, orientation } });
  const scenario: DetectorScenario = { schemaVersion: 1, id: 'scenario:conditional-literature-response-arithmetic', version: '1',
    deviceId: 'device:source-response-association-proposed', area: null, thicknessM: null, temperatureK, biasV: -2, orientation,
    gain: { kind: 'none', value: 1 }, responseConvention: 'external-eqe-linear-small-signal',
    opticalPowerRangeW: { min: 0, max: 1 }, electrical: { minHz: 0, maxHz: 1, enbwHz: null, response: 'unverified' },
    eqeBinding: { spectrumId: eqe.id, sourceSHA256: source.sha256, deviceId: 'device:source-response-association-proposed', biasV: -2,
      temperatureK, orientation, areaM2: null, thicknessM: null }, source };
  const token = prepareDetector(scenario, eqe);
  await test('reported response tuples remain same bias and missing context is explicit', () => {
    assert(JSON.stringify(facts.pairs) === JSON.stringify([{ wavelengthNm: 620, eqePercent: 76.6, responsivityAW: 0.38 }, { wavelengthNm: 970, eqePercent: 43.4, responsivityAW: 0.34 }]));
    assert(facts.temperatureK === null && facts.orientation === null && facts.enbwHz === null && facts.experimentalUncertainty === null);
    assert(facts.reportedElectricalBandwidthHz === 0.5 && scenario.electrical.enbwHz === null);
  });
  await test('unfilled primary temperature and orientation do not become native known response', () => {
    const result = sampleSpectrum(unresolved, { axis: 'nm', x: 620 }); assert(result.status === 'unknown' && result.reason === 'ORIENTATION_UNKNOWN');
    rejected(() => prepareDetector({ ...scenario, temperatureK: null }, unresolved), 'temperatureK');
  });
  await test('actual native conditional responsivity matches two independent fifty digit Decimal values', () => {
    for (const [index, row] of facts.pairs.entries()) {
      const oracle = oracles.rows[index]; assert(Number(oracle.wavelengthNm) === row.wavelengthNm && Number(oracle.eqePercent) === row.eqePercent);
      const result = spectralResponsivity(token, { axis: 'nm', x: row.wavelengthNm }); assert(result.status === 'known');
      const expected = Number(oracle.calculatedResponsivityAW); assert(Math.abs(result.value - expected) <= expected * 2e-12);
      assert(result.experimentalUncertainty === null && result.numericalErrorBound === null && result.evidence === 'derived-from-declared-inputs-unverified');
    }
  });
  await test('display precision comparison is distinct from unknown experimental uncertainty', () => {
    for (const [index, row] of facts.pairs.entries()) {
      const result = spectralResponsivity(token, { axis: 'nm', x: row.wavelengthNm }); assert(result.status === 'known');
      assert(Number(oracles.rows[index].reportedResponsivityAW) === row.responsivityAW && Math.abs(result.value - row.responsivityAW) < 0.005);
      assert(Number(oracles.rows[index].absoluteDisplayDifferenceAW) < 0.005 && result.experimentalUncertainty === null);
    }
  });
  await test('native reciprocal axis conversion preserves the reported knots without a density Jacobian', () => {
    for (const row of facts.pairs) {
      const result = spectralResponsivity(token, { axis: 'eV', x: convertAxisPoint(row.wavelengthNm, 'nm', 'eV') });
      assert(result.status === 'known' && Math.abs(result.eqe - row.eqePercent / 100) < 1e-15);
      assert(Math.abs(result.value - Number(oracles.rows.find(item => Number(item.wavelengthNm) === row.wavelengthNm)!.calculatedResponsivityAW)) < 1e-12);
    }
  });
  await test('two reported points grant neither interpolation nor extrapolation', () => {
    const interior = spectralResponsivity(token, { axis: 'nm', x: 800 }), exterior = spectralResponsivity(token, { axis: 'nm', x: 500 });
    assert(interior.status === 'unknown' && interior.reason === 'INTERPOLATION_UNAVAILABLE');
    assert(exterior.status === 'unknown' && exterior.reason === 'OUTSIDE_COVERAGE');
  });
  await test('minus one volt noise cannot be joined to minus two volt response and speed abstains', () => {
    rejected(() => detectorNoise(token, { point: { axis: 'nm', x: 620 }, noise: { kind: 'measured-asd',
      context: { deviceId: scenario.deviceId, biasV: -1, temperatureK, areaM2: null, opticalPowerW: 0, source },
      densityConvention: 'one-sided-amplitude', unit: 'A/sqrt(Hz)', value: null, frequencyHz: 1,
      included: 'detector-and-readout', flatBand: null } }), 'noise.deviceContext');
    assert(detectorResponseTime(token).status === 'unknown');
  });
  await test('actual native provenance remains pinned and serialized calculation tokens cannot grant authority', () => {
    const result = spectralResponsivity(token, { axis: 'nm', x: 620 }); assert(result.eqeSource.sha256 === source.sha256 && result.biasV === -2 && Object.isFrozen(result));
    rejected(() => spectralResponsivity({ ...token }, { axis: 'nm', x: 620 }), 'native.detector');
    const wrongHash = (source.sha256[0] === 'a' ? 'b' : 'a') + source.sha256.slice(1);
    rejected(() => prepareDetector({ ...scenario, eqeBinding: { ...scenario.eqeBinding, sourceSHA256: wrongHash } }, eqe), 'response.contextBinding');
  });
  return { scope: 'conditional-native-response-only-no-source-adoption-or-complete-detector-benchmark',
    softwareOnlyDeclarations: { temperatureK, orientation, noGainProfile: true, vacuumAxisConvention: true,
      opticalPowerRangeW: scenario.opticalPowerRangeW, electricalBandHz: { min: 0, max: 1 },
      electricalResponse: 'unverified', areaM2: null, thicknessM: null, enbwHz: null },
    comparisons: facts.pairs.map(row => {
      const result = spectralResponsivity(token, { axis: 'nm', x: row.wavelengthNm }); assert(result.status === 'known');
      return { wavelengthNm: row.wavelengthNm, nativeCalculatedResponsivityAW: result.value,
        reportedResponsivityAW: row.responsivityAW, absoluteDifferenceAW: Math.abs(result.value - row.responsivityAW),
        displayToleranceAW: 0.005, displayComparisonMet: Math.abs(result.value - row.responsivityAW) < 0.005,
        experimentalUncertainty: null, sourceSHA256: result.eqeSource.sha256 };
    }),
    noiseBenchmark: { state: 'unknown', reason: 'minus-one-volt-noise-is-not-context-matched-to-minus-two-volt-response; ASD-convention-and-ENBW-unresolved' } };
}
