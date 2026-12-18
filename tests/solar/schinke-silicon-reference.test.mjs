import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { prepareSchinkeSiliconReference, schinkeSiliconTablePin } from '../../packages/solar/src/schinke-silicon-reference.ts';
import { calculateSLME } from '../../packages/solar/src/slme.ts';
import { normalizeSpectrum, sampleSpectrum } from '../../packages/spectra/src/series.ts';

const bytes = await readFile(new URL('../../solar-reference/schinke-2015-silicon-alpha-table-i.json', import.meta.url));
const assumeVacuum = 'treat-source-nm-as-vacuum';

test('retained Table I knots preserve units, attribution, uncertainty and unknowns', async () => {
  const ref = await prepareSchinkeSiliconReference(bytes, assumeVacuum);
  assert.equal(ref.spectrum.samples.length, 121);
  assert.equal(ref.spectrum.unit, '1/m');
  assert.equal(ref.spectrum.normalization.inputUnit, '1/cm');
  assert.equal(ref.spectrum.context.temperatureK, 295);
  assert.equal(ref.spectrum.context.orientation, 'isotropic crystalline silicon');
  assert.equal(ref.spectrum.source.sha256, schinkeSiliconTablePin.sha256);
  assert.equal(ref.source.doi, '10.1063/1.4923379');
  assert.equal(ref.source.license, 'CC BY 3.0 Unported');
  assert.equal(ref.sourceContext.response, 'Band-to-band absorption coefficient');
  assert.equal(ref.sourceContext.uncertaintyMeaning, 'Relative expanded uncertainty, coverage factor k=2');
  for (const [nm, inverseMetres, expandedPercent] of [[250, 1.804e8, '0.26'], [1200, 1.456, '11'], [1450, 9.447e-7, '180']]) {
    const sample = sampleSpectrum(ref.spectrum, { axis: 'nm', x: nm });
    assert.equal(sample.status, 'known');
    assert.ok(Math.abs(sample.value - inverseMetres) <= Math.abs(inverseMetres) * 1e-14);
    assert.equal(ref.sourceSamples[(nm - 250) / 10].relativeExpandedUncertaintyPercent, expandedPercent);
  }
  assert.equal(ref.sourceWavelengthMedium, null);
  assert.equal(ref.wavelengthAssumption, assumeVacuum);
  for (const field of ['physicalSpecimenIdentity', 'thicknessM', 'doping', 'fundamentalGapEV', 'directAllowedGapEV', 'uncertaintyCovariance']) assert.equal(ref[field], null);
  assert.equal(ref.scientificAdmission, false);
  assert.equal(ref.slmeValidated, false);
  assert.equal(ref.cellValidated, false);
  assert.ok(Object.isFrozen(ref.sourceSamples));
});

test('explicit wavelength assumption, exact bytes and an immutable input snapshot are required', async () => {
  await assert.rejects(prepareSchinkeSiliconReference(bytes), { code: 'UNSUPPORTED_CAPABILITY' });
  await assert.rejects(prepareSchinkeSiliconReference(bytes.subarray(1), assumeVacuum), { code: 'VALIDATION_FAILED' });
  const tampered = new Uint8Array(bytes);
  tampered[tampered.length - 1] ^= 1;
  await assert.rejects(prepareSchinkeSiliconReference(tampered, assumeVacuum), { code: 'VALIDATION_FAILED' });
  const mutable = new Uint8Array(bytes);
  const pending = prepareSchinkeSiliconReference(mutable, assumeVacuum);
  mutable.fill(0);
  const ref = await pending;
  assert.equal(sampleSpectrum(ref.spectrum, { axis: 'nm', x: 250 }).status, 'known');
});

test('unobserved wavelengths, interpolation and mismatched screening context abstain', async () => {
  const ref = await prepareSchinkeSiliconReference(bytes, assumeVacuum);
  assert.deepEqual(sampleSpectrum(ref.spectrum, { axis: 'nm', x: 249 }), { status: 'unknown', reason: 'OUTSIDE_COVERAGE' });
  assert.deepEqual(sampleSpectrum(ref.spectrum, { axis: 'nm', x: 1451 }), { status: 'unknown', reason: 'OUTSIDE_COVERAGE' });
  assert.deepEqual(sampleSpectrum(ref.spectrum, { axis: 'nm', x: 255 }), { status: 'unknown', reason: 'INTERPOLATION_UNAVAILABLE' });
  const illumination = normalizeSpectrum({ schemaVersion: 1, id: 'synthetic:illumination', quantity: 'irradiance',
    axis: 'nm', wavelength: 'vacuum', unit: 'W/(m2*nm)', samples: [{ x: 300, y: 1 }, { x: 1400, y: 1 }],
    interpolation: { kind: 'linear', maxGap: 1100 },
    context: { orientation: 'normal incidence', temperatureK: 'not-applicable', collection: 'not-applicable', subGap: 'not-applicable' },
    source: { id: 'synthetic:illumination', version: '1', sha256: 'a'.repeat(64), origin: 'synthetic-fixture' } });
  // All scenario values are test assumptions, and no screening result is expected.
  const scenario = { schemaVersion: 1, id: 'synthetic:scenario', version: '1', fundamentalGapEV: 1.1,
    directAllowedGapEV: 1.1, thicknessM: 1e-6, temperatureK: 300,
    absorptionOrientation: 'isotropic crystalline silicon', referenceOrientation: 'normal incidence',
    opticalModel: 'ideal-double-pass-screening', subGapPolicy: 'cutoff-below-direct-allowed', thermalBandEV: { min: 1.1, max: 2 } };
  const mismatch = calculateSLME(ref.spectrum, illumination, scenario);
  assert.equal(mismatch.status, 'unknown');
  assert.equal(mismatch.reason, 'SPECTRAL_CONTEXT_MISMATCH');
  const noInterpolation = calculateSLME(ref.spectrum, illumination, { ...scenario, temperatureK: 295 });
  assert.equal(noInterpolation.status, 'unknown');
  assert.equal(noInterpolation.reason, 'INTERPOLATION_UNAVAILABLE');
  assert.equal(noInterpolation.efficiencyFraction, null);
});
