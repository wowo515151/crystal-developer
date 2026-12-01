import { normalizeSpectrum, type SpectralSource } from '../../packages/spectra/src/series.ts';
import { prepareDetector, type DetectorScenario } from '../../packages/detectors/src/context.ts';
import { detectorNoise, type DetectorNoise } from '../../packages/detectors/src/noise.ts';
import { detectorResponseTime, monochromaticCurrent } from '../../packages/detectors/src/response.ts';
import { assert, near, rejects, type Observe } from './fixtures.ts';

interface NoiseReference {
  state: string;
  facts: { guide: { peakWavelengthNm: string; peakNEPWPerSqrtHz: string; peakResponsivityAW: string; exampleWavelengthNm: string; exampleResponsivityAW: string; displayedNEPWPerSqrtHz: string; detectionBandwidthHz: string; displayedPowerW: string; rectangleSidesMm: string[]; signalPhotonShotNoise: string }; datasheet: { effectiveAreaMm2: string; cutoffFrequencyHz: string; cutoffConvention: string } };
  unknowns: Record<string, null>;
  softwareAssumptions: { biasV: string; temperatureK: string; orientation: string; enbwHz: string; electricalBandHz: string[]; linearPowerRangeW: string[]; experimentalAdmission: boolean };
}
interface NoiseOracle { schema: number; arithmeticRelativeTolerance: string; nepDisplayAbsoluteToleranceWPerSqrtHz: string; powerDisplayAbsoluteToleranceW: string; values: Record<string, string> }

/** Tests the native API using conditional software declarations, never a measured EQE
 * curve or measured ASD. The independently derived EQE knots merely adapt reported R. */
