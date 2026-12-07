import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { analyticLennardJones, pairPositionsAngstrom, validateOpenMMLjInput } from '../dataviewer/solvers/adapters/openmm-lj-contract.mjs';

const bytes = readFileSync(new URL('./fixtures/openmm-lj-curated-reference.json', import.meta.url));
assert.equal(bytes.length, 8302);
assert.equal(createHash('sha256').update(bytes).digest('hex'), 'e369866f9c6ac5fccad987d3bf1672cdf01b13472f187927f3aba8f6fee2bd7d');
const fixture = JSON.parse(bytes.toString('utf8'));

function rational(value) {
  const [numerator, denominator = '1'] = String(value).split('/');
  return Number(numerator) / Number(denominator);
}

function within(actual, expected, absolute, relative) {
  assert.ok(Number.isFinite(actual) && Number.isFinite(expected));
  assert.ok(Math.abs(actual - expected) <= absolute + relative * Math.abs(expected), `${actual} differs from frozen ${expected}`);
}

test('four frozen OpenMM LJ curated cases match the unchanged first-party contract and analytic helper', () => {
  assert.equal(fixture.cases.length, 4);
  assert.equal(fixture.canonicalCapabilityId, 'openmm-lj-pair-curated-cases');
  assert.equal(fixture.existingRouteId, 'openmm-lj-pair');
  assert.equal(fixture.prospectiveTolerances.energyAbsoluteKjMol, 1e-7);
  assert.equal(fixture.prospectiveTolerances.energyRelative, 1e-10);
  assert.equal(fixture.prospectiveTolerances.forceAbsoluteKjMolNm, 1e-6);
  assert.equal(fixture.prospectiveTolerances.forceRelative, 1e-10);
  assert.equal(fixture.prospectiveTolerances.coordinateAbsoluteAngstrom, 1e-8);
  assert.deepEqual(fixture.cases.map(item => item.id), [
    'lj-attractive-reference', 'lj-zero-energy-repulsive-force', 'lj-attractive-tail-double-epsilon', 'lj-repulsive-short-range',
  ]);
  for (const item of fixture.cases) {
    const input = validateOpenMMLjInput(item.input);
    assert.deepEqual(input, item.input, `${item.id} remains within the existing three-field request contract`);
    const analytic = analyticLennardJones(input);
    const expectedEnergy = rational(item.expected.energyKjMol);
    const expectedRight = rational(item.expected.rightForceXKjMolNm);
    const expectedLeft = rational(item.expected.leftForceXKjMolNm);
    within(analytic.energyKjMol, expectedEnergy, fixture.prospectiveTolerances.energyAbsoluteKjMol,
      fixture.prospectiveTolerances.energyRelative);
    within(analytic.forceRightXKjMolNm, expectedRight, fixture.prospectiveTolerances.forceAbsoluteKjMolNm,
      fixture.prospectiveTolerances.forceRelative);
    within(-analytic.forceRightXKjMolNm, expectedLeft, fixture.prospectiveTolerances.forceAbsoluteKjMolNm,
      fixture.prospectiveTolerances.forceRelative);
    const positions = pairPositionsAngstrom(input.separationAngstrom);
    item.expected.positionsAngstrom.flat().forEach((value, index) => {
      within(positions[index], rational(value), fixture.prospectiveTolerances.coordinateAbsoluteAngstrom, 0);
    });
    assert.deepEqual(item.expected.labels, ['site-1', 'site-2']);
    assert.deepEqual(item.expected.edges, [[0, 1]]);
  }
});
