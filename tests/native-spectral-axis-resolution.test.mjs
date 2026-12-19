import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const sha = text => createHash('sha256').update(text).digest('hex');
const graph = new Map();
const owned = p => /^(packages\/(spectra|detectors|solar|contracts|imports)\/src\/|tests\/(spectra|detectors|solar)\/)/.test(p)
  && !p.split('/').includes('node_modules');
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) return next(specifier, context);
    if (!specifier.startsWith('.') && !specifier.startsWith('file:')) throw Error('Foreign import held: ' + specifier);
    const target = path.resolve(fileURLToPath(new URL(specifier, context.parentURL)));
    const relative = path.relative(root, target).replaceAll('\\', '/');
    if (!owned(relative)) throw Error('Outside owned graph: ' + relative);
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith('node:')) return next(url, context);
    const target = path.resolve(fileURLToPath(url)), relative = path.relative(root, target).replaceAll('\\', '/');
    if (!owned(relative)) throw Error('Outside owned load: ' + relative);
    graph.set(relative, sha(readFileSync(target)));
    return next(url, context);
  },
});
after(() => {
  hook.deregister();
  if (process.env.CRYSTAL_NATIVE_SPECTRAL_EVIDENCE === '1')
    console.log('NATIVE_SPECTRAL_AXIS_GRAPH ' + JSON.stringify(Object.fromEntries([...graph].sort(([a], [b]) => a.localeCompare(b)))));
});
const local = file => import(pathToFileURL(path.join(root, file)).href);
function adjacentPositive(x, delta) {
  const v = new DataView(new ArrayBuffer(8)); v.setFloat64(0, x);
  v.setBigUint64(0, v.getBigUint64(0) + BigInt(delta)); return v.getFloat64(0);
}

test('exact reciprocal knots remain known and adjacent aliases remain unknown in both directions', async () => {
  const [{ hcEVNm, convertAxisPoint }, { normalizeSpectrum, sampleSpectrum }, { spectrum }] = await Promise.all([
    local('packages/spectra/src/constants.ts'), local('packages/spectra/src/series.ts'), local('tests/spectra/fixtures.ts'),
  ]);
  for (const [axis, other, knots, knot, delta] of [
    ['nm', 'eV', [500, 534, 700], 534, 1],
    ['eV', 'nm', [1, 1.23, 1.5], 1.23, -1],
  ]) {
    const exact = convertAxisPoint(knot, axis, other), adjacent = adjacentPositive(exact, delta);
    assert.notEqual(exact, adjacent); assert.equal(convertAxisPoint(adjacent, other, axis), knot);
    for (const interpolation of [{ kind: 'none', maxGap: null }, { kind: 'linear', maxGap: 1000 }]) {
      const series = normalizeSpectrum({ ...spectrum('absorption', axis), samples: knots.map(x => ({ x, y: 2 })), interpolation });
      const known = sampleSpectrum(series, { axis: other, x: exact });
      assert.equal(known.status, 'known'); assert.equal(known.axisRoundtripKnotMatch, true);
      assert.deepEqual(known.sourceIndices, [1, 1]);
      const unresolved = sampleSpectrum(series, { axis: other, x: adjacent });
      assert.deepEqual(unresolved, { status: 'unknown', reason: 'AXIS_RESOLUTION' });
      assert.equal(sampleSpectrum(series, { axis, x: knot }).status, 'known');
      const ordinary = sampleSpectrum(series, { axis: other, x: hcEVNm / (axis === 'nm' ? 550 : 1.3) });
      assert.equal(ordinary.status, interpolation.kind === 'linear' ? 'known' : 'unknown');
    }
  }
});