export async function runNoiseReferenceChecks(raw: unknown, oracleRaw: unknown, hash: string, test: Observe) {
  const reference = raw as NoiseReference, oracle = oracleRaw as NoiseOracle;
  assert(reference.state === 'worked-engineering-reference-not-adopted' && /^[a-f0-9]{64}$/.test(hash));
  assert(oracle.schema === 1 && oracle.arithmeticRelativeTolerance === '2e-12');
  const facts = reference.facts.guide, assumptions = reference.softwareAssumptions;
  const source: SpectralSource = { id: 'source:hamamatsu-s1223-worked-noise-facts', version: '1-fact-record-not-source-bytes', sha256: hash, origin: 'declared-source' };
  const eqeSource: SpectralSource = { ...source, id: 'source:conditional-eqe-adapter-from-guide-responsivity' };
  const eqe = normalizeSpectrum({ schemaVersion: 1, id: 'eqe:conditional-s1223-two-reported-response-knots', quantity: 'eqe', axis: 'nm', wavelength: 'vacuum', unit: '1',
    samples: [{ x: Number(facts.exampleWavelengthNm), y: Number(oracle.values.eqe600Nm) }, { x: Number(facts.peakWavelengthNm), y: Number(oracle.values.eqe960Nm) }],
    interpolation: { kind: 'none', maxGap: null }, context: { temperatureK: Number(assumptions.temperatureK), orientation: assumptions.orientation, collection: 'external-qe-no-gain', subGap: 'as-sampled-no-extension' }, source: eqeSource });
  function fixture(changes: Partial<DetectorScenario> = {}) {
    const scenario: DetectorScenario = { schemaVersion: 1, id: 'scenario:conditional-s1223-engineering-example', version: '1', deviceId: 'device:s1223-unadopted-engineering-example', area: null, thicknessM: null,
      temperatureK: Number(assumptions.temperatureK), biasV: Number(assumptions.biasV), orientation: assumptions.orientation, gain: { kind: 'none', value: 1 }, responseConvention: 'external-eqe-linear-small-signal',
      opticalPowerRangeW: { min: Number(assumptions.linearPowerRangeW[0]), max: Number(assumptions.linearPowerRangeW[1]) },
      electrical: { minHz: Number(assumptions.electricalBandHz[0]), maxHz: Number(assumptions.electricalBandHz[1]), enbwHz: Number(assumptions.enbwHz), response: 'constant-over-band-declared' }, source,
      eqeBinding: { spectrumId: eqe.id, sourceSHA256: eqeSource.sha256, deviceId: 'device:s1223-unadopted-engineering-example', biasV: Number(assumptions.biasV), temperatureK: Number(assumptions.temperatureK), orientation: assumptions.orientation, areaM2: null, thicknessM: null }, ...changes };
    const areaM2 = scenario.area === null ? null : scenario.area.value * (scenario.area.unit === 'cm2' ? 1e-4 : 1);
    const boundScenario = { ...scenario, eqeBinding: { ...scenario.eqeBinding, areaM2 } };
    const detector = prepareDetector(boundScenario, eqe);
    const noise: Extract<DetectorNoise, { kind: 'reference-nep' }> = { kind: 'reference-nep', context: { deviceId: scenario.deviceId, biasV: scenario.biasV, temperatureK: scenario.temperatureK, areaM2, opticalPowerW: 0, source }, densityConvention: 'one-sided-amplitude',
      reference: { nep: Number(facts.peakNEPWPerSqrtHz), unit: 'W/sqrt(Hz)', responsivityAW: Number(facts.peakResponsivityAW), wavelengthNm: Number(facts.peakWavelengthNm) },
      transfer: 'wavelength-independent-current-noise-declared', flatBand: { minHz: 0, maxHz: Number(facts.detectionBandwidthHz) } };
    return { scenario: boundScenario, detector, noise };
  }
  const point = { axis: 'nm' as const, x: Number(facts.exampleWavelengthNm) };
  await test('manufacturer noise facts retain units assumptions and unresolved source conditions', () => {
    assert(JSON.stringify(facts) === JSON.stringify({ peakWavelengthNm: '960', peakNEPWPerSqrtHz: '9.4e-15', peakResponsivityAW: '0.6', exampleWavelengthNm: '600', exampleResponsivityAW: '0.4', displayedNEPWPerSqrtHz: '14e-15', detectionBandwidthHz: '100000', displayedPowerW: '4.4e-12', rectangleSidesMm: ['2.4', '2.8'], signalPhotonShotNoise: 'excluded-by-worked-example' }));
    assert(Object.keys(reference.unknowns).length === 9 && Object.values(reference.unknowns).every(value => value === null) && !assumptions.experimentalAdmission);
  });
  await test('native reference NEP transfer matches independent exact Decimal spectral and RMS values', () => {
    const f = fixture(), result = detectorNoise(f.detector, { point, noise: f.noise });
    assert(result.status === 'known' && result.spectral && result.rms.status === 'known' && result.rms.currentA !== null && result.rms.equivalentPowerW !== null);
    near(result.response.value!, Number(facts.exampleResponsivityAW));
    near(result.spectral.currentASD, Number(oracle.values.equivalentCurrentASD)); near(result.spectral.nep, Number(oracle.values.exactTransferredNEP));
    near(result.rms.currentA, Number(oracle.values.exactRMSCurrent)); near(result.rms.equivalentPowerW, Number(oracle.values.exactRMSPower));
    assert(result.spectral.currentUnit === 'A/sqrt(Hz)' && result.spectral.nepUnit === 'W/sqrt(Hz)' && result.spectral.frequencyHz === null);
    assert(result.evidence === 'derived-from-engineering-reference-nep-unverified' && result.inputKind === 'reference-nep' && result.components.length === 0 && result.experimentalUncertainty === null);
  });
  await test('published intermediate rounding is separate from exact arithmetic and physical uncertainty', () => {
    assert(oracle.nepDisplayAbsoluteToleranceWPerSqrtHz === '0.5e-15' && oracle.powerDisplayAbsoluteToleranceW === '0.05e-12');
    assert(Math.abs(Number(oracle.values.exactTransferredNEP) - Number(facts.displayedNEPWPerSqrtHz)) < Number(oracle.nepDisplayAbsoluteToleranceWPerSqrtHz));
    assert(Number(oracle.values.powerDisplayDifferenceAfterIntermediateRounding) < Number(oracle.powerDisplayAbsoluteToleranceW));
    // Rounding 1.41e-14 at the intermediate stage changes the final two-digit result.
    // The exact chain rounds to 4.5e-12, while the article's intermediate yields 4.4e-12.
    assert(Number(oracle.values.powerDisplayDifferenceWithoutIntermediateRounding) > Number(oracle.powerDisplayAbsoluteToleranceW));
    const publishedChain = Number(facts.displayedNEPWPerSqrtHz) * Math.sqrt(Number(facts.detectionBandwidthHz));
    near(publishedChain, Number(oracle.values.publishedIntermediateRMSPower));
    assert(Math.abs(publishedChain - Number(facts.displayedPowerW)) < Number(oracle.powerDisplayAbsoluteToleranceW));
  });
  await test('area discrepancy keeps native detectivity irradiance and speed unavailable', () => {
    assert(Number(oracle.values.guideRectangleAreaM2) !== Number(oracle.values.datasheetEffectiveAreaM2));
    assert(reference.facts.datasheet.effectiveAreaMm2 === '6.6');
    const f = fixture(), result = detectorNoise(f.detector, { point, noise: f.noise });
    assert(result.status === 'known' && result.detectivity.status === 'unknown' && result.detectivity.reason === 'ACTIVE_AREA_UNKNOWN' && result.detectivity.value === null);
    const current = monochromaticCurrent(f.detector, { point, illumination: { kind: 'irradiance', value: 1e-6, unit: 'W/m2', coupling: 'uniform-over-active-area' } });
    assert(current.status === 'unknown' && current.reason === 'ACTIVE_AREA_UNKNOWN');
    assert(result.responseTime.status === 'unknown' && detectorResponseTime(f.detector).status === 'unknown');
  });
  await test('explicit conditional area controls exercise native Jones square centimetre convention', () => {
    for (const [area, key] of [[{ value: 1, unit: 'cm2' as const }, 'conditionalJonesOneCm2'], [{ value: 1e-4, unit: 'm2' as const }, 'conditionalJonesOneCm2'], [{ value: 0.25, unit: 'cm2' as const }, 'conditionalJonesQuarterCm2']] as const) {
      const f = fixture({ area }), result = detectorNoise(f.detector, { point, noise: f.noise });
      assert(result.status === 'known' && result.detectivity.status === 'known' && result.detectivity.value !== null && result.detectivity.unit === 'cm*sqrt(Hz)/W'); near(result.detectivity.value, Number(oracle.values[key]));
    }
  });
  await test('reference flat band and ENBW declarations cannot be inferred from cutoff frequency', () => {
    assert(reference.facts.datasheet.cutoffFrequencyHz === '30000000' && reference.facts.datasheet.cutoffConvention === 'minus-3dB-not-ENBW' && reference.unknowns.sourceENBWHz === null);
    for (const changes of [{ enbwHz: null }, { enbwHz: 30000000 }, { response: 'unverified' as const }]) {
      const f = fixture({ electrical: { minHz: 0, maxHz: 100000, enbwHz: 100000, response: 'constant-over-band-declared', ...changes } }), result = detectorNoise(f.detector, { point, noise: f.noise });
      assert(result.rms.status === 'unknown' && result.rms.currentA === null);
    }
    const f = fixture();
    for (const flatBand of [null, { minHz: 1, maxHz: 100000 }, { minHz: 0, maxHz: 99999 }]) {
      const result = detectorNoise(f.detector, { point, noise: { ...f.noise, flatBand } }); assert(result.status === 'known' && result.rms.status === 'unknown');
      if (flatBand === null) assert(result.spectral?.applicability === 'reference-frequency-unspecified');
    }
  });
  await test('missing reference NEP responsivity or current noise transfer cannot yield favorable noise', () => {
    const f = fixture();
    for (const noise of [{ ...f.noise, reference: { ...f.noise.reference, nep: null } }, { ...f.noise, reference: { ...f.noise.reference, responsivityAW: null } }, { ...f.noise, transfer: null }]) {
      const result = detectorNoise(f.detector, { point, noise }); assert(result.status === 'unknown' && result.spectral === null && result.detectivity.value === null && result.reasons.length > 0);
    }
  });
  await test('reference branch rejects forged units conventions zeros context and extra measurement claims', () => {
    const f = fixture();
    for (const change of [{ nep: 0 }, { nep: -1 }, { nep: Infinity }, { nep: 1e-121 }, { responsivityAW: 0 }, { responsivityAW: -1 }, { responsivityAW: 0.4 }, { unit: 'W' }, { wavelengthNm: 0 }]) rejects(() => detectorNoise(f.detector, { point, noise: { ...f.noise, reference: { ...f.noise.reference, ...change } } as DetectorNoise }));
    for (const change of [{ densityConvention: 'two-sided-amplitude' }, { transfer: 'measured' }, { included: 'detector-only' }, { value: 5.64e-15 }, { frequencyHz: 1000 }]) rejects(() => detectorNoise(f.detector, { point, noise: { ...f.noise, ...change } as DetectorNoise }));
    for (const change of [{ biasV: -20 }, { deviceId: 'different-device' }, { temperatureK: 298.15 }, { areaM2: 6.6e-6 }, { opticalPowerW: 1e-9 }]) rejects(() => detectorNoise(f.detector, { point, noise: { ...f.noise, context: { ...f.noise.context, ...change } } }));
    let accessorCalled = false; const unsafe = { ...f.noise.reference };
    Object.defineProperty(unsafe, 'nep', { enumerable: true, get() { accessorCalled = true; return 9.4e-15; } });
    rejects(() => detectorNoise(f.detector, { point, noise: { ...f.noise, reference: unsafe } })); assert(!accessorCalled);
  });
  await test('reference DTOs preserve derivation and fact identity while cloned native tokens lack authority', () => {
    const f = fixture(), request = JSON.parse(JSON.stringify({ point, noise: f.noise })), result = detectorNoise(f.detector, request);
    assert(result.source.sha256 === hash && result.source.version === '1-fact-record-not-source-bytes' && result.response.eqeSource.sha256 === hash);
    assert(result.noiseInputs.kind === 'reference-nep' && result.noiseInputs.reference.nep === 9.4e-15 && result.noiseInputs.transfer === 'wavelength-independent-current-noise-declared');
    assert(Object.isFrozen(result) && Object.isFrozen(result.noiseInputs.reference) && !Object.isFrozen(request.noise));
    request.noise.reference.nep = 1; assert(result.noiseInputs.reference.nep === 9.4e-15);
    const dto = JSON.parse(JSON.stringify(result)); assert(dto.evidence === 'derived-from-engineering-reference-nep-unverified' && dto.detectivity.value === null && dto.experimentalUncertainty === null);
    rejects(() => detectorNoise(JSON.parse(JSON.stringify(f.detector)), { point, noise: f.noise }));
    rejects(() => prepareDetector(f.scenario, JSON.parse(JSON.stringify(eqe))));
    rejects(() => prepareDetector({ ...f.scenario, eqeBinding: { ...f.scenario.eqeBinding, sourceSHA256: '0'.repeat(64) } }, eqe));
  });
  await test('unreported wavelengths never gain interpolation or extrapolation from two adapted knots', () => {
    const f = fixture(); for (const x of [500, 800, 1000]) { const result = detectorNoise(f.detector, { point: { axis: 'nm', x }, noise: f.noise }); assert(result.status === 'unknown' && result.spectral === null); }
    const peak = detectorNoise(f.detector, { point: { axis: 'nm', x: Number(facts.peakWavelengthNm) }, noise: f.noise }); assert(peak.status === 'known' && peak.spectral); near(peak.spectral.nep, Number(facts.peakNEPWPerSqrtHz));
    const unreportedReference = detectorNoise(f.detector, { point, noise: { ...f.noise, reference: { ...f.noise.reference, wavelengthNm: 1000 } } });
    assert(unreportedReference.status === 'unknown' && unreportedReference.reasons.includes('REFERENCE_RESPONSE_UNAVAILABLE') && unreportedReference.spectral === null);
  });
}
