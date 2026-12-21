import { normalizeSpectrum, sampleSpectrumView } from '../../packages/spectra/src/series.ts';
import { integrateRadiation } from '../../packages/spectra/src/integrate.ts';
import { assert, rejects, spectrum, type Observe } from './fixtures.ts';

export async function runAdmissionChecks(test: Observe) {
  await test('oversized source arrays reject before key enumeration', () => {
    let enumerated = 0;
    const samples = new Proxy(new Array(4097), { ownKeys() { enumerated++; throw Error('unexpected enumeration'); } });
    rejects(() => normalizeSpectrum({ ...spectrum(), samples }), 'RESOURCE_LIMIT');
    assert(enumerated === 0);
  });
  await test('oversized query arrays reject before key enumeration', () => {
    let enumerated = 0;
    const xs = new Proxy(new Array(4097), { ownKeys() { enumerated++; throw Error('unexpected enumeration'); } });
    rejects(() => sampleSpectrumView(normalizeSpectrum(spectrum()), { axis: 'nm', xs }), 'RESOURCE_LIMIT');
    assert(enumerated === 0);
  });
  await test('bounded samples retain explicit incomplete coverage', () => {
    const result = integrateRadiation(normalizeSpectrum(spectrum()), {
      axis: 'nm', min: 300, max: 900, quantity: 'irradiance', coverage: 'require-full'
    });
    assert(result.status === 'unknown' && result.value === null && result.reason === 'INSUFFICIENT_COVERAGE');
  });
  await test('accessor fields remain rejected without invocation', () => {
    let calls = 0;
    const raw = { ...spectrum() };
    Object.defineProperty(raw, 'samples', { enumerable: true, get() { calls++; return []; } });
    rejects(() => normalizeSpectrum(raw));
    assert(calls === 0);
  });
}
