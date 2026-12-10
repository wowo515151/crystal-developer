import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calculateFirstPartyCellReciprocalPlane } from '../dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-core.mjs';
import {
  FirstPartyCellReciprocalPlaneInputLimits,
  validateFirstPartyCellReciprocalPlaneInput,
} from '../dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-contract.mjs';

const references = JSON.parse(readFileSync(new URL('./fixtures/first-party-cell-reciprocal-plane-reference.json', import.meta.url), 'utf8'));
const RELATIVE_TOLERANCE = 1e-12;
const ZERO_COMPONENT_TOLERANCE = 1e-12;

function assertRelative(actual, expected, message) {
  assert.ok(Number.isFinite(actual), `${message}: actual is finite`);
  assert.ok(expected !== 0, `${message}: relative comparison is only used for nonzero references`);
  assert.ok(Math.abs(actual - expected) / Math.abs(expected) <= RELATIVE_TOLERANCE,
    `${message}: expected ${expected}, observed ${actual}`);
}

function assertVector(actual, expected, message, units = '') {
  assert.equal(actual.length, expected.length, `${message}: vector length`);
  actual.forEach((value, index) => {
    if (expected[index] === 0) {
      assert.ok(Math.abs(value) <= ZERO_COMPONENT_TOLERANCE,
        `${message}[${index}]: expected zero${units ? ` ${units}` : ''}, observed ${value}`);
    } else assertRelative(value, expected[index], `${message}[${index}]${units ? ` ${units}` : ''}`);
  });
}

const dot = (first, second) => first.reduce((sum, value, index) => sum + value * second[index], 0);
const applyRotation = (matrix, vector) => matrix.map(row => dot(row, vector));

test('reports the pinned Node runtime for this one owned phase-1 suite', () => {
  assert.equal(process.version, 'v24.22.3');
  console.log(`Observed child process Node version: ${process.version}`);
});

