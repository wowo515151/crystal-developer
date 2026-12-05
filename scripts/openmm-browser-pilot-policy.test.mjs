import test from 'node:test';
import assert from 'node:assert/strict';
import { analyticLennardJones, pairPositionsAngstrom, validateRequest } from '../solver-pipeline/openmm-runtime/site/request-contract.mjs';
import { initializeArguments, ljBridgeArrays } from '../solver-pipeline/openmm-runtime/site/bridge-contract.mjs';

const fixture = Object.freeze({ separationAngstrom: 4.5, sigmaNm: 0.3, epsilonKjMol: 1 });

test('fixed LJ fixture matches independent energy and signed force oracle', () => {
  const result = analyticLennardJones(fixture);
  assert.ok(Math.abs(result.energyKjMol - -0.3203365942785745) < 1e-14);
  assert.ok(Math.abs(result.forceRightXKjMolNm - -3.860096103487184) < 1e-12);
  assert.ok(result.forceRightXKjMolNm < 0, 'right site is attracted toward the left site at 1.5 sigma');
  const leftForce = -result.forceRightXKjMolNm;
  assert.equal(leftForce + result.forceRightXKjMolNm, 0);
});

test('analytic helper covers changed separation and the force-free LJ minimum', () => {
  const close = analyticLennardJones({ ...fixture, separationAngstrom: 3.75 });
  assert.ok(Math.abs(close.energyKjMol - -0.7736980930559998) < 1e-14);
  const farther = analyticLennardJones({ ...fixture, separationAngstrom: 6 });
  assert.ok(Math.abs(farther.energyKjMol - -0.0615234375) < 1e-14);
  const minimum = analyticLennardJones({ ...fixture, separationAngstrom: 10 * 2 ** (1 / 6) * fixture.sigmaNm });
  assert.ok(Math.abs(minimum.energyKjMol + 1) < 1e-14);
  assert.ok(Math.abs(minimum.forceRightXKjMolNm) < 1e-12);
});

test('input contract accepts exactly finite bounded numeric fields', () => {
  assert.deepEqual(validateRequest(fixture), fixture);
  for (const bad of [null, [], { ...fixture, script: 'run arbitrary text' }, { ...fixture, separationAngstrom: '' }, { ...fixture, sigmaNm: false }, { ...fixture, epsilonKjMol: Infinity }, { ...fixture, separationAngstrom: 0.5 }]) {
    assert.throws(() => validateRequest(bad));
  }
});

test('coordinate fixture places two distinct sites along camera-visible X', () => {
  assert.deepEqual(pairPositionsAngstrom(4.5), [-2.25, 0, 0, 2.25, 0, 0]);
});

test('OpenMM C bridge receives the reviewed 31-pointer / 40-argument layout', () => {
  const arrays = ljBridgeArrays(fixture);
  assert.equal(arrays.length, 31);
  assert.deepEqual([...arrays[0]], [1, 1]);
  assert.deepEqual([...arrays[1]], [-2.25, 0, 0, 2.25, 0, 0]);
  for (const index of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 24, 25, 26, 27, 28, 29, 30]) assert.equal(arrays[index].length, 0);
  assert.deepEqual([...arrays[21]], [0, 0]);
  assert.deepEqual([...arrays[22]], [0.3, 0.3]);
  assert.deepEqual([...arrays[23]], [1, 1]);
  const pointers = Array.from({ length: 31 }, (_, index) => index + 100);
  const args = initializeArguments(pointers);
  assert.equal(args.length, 40);
  assert.deepEqual(args, [
    2, 100, 101,
    0, 102, 103, 104,
    0, 105, 106, 107, 108,
    0, 109, 110, 111, 112, 113,
    0, 114, 115, 116, 117, 118, 119, 120,
    121, 122, 123,
    0, 124, 125, 126, 127, 128,
    0, 129, 130, 0.001, 0,
  ]);
});
