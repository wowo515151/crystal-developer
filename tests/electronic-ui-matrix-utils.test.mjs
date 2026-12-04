import test from 'node:test';
import assert from 'node:assert/strict';
import { assertMatrixCubeAtoms, assertMatrixCubeDisplayValues, assertMatrixCubeGeometry, parseMatrixCube } from '../scripts/electronic-ui-matrix-utils.mjs';

const cube = values => `CUBE fixture\nsource fixture\n1 0.0 0.0 0.0\n-1 0.1 0.0 0.0\n-1 0.0 0.1 0.0\n-2 0.0 0.0 0.1\n1 0.0 0.0 0.0 0.0\n${values.join(' ')}\n`;

test('matrix CUBE reader binds finite samples, dimensions and affine geometry', () => {
  const parsed = parseMatrixCube(cube([-2, 3]), 'source fixture');
  assert.deepEqual(parsed.dimensions, [1, 1, 2]);
  assert.equal(parsed.atomCount, 1);
  assert.equal(parsed.coordinateUnits, 'angstrom');
  assert.deepEqual(parsed.values, [-2, 3]);
  assert.equal(assertMatrixCubeGeometry(parsed, parseMatrixCube(cube([-2, 3]), 'display fixture'), 'same grid'), 0);
  assert.throws(() => assertMatrixCubeGeometry(parsed, { ...parsed, origin: [0, 0, 1] }, 'wrong grid'), /affine grid geometry differs/u);
  assert.throws(() => parseMatrixCube(cube([-2]), 'truncated fixture'), /value count differs/u);
});

test('matrix export values must preserve source amplitude or square it only in probability mode', () => {
  const source = parseMatrixCube(cube([-2, 3]), 'source fixture');
  const displayedAmplitude = parseMatrixCube(cube([-2, 3]), 'phase export');
  const displayedProbability = parseMatrixCube(cube([4, 9]), 'probability export');
  assert.equal(assertMatrixCubeDisplayValues(source, displayedAmplitude, 'phase').maxAbsoluteDelta, 0);
  assert.equal(assertMatrixCubeDisplayValues(source, displayedProbability, 'probability').maxAbsoluteDelta, 0);
  assert.throws(() => assertMatrixCubeDisplayValues(source, displayedAmplitude, 'probability'), /transformation/u);
});

test('matrix export binds CUBE element order and coordinates to its source XYZ frame', () => {
  const twoAtomCube = `CUBE fixture\nsource fixture\n2 0.0 0.0 0.0\n-1 0.1 0.0 0.0\n-1 0.0 0.1 0.0\n-2 0.0 0.0 0.1\n6 0.0 0.0 0.0 0.0\n8 0.0 1.0 2.0 3.0\n0.1 0.2\n`;
  const geometry = '2\nsource xyz\nC 0.0 0.0 0.0\nO 1.0 2.0 3.0\n';
  const parsed = parseMatrixCube(twoAtomCube, 'two atom fixture');
  assert.deepEqual(assertMatrixCubeAtoms(parsed, geometry, 'matching frame'), { atomCount: 2, maxCoordinateDelta: 0 });
  assert.throws(() => assertMatrixCubeAtoms(parsed, geometry.replace('C 0.0', 'O 0.0').replace('O 1.0', 'C 1.0'), 'reordered frame'), /element\/order differs/u);
  assert.throws(() => assertMatrixCubeAtoms(parsed, geometry.replace('O 1.0 2.0 3.0', 'O 1.0 2.1 3.0'), 'shifted frame'), /coordinates differ/u);
  assert.throws(() => parseMatrixCube(twoAtomCube.replace('6 0.0 0.0 0.0 0.0', '0 0.0 0.0 0.0 0.0'), 'unlabeled frame'), /no elemental label/u);
  const bohrCube = `CUBE fixture\nsource fixture\n1 0.0 0.0 0.0\n1 0.2 0.0 0.0\n1 0.0 0.2 0.0\n1 0.0 0.0 0.2\n8 0.0 1.8897261254578281 0.0 0.0\n0.25\n`;
  const bohrParsed = parseMatrixCube(bohrCube, 'Bohr atom fixture');
  const bohrFrame = assertMatrixCubeAtoms(bohrParsed, '1\nsource xyz\nO 1.0 0.0 0.0\n', 'Bohr-to-Angstrom atom frame');
  assert.equal(bohrFrame.atomCount, 1); assert.ok(bohrFrame.maxCoordinateDelta < 2e-5);
});