test('matches all three frozen cell, reciprocal, Miller-normal, and fractional-site references', () => {
  assert.equal(references.cases.length, 3);
  for (const fixture of references.cases) {
    const result = calculateFirstPartyCellReciprocalPlane(fixture.input);
    const expected = fixture.expected;
    const [a, b, c] = [fixture.input.latticeVectorsAngstrom.a, fixture.input.latticeVectorsAngstrom.b, fixture.input.latticeVectorsAngstrom.c];
    const reciprocal = result.reciprocalBasisVectorsAngstromInv;
    const reciprocalVectors = [reciprocal.aStar, reciprocal.bStar, reciprocal.cStar];

    assert.equal(result.convention, 'Column basis A=[a b c]; reciprocal basis A^(-T); no 2π factor.');
    assert.ok(Math.abs(result.cellVolumeAngstrom3 - expected.volumeAngstrom3) <= 1e-12,
      `${fixture.id}: volume reference`);
    assert.ok(result.cellConditionInfinity <= FirstPartyCellReciprocalPlaneInputLimits.maximumConditionInfinity,
      `${fixture.id}: accepted condition number is bounded`);
    assert.equal(Object.hasOwn(result.geometry, 'planeSurface'), false, 'the direction-only normal does not claim a rendered plane surface');
    expected.reciprocalBasisColumnsAngstromInv.forEach((vector, index) => assertVector(reciprocalVectors[index], vector,
      `${fixture.id}: reciprocal basis vector ${index + 1}`, 'Å^-1'));
    assertVector(result.reciprocalVectorAngstromInv, expected.gAngstromInv, `${fixture.id}: requested g`, 'Å^-1');
    assertRelative(result.reciprocalMagnitudeAngstromInv, Number(expected.gMagnitudeDecimal50), `${fixture.id}: |g|`);
    assertRelative(result.dSpacingAngstrom, Number(expected.dSpacingDecimal50), `${fixture.id}: d spacing`);

    for (let direct = 0; direct < 3; direct++) for (let dual = 0; dual < 3; dual++) {
      const value = dot([a, b, c][direct], reciprocalVectors[dual]);
      const target = direct === dual ? 1 : 0;
      if (target === 0) assert.ok(Math.abs(value) <= ZERO_COMPONENT_TOLERANCE, `${fixture.id}: dual-basis zero dot`);
      else assertRelative(value, target, `${fixture.id}: dual-basis unit dot`);
    }
    for (let axis = 0; axis < 3; axis++) {
      const projection = dot([a, b, c][axis], result.reciprocalVectorAngstromInv);
      const expectedIndex = fixture.input.millerIndices[axis];
      if (expectedIndex === 0) assert.ok(Math.abs(projection) <= ZERO_COMPONENT_TOLERANCE, `${fixture.id}: A^Tg zero component`);
      else assertRelative(projection, expectedIndex, `${fixture.id}: A^Tg identity`);
    }

    assert.equal(result.geometry.cellCornersAngstrom.length, 8);
    assert.equal(result.geometry.cellEdges.length, 12);
    assert.match(result.geometry.cellEdgesMeaning, /not chemical bonds/u);
    assert.match(result.geometry.fractionalSitesMeaning, /not atoms/u);
    assert.deepEqual(result.geometry.cellCornersAngstrom[7], [a[0] + b[0] + c[0], a[1] + b[1] + c[1], a[2] + b[2] + c[2]]);
    assert.equal(result.geometry.fractionalSites.length, 1);
    assert.equal(result.geometry.fractionalSites[0].label, fixture.input.fractionalSites[0].label);
    assertVector(result.geometry.fractionalSites[0].cartesianCoordinatesAngstrom, expected.siteCartesianAngstrom,
      `${fixture.id}: supplied generic site`, 'Å');
    assert.equal(result.planeFamilyEquationFractional, expected.planeFamilyFractional);

    const [start, end] = result.geometry.normalIndicator.endpointsAngstrom;
    const centered = [a, b, c].reduce((sum, vector) => sum.map((value, index) => value + vector[index] / 2), [0, 0, 0]);
    assertVector(start.map((value, index) => (value + end[index]) / 2), centered, `${fixture.id}: normal segment center`, 'Å');
    const segment = end.map((value, index) => value - start[index]);
    const maximumEdgeLength = Math.max(Math.hypot(...a), Math.hypot(...b), Math.hypot(...c));
    const expectedDisplayLength = 0.5 * maximumEdgeLength;
    assertRelative(result.geometry.normalIndicator.displayLengthAngstrom, expectedDisplayLength, `${fixture.id}: bounded display-only normal length`);
    assertRelative(Math.hypot(...segment), result.geometry.normalIndicator.displayLengthAngstrom, `${fixture.id}: normal indicator display length`);
    const normalOffset = result.reciprocalVectorAngstromInv.map(value => value / result.reciprocalMagnitudeAngstromInv * expectedDisplayLength / 2);
    assertVector(start, centered.map((value, index) => value - normalOffset[index]), `${fixture.id}: normal start formula`, 'Å');
    assertVector(end, centered.map((value, index) => value + normalOffset[index]), `${fixture.id}: normal end formula`, 'Å');
    const crossWithNormal = [
      segment[1] * result.reciprocalVectorAngstromInv[2] - segment[2] * result.reciprocalVectorAngstromInv[1],
      segment[2] * result.reciprocalVectorAngstromInv[0] - segment[0] * result.reciprocalVectorAngstromInv[2],
      segment[0] * result.reciprocalVectorAngstromInv[1] - segment[1] * result.reciprocalVectorAngstromInv[0],
    ];
    assert.ok(Math.hypot(...crossWithNormal) <= 1e-12, `${fixture.id}: displayed segment is parallel to reciprocal normal`);
    for (const point of [...result.geometry.cellCornersAngstrom, start, end, ...result.geometry.fractionalSites.map(site => site.cartesianCoordinatesAngstrom)]) {
      assert.ok(point.every(value => Number.isFinite(value) && Math.abs(value) <= 1000), `${fixture.id}: bounded scene coordinate`);
    }
    assert.match(result.geometry.normalIndicator.meaning, /direction-only/iu);
  }
});

