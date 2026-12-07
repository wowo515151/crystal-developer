import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expectedFloat32PairDistance, lennardJonesPairEnergy, validateLammpsLJInput } from '../dataviewer/solvers/adapters/lammps-lj-contract.mjs';

const bytes = readFileSync(new URL('./fixtures/lammps-lj-curated-reference.json', import.meta.url));
assert.equal(bytes.length, 24323);
assert.equal(createHash('sha256').update(bytes).digest('hex'), 'fa97bc574efdcfcfbb516a5b39a12640ad4e055edfbb3f2aa3a32075852181e0');
const fixture = JSON.parse(bytes.toString('utf8'));

function rational(value) {
  const [numerator, denominator = '1'] = String(value).split('/');
  return Number(numerator) / Number(denominator);
}

test('four frozen reduced LJ development references match the unchanged input contract and analytic helper', () => {
  assert.equal(fixture.schema, 'original-lammps-lj-analytic-reference-v1');
  assert.equal(fixture.state, 'frozen-analytic-development-reference-before-any-new-case-engine-comparison');
  assert.deepEqual(fixture.cases.map(item => item.id), ['baseline', 'epsilon-half', 'sigma-three-quarters', 'scaled-distance-equals-sigma']);
  assert.deepEqual(fixture.metricOrderAndUnitsFromReviewedWorker.map(item => item.label), [
    'Initial LJ pair energy', 'Analytic initial energy reference', 'Initial exported pair separation',
    'Minimized LJ pair energy', 'Minimized pair separation', 'Analytic minimum energy reference',
    'Analytic minimum separation reference',
  ]);
  assert.deepEqual(fixture.metricOrderAndUnitsFromReviewedWorker.map(item => item.units), [
    'reduced LJ energy units', 'reduced LJ energy units', 'σ (reduced LJ length)',
    'reduced LJ energy units', 'σ (reduced LJ length)', 'reduced LJ energy units', 'σ (reduced LJ length)',
  ]);
  for (const item of fixture.cases) {
    const input = validateLammpsLJInput(item.input);
    assert.deepEqual(Object.keys(input).sort(), ['cutoff', 'epsilon', 'initialDistance', 'maxIterations', 'sigma']);
    assert.equal(item.metrics.length, 7);
    for (let index = 0; index < item.metrics.length; index++) {
      assert.equal(item.metrics[index].label, fixture.metricOrderAndUnitsFromReviewedWorker[index].label);
      assert.equal(item.metrics[index].units, fixture.metricOrderAndUnitsFromReviewedWorker[index].units);
      assert.ok(Number.isFinite(item.metrics[index].expected));
      assert.ok(Number.isFinite(item.metrics[index].absoluteTolerance));
    }
    const exactEnergy = lennardJonesPairEnergy(input.initialDistance, input.epsilon, input.sigma);
    assert.ok(Math.abs(exactEnergy - rational(item.metrics[0].exact)) <= item.metrics[0].absoluteTolerance);
    assert.ok(Math.abs(item.metrics[1].expected - exactEnergy) <= item.metrics[1].absoluteTolerance);
    const rawFloat32 = expectedFloat32PairDistance(input.initialDistance);
    assert.equal(rawFloat32, rational(item.initialExport.rawSeparationExact));
    assert.equal(rawFloat32 / input.sigma, item.metrics[2].expected);
    assert.equal(item.metrics[2].expected, rational(item.metrics[2].exact));
    assert.equal(item.metrics[3].expected, -input.epsilon);
    assert.equal(item.metrics[5].expected, -input.epsilon);
    assert.equal(item.metrics[4].expected, item.metrics[6].expected);
    const lo = rational(item.metrics[4].exactInterval.lo);
    const hi = rational(item.metrics[4].exactInterval.hi);
    assert.ok(lo <= item.metrics[4].expected && item.metrics[4].expected <= hi);
    assert.deepEqual(item.scene.expectedCoordinatesDisplayAngstrom, [
      [-item.metrics[4].expected / 2, 0, 0], [item.metrics[4].expected / 2, 0, 0],
    ]);
    assert.match(fixture.limitations[2], /schematic/u);
  }
  assert.match(fixture.tolerancePolicy.status, /not claims of observed agreement/u);
  assert.match(fixture.limitations[1], /not held-out validation/u);
});