test('integration rejects an interior aliased endpoint but reports missing outside support', async () => {
  const [{ hcEVNm }, { normalizeSpectrum }, { integrateRadiation }, { spectrum }] = await Promise.all([
    local('packages/spectra/src/constants.ts'), local('packages/spectra/src/series.ts'),
    local('packages/spectra/src/integrate.ts'), local('tests/spectra/fixtures.ts'),
  ]);
  for (const [axis, other, knots, knot, delta] of [
    ['nm', 'eV', [500, 534, 700], 534, 1],
    ['eV', 'nm', [1, 1.23, 1.5], 1.23, -1],
  ]) {
    const series = normalizeSpectrum({ ...spectrum('irradiance', axis), samples: knots.map(x => ({ x, y: 1 })), interpolation: { kind: 'linear', maxGap: 1000 } });
    const exact = hcEVNm / knot, adjacent = adjacentPositive(exact, delta);
    const min = hcEVNm / knots.at(-1), request = { axis: other, min, max: exact, quantity: 'irradiance', coverage: 'require-full' };
    assert.equal(integrateRadiation(series, request).status, 'complete');
    assert.throws(() => integrateRadiation(series, { ...request, max: adjacent }), { code: 'NUMERIC_RANGE', field: 'integration.axisResolution' });
    const boundaryKnots = delta > 0 ? [knot, knots.at(-1)] : [knots[0], knot];
    const boundarySeries = normalizeSpectrum({ ...spectrum('irradiance', axis),
      samples: boundaryKnots.map(x => ({ x, y: 1 })), interpolation: { kind: 'linear', maxGap: 1000 } });
    const otherEndpoint = hcEVNm / (delta > 0 ? boundaryKnots[1] : boundaryKnots[0]);
    const outside = integrateRadiation(boundarySeries, { ...request, min: Math.min(otherEndpoint, adjacent), max: Math.max(otherEndpoint, adjacent) });
    assert.equal(outside.status, 'unknown'); assert.equal(outside.value, null);
    assert.deepEqual(outside.coverage.missing, [{ min: Math.min(exact, adjacent), max: Math.max(exact, adjacent) }]);
  }
});

test('native detector response and noise cannot turn an aliased query into a reported EQE knot', async () => {
  const [{ hcEVNm }, { normalizeSpectrum }, { prepareDetector }, { spectralResponsivity }, { detectorNoise },
    { eqeInput, scenario, measured }] = await Promise.all([
    local('packages/spectra/src/constants.ts'), local('packages/spectra/src/series.ts'),
    local('packages/detectors/src/context.ts'), local('packages/detectors/src/response.ts'),
    local('packages/detectors/src/noise.ts'), local('tests/detectors/fixtures.ts'),
  ]);
  const eqe = normalizeSpectrum(eqeInput({ samples: [{ x: 500, y: .5 }, { x: 534, y: .7 }, { x: 700, y: .8 }], interpolation: { kind: 'none', maxGap: null } }));
  const raw = scenario(eqe), detector = prepareDetector(raw, eqe), exact = hcEVNm / 534;
  const point = { axis: 'eV', x: adjacentPositive(exact, 1) };
  assert.equal(spectralResponsivity(detector, { axis: 'eV', x: exact }).status, 'known');
  const response = spectralResponsivity(detector, point);
  assert.equal(response.status, 'unknown'); assert.equal(response.reason, 'AXIS_RESOLUTION');
  const noise = detectorNoise(detector, { point, noise: measured(raw) });
  assert.equal(noise.status, 'unknown'); assert.ok(noise.reasons.includes('AXIS_RESOLUTION'));
});

test('existing spectral conversion, integration, detector and SLME reference groups', async () => {
  const [{ runConversionChecks }, { runIntegrationChecks }, { runBoundaryChecks: spectralBoundaries },
    { runResponseChecks }, { runNoiseChecks }, { runSLMEChecks }, { runReferencedSLMEChecks }] = await Promise.all([
    local('tests/spectra/conversions.test.ts'), local('tests/spectra/integration.test.ts'), local('tests/spectra/boundaries.test.ts'),
    local('tests/detectors/response.test.ts'), local('tests/detectors/noise.test.ts'), local('tests/solar/slme.test.ts'),
    local('tests/solar/referenced-slme.test.ts'),
  ]);
  const names = [];
  const observe = async (name, work) => { await work(); names.push(name); };
  for (const run of [runConversionChecks, runIntegrationChecks, spectralBoundaries, runResponseChecks, runNoiseChecks, runSLMEChecks]) await run(observe);
  await runReferencedSLMEChecks(observe, async text => sha(text));
  assert.ok(names.length > 60); console.log('SPECTRAL_EXISTING_GROUPS ' + names.length);
});