test('preserves geometry under a fixed proper rotation and reverses only the normal for negative primitive indices', () => {
  const fixture = references.cases[2];
  const baseline = calculateFirstPartyCellReciprocalPlane(fixture.input);
  const rotation = [[0, -1, 0], [1, 0, 0], [0, 0, 1]];
  const rotatedInput = {
    latticeVectorsAngstrom: Object.fromEntries(Object.entries(fixture.input.latticeVectorsAngstrom)
      .map(([label, vector]) => [label, applyRotation(rotation, vector)])),
    millerIndices: [...fixture.input.millerIndices],
    fractionalSites: fixture.input.fractionalSites.map(site => ({ ...site, fractionalCoordinates: [...site.fractionalCoordinates] })),
  };
  const rotated = calculateFirstPartyCellReciprocalPlane(rotatedInput);
  assertRelative(rotated.cellVolumeAngstrom3, baseline.cellVolumeAngstrom3, 'proper-rotation cell volume');
  assertRelative(rotated.reciprocalMagnitudeAngstromInv, baseline.reciprocalMagnitudeAngstromInv, 'proper-rotation |g|');
  assertRelative(rotated.dSpacingAngstrom, baseline.dSpacingAngstrom, 'proper-rotation spacing');
  assertVector(rotated.reciprocalVectorAngstromInv, applyRotation(rotation, baseline.reciprocalVectorAngstromInv),
    'proper-rotation g', 'Å^-1');
  assertVector(rotated.geometry.fractionalSites[0].cartesianCoordinatesAngstrom,
    applyRotation(rotation, baseline.geometry.fractionalSites[0].cartesianCoordinatesAngstrom), 'proper-rotation site', 'Å');

  const reversed = calculateFirstPartyCellReciprocalPlane({ ...fixture.input, millerIndices: fixture.input.millerIndices.map(value => -value) });
  assertVector(reversed.reciprocalVectorAngstromInv, baseline.reciprocalVectorAngstromInv.map(value => -value),
    'negative-index g', 'Å^-1');
  assertRelative(reversed.reciprocalMagnitudeAngstromInv, baseline.reciprocalMagnitudeAngstromInv, 'negative-index |g|');
  assertRelative(reversed.dSpacingAngstrom, baseline.dSpacingAngstrom, 'negative-index spacing');
});

test('rejects nonprimitive Miller triples, degenerate or left-handed cells, over-conditioning, and the explicit reciprocal cap', () => {
  for (const id of ['nonprimitive-index', 'left-handed-cell', 'singular-cell', 'ill-conditioned-cell']) {
    const fixture = references.rejections.find(item => item.id === id);
    assert.throws(() => validateFirstPartyCellReciprocalPlaneInput(fixture.input), TypeError, fixture.id);
  }
  const reciprocalCap = references.rejections.find(item => item.id === 'reciprocal-output-cap-only');
  const snapshot = validateFirstPartyCellReciprocalPlaneInput(reciprocalCap.input);
  assert.ok(snapshot.millerIndices[1] === 1 && snapshot.latticeVectorsAngstrom.b[1] === 0.000005,
    'cap case has primitive index and remains within the declared raw input bounds');
  assert.throws(() => calculateFirstPartyCellReciprocalPlane(reciprocalCap.input), RangeError,
    'otherwise bounded and conditioned input is rejected only because |g| exceeds 1000 Å^-1');
  const zeroMiller = references.rejections.find(item => item.id === 'zero-miller');
  assert.throws(() => validateFirstPartyCellReciprocalPlaneInput(zeroMiller.input), TypeError);
});

