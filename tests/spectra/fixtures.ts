import type { SpectralInput, SpectralQuantity } from '../../packages/spectra/src/series.ts';
import type { SpectralAxis } from '../../packages/spectra/src/constants.ts';
export type Observe = (name: string, work: () => void | Promise<void>) => Promise<void>;
export function assert(value: unknown): asserts value { if (!value) { const error = new Error(); Object.assign(error, { code: 'SPECTRAL_FIXTURE_ASSERTION' }); throw error; } }
export function near(actual: number, expected: number, relative = 2e-12): void { assert(Number.isFinite(actual) && Number.isFinite(expected) && (expected === 0 ? actual === 0 : Math.abs(actual - expected) <= Math.abs(expected) * relative)); }
export function rejects(work: () => unknown, code?: string): void { let caught = false; try { work(); } catch (error) { caught = true; if (code) assert(error && typeof error === 'object' && 'code' in error && error.code === code); } assert(caught); }
export function spectrum(quantity: SpectralQuantity = 'irradiance', axis: SpectralAxis = 'nm'): SpectralInput {
  const radiation = quantity === 'irradiance' || quantity === 'photon-flux';
  return { schemaVersion: 1, id: 'spectrum:synthetic-affine', quantity, axis, wavelength: 'vacuum', unit: quantity === 'irradiance' ? `W/(m2*${axis})` : quantity === 'photon-flux' ? `photons/(s*m2*${axis})` : quantity === 'absorption' ? '1/m' : '1',
    samples: axis === 'nm' ? [{ x: 400, y: quantity === 'eqe' ? 0.8 : 1 }, { x: 800, y: quantity === 'eqe' ? 0.8 : 1 }] : [{ x: 1, y: quantity === 'eqe' ? 0.8 : 1 }, { x: 3, y: quantity === 'eqe' ? 0.8 : 1 }], interpolation: { kind: 'linear', maxGap: axis === 'nm' ? 400 : 2 },
    context: { orientation: 'synthetic scalar plane-normal convention', temperatureK: radiation ? 'not-applicable' : 300, collection: quantity === 'eqe' ? 'external-qe-no-gain' : 'not-applicable', subGap: radiation ? 'not-applicable' : 'as-sampled-no-extension' },
    source: { id: 'source:synthetic-analytic-functions', version: '1', sha256: 'a'.repeat(64), origin: 'synthetic-fixture' } };
}