test('accepts ordinary JSON and null-prototype records while rejecting malformed, extra, sparse, accessor, and iterator data without getter execution', () => {
  const normal = references.cases[0].input;
  assert.equal(validateFirstPartyCellReciprocalPlaneInput(JSON.parse(JSON.stringify(normal))).millerIndices[0], 1);
  const nullProto = Object.assign(Object.create(null), normal);
  assert.equal(validateFirstPartyCellReciprocalPlaneInput(nullProto).millerIndices[2], 1);

  let getterCalls = 0;
  const topAccessor = { ...normal };
  Object.defineProperty(topAccessor, 'millerIndices', { enumerable: true, get() { getterCalls++; return [1, 1, 1]; } });
  assert.throws(() => validateFirstPartyCellReciprocalPlaneInput(topAccessor), TypeError);
  const nestedRecordAccessor = { ...normal, latticeVectorsAngstrom: { ...normal.latticeVectorsAngstrom } };
  Object.defineProperty(nestedRecordAccessor.latticeVectorsAngstrom, 'a', {
    enumerable: true, get() { getterCalls++; return [2, 0, 0]; },
  });
  assert.throws(() => validateFirstPartyCellReciprocalPlaneInput(nestedRecordAccessor), TypeError);
  const vectorAccessor = { ...normal, latticeVectorsAngstrom: { ...normal.latticeVectorsAngstrom, a: [2, 0, 0] } };
  Object.defineProperty(vectorAccessor.latticeVectorsAngstrom.a, '0', { enumerable: true, get() { getterCalls++; return 2; } });
  assert.throws(() => validateFirstPartyCellReciprocalPlaneInput(vectorAccessor), TypeError);
  const siteAccessor = { ...normal, fractionalSites: [{ label: 'P', fractionalCoordinates: [0.25, 0.5, 0.75] }] };
  Object.defineProperty(siteAccessor.fractionalSites[0].fractionalCoordinates, '1', {
    enumerable: true, get() { getterCalls++; return 0.5; },
  });
  assert.throws(() => validateFirstPartyCellReciprocalPlaneInput(siteAccessor), TypeError);
  const iteratorAccessor = { ...normal, fractionalSites: [] };
  Object.defineProperty(iteratorAccessor.fractionalSites, Symbol.iterator, {
    get() { getterCalls++; return Array.prototype[Symbol.iterator]; },
  });
  assert.throws(() => validateFirstPartyCellReciprocalPlaneInput(iteratorAccessor), TypeError);
  const sparse = { ...normal, latticeVectorsAngstrom: { ...normal.latticeVectorsAngstrom, a: [2, 0, 0] } };
  delete sparse.latticeVectorsAngstrom.a[1];
  assert.throws(() => validateFirstPartyCellReciprocalPlaneInput(sparse), TypeError);
  const extra = { ...normal, unexpected: true };
  assert.throws(() => validateFirstPartyCellReciprocalPlaneInput(extra), TypeError);
  const symbolExtra = { ...normal };
  symbolExtra[Symbol('extra')] = true;
  assert.throws(() => validateFirstPartyCellReciprocalPlaneInput(symbolExtra), TypeError);
  assert.equal(getterCalls, 0, 'rejected getters and custom iterator were never invoked');

  const original = JSON.parse(JSON.stringify(normal));
  const snapshot = validateFirstPartyCellReciprocalPlaneInput(original);
  assert.deepEqual(Object.keys(snapshot.latticeVectorsAngstrom), ['a', 'b', 'c'],
    'canonical snapshot preserves the documented lattice-vector record');
  assert.ok(Object.isFrozen(snapshot.latticeVectorsAngstrom)
    && Object.values(snapshot.latticeVectorsAngstrom).every(Object.isFrozen),
  'canonical lattice record and its vectors are deeply frozen');
  const roundTrip = validateFirstPartyCellReciprocalPlaneInput(snapshot);
  assert.deepEqual(roundTrip, snapshot, 'canonical snapshot round-trips through the public validator');
  assert.deepEqual(calculateFirstPartyCellReciprocalPlane(snapshot), calculateFirstPartyCellReciprocalPlane(normal),
    'core result from canonical validated data matches the raw request');
  original.latticeVectorsAngstrom.a[0] = 99;
  assert.equal(snapshot.latticeVectorsAngstrom.a[0], 2, 'validated result is an independent data snapshot');
});

test('keeps exported exact-key limits immutable and enforces component, site-count, and site-label bounds', () => {
  assert.throws(() => FirstPartyCellReciprocalPlaneInputLimits.exactRequestKeys.push('extra'), TypeError);
  assert.throws(() => FirstPartyCellReciprocalPlaneInputLimits.exactCellKeys[0] = 'mutated', TypeError);
  assert.deepEqual([...FirstPartyCellReciprocalPlaneInputLimits.exactCellKeys], ['a', 'b', 'c']);

  const base = references.cases[0].input;
  assert.throws(() => validateFirstPartyCellReciprocalPlaneInput({ ...base,
    latticeVectorsAngstrom: { ...base.latticeVectorsAngstrom, a: [100.0001, 0, 0] } }), TypeError);
  assert.throws(() => validateFirstPartyCellReciprocalPlaneInput({ ...base,
    latticeVectorsAngstrom: { ...base.latticeVectorsAngstrom, a: [0.099, 0, 0] } }), TypeError);
  assert.throws(() => validateFirstPartyCellReciprocalPlaneInput({ ...base,
    fractionalSites: Array.from({ length: 13 }, (_, index) => ({ label: `P${index}`, fractionalCoordinates: [0, 0, 0] })) }), TypeError);
  assert.throws(() => validateFirstPartyCellReciprocalPlaneInput({ ...base,
    fractionalSites: [{ label: 'P label with spaces', fractionalCoordinates: [0, 0, 0] }] }), TypeError);
  assert.throws(() => validateFirstPartyCellReciprocalPlaneInput({ ...base,
    fractionalSites: [{ label: 'P', fractionalCoordinates: [0, 0, 1] }] }), TypeError);
});
