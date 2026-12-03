import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCube, parseOpenDx, singleFieldCube, VOLUME_LIMITS } from '../dataviewer/orbitals/volume.mjs';

const multiOrbitalCube = [
  'Reference cube', 'multi-orbital header',
  '-1 1 2 3',
  '2 1 0 0',
  '2 0 1 0',
  '2 0 0 1',
  '6 0 1 2 3',
  '2 5 7',
  '1 11 2 12 3 13 4 14 5 15 6 16 7 17 8 18',
].join('\n');

test('CUBE parser retains the complete bohr grid, atom coordinates, and multiple orbital IDs', () => {
  const parsed = parseCube(multiOrbitalCube);
  assert.deepEqual(parsed.dimensions, [2, 2, 2]);
  assert.deepEqual(parsed.orbitalIds, [5, 7]);
  assert.equal(parsed.datasetCount, 2);
  assert.equal(parsed.valueCount, 16);
  assert.equal(parsed.voxelCount, 8);
  assert.equal(parsed.units, 'angstrom');
  [0.529177210903, 1.058354421806, 1.587531632709].forEach((value, index) => assert.ok(Math.abs(parsed.origin[index] - value) < 1e-12));
  assert.ok(Math.abs(parsed.axes[0][0] - 0.529177210903) < 1e-12);
  assert.equal(parsed.atoms[0].atomicNumber, 6);
  assert.equal(parsed.values[1], 11);
  const orbitalTwo = Float32Array.from({ length: parsed.voxelCount }, (_, index) => parsed.values[index * 2 + 1]);
  const selected = parseCube(singleFieldCube(multiOrbitalCube, parsed, orbitalTwo, 1));
  assert.equal(selected.datasetCount, 1);
  assert.equal(selected.valueCount, 8);
  assert.deepEqual(Array.from(selected.values), [11, 12, 13, 14, 15, 16, 17, 18]);
  assert.equal(selected.inputUnits, 'bohr');
  selected.origin.forEach((value, index) => assert.ok(Math.abs(value - parsed.origin[index]) < 1e-8), 'canonical bohr output must preserve the parsed angstrom origin');
  parsed.axes.forEach((axis, index) => axis.forEach((value, component) => assert.ok(Math.abs(selected.axes[index][component] - value) < 1e-9)));
  selected.atoms[0].position.forEach((value, index) => assert.ok(Math.abs(value - parsed.atoms[0].position[index]) < 1e-8), 'canonical bohr output must preserve source atom positions');
});

test('CUBE parser respects angstrom sign convention and rejects truncated or oversized fields', () => {
  const angstromCube = multiOrbitalCube.replace(/\n2 ([01])/g, '\n-2 $1');
  const parsed = parseCube(angstromCube);
  assert.ok(Math.abs(parsed.axes[0][0] - 1) < 1e-12);
  const canonical = parseCube(singleFieldCube(angstromCube, parsed, Float32Array.from([1,2,3,4,5,6,7,8])));
  assert.equal(canonical.inputUnits, 'bohr');
  assert.ok(Math.abs(canonical.axes[0][0] - 1) < 1e-8);
  canonical.origin.forEach((value, index) => assert.ok(Math.abs(value - parsed.origin[index]) < 1e-8), 'angstrom CUBE round-trip must preserve origin');
  parsed.axes.forEach((axis, index) => axis.forEach((value, component) => assert.ok(Math.abs(canonical.axes[index][component] - value) < 1e-8)));
  assert.throws(() => parseCube(multiOrbitalCube.replace('1 11 2 12 3 13 4 14 5 15 6 16 7 17 8 18', '1 11 2 12')), /declares 16 values/);
  assert.throws(() => parseCube(multiOrbitalCube.replace('2 1 0 0', '1001 1 0 0').replace('2 0 1 0', '1001 0 1 0').replace('2 0 0 1', '1001 0 0 1')), /1,000,000 voxels/);
  assert.throws(() => parseCube(multiOrbitalCube.replace('-1 1 2 3', '-1.5 1 2 3')), /atom count must be an integer/);
  assert.throws(() => parseCube(multiOrbitalCube.replace('2 1 0 0', '2.5 1 0 0')), /grid dimensions must be integers/);
  assert.throws(() => parseCube(multiOrbitalCube.replace('6 0 1 2 3', '6.5 0 1 2 3')), /atomic number must be an integer/);
  assert.throws(() => parseCube(multiOrbitalCube.replace('2 5 7', '2 5 7 9')), /orbital ID row contains extra tokens/);
  assert.throws(() => parseCube(multiOrbitalCube.replace('2 0 0 1', '2 0 1 0')), /grid axes are zero or singular/);
  const positiveNval = ['single-field CUBE', 'positive NVAL extension', '1 0 0 0', '2 1 0 0', '2 0 1 0', '2 0 0 1', '6 0 0 0 0', '2', '1 11 2 12 3 13 4 14 5 15 6 16 7 17 8 18'].join('\n');
  assert.throws(() => parseCube(positiveNval), /Positive-NATOMS CUBE NVAL>1 fields are unsupported/);
  assert.ok(VOLUME_LIMITS.maxTextBytes <= 32 * 1024 * 1024);
});

test('single-field canonical CUBE preserves every component of an oblique affine grid', () => {
  const oblique = multiOrbitalCube.replace('2 1 0 0', '2 1 0.1 0').replace('2 0 1 0', '2 0.2 1 0.3').replace('2 0 0 1', '2 0 0.4 1');
  const parsed = parseCube(oblique), values = Float32Array.from({ length: parsed.voxelCount }, (_, index) => index + 0.25);
  const canonical = parseCube(singleFieldCube(oblique, parsed, values, 0));
  assert.deepEqual(canonical.origin, parsed.origin);
  parsed.axes.forEach((axis, index) => axis.forEach((value, component) => assert.ok(Math.abs(canonical.axes[index][component] - value) < 1e-8)));
  canonical.atoms[0].position.forEach((value, index) => assert.ok(Math.abs(value - parsed.atoms[0].position[index]) < 1e-8));
  assert.deepEqual(Array.from(canonical.values), Array.from(values));
});

test('OpenDX parser retains grid shape and accepts standard metadata after values', () => {
  const dx = [
    'object 1 class gridpositions counts 2 2 2',
    'origin 0 0 0', 'delta 1 0 0', 'delta 0 1 0', 'delta 0 0 1',
    'object 2 class gridconnections counts 2 2 2',
    'object 3 class array type double rank 0 items 8 data follows',
    '0 1 2 3 4 5 6 7', 'attribute "dep" string "positions"',
    'object "density" class field', 'end',
  ].join('\n');
  const parsed = parseOpenDx(dx);
  assert.deepEqual(parsed.dimensions, [2, 2, 2]);
  assert.equal(parsed.voxelCount, 8);
  assert.deepEqual(Array.from(parsed.values), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.throws(() => parseOpenDx(dx.replace('rank 0 items 8', 'rank 1 items 8')), /vector and tensor arrays are not supported/);
  assert.throws(() => parseOpenDx(dx.replace('rank 0 items 8', 'rank 0 items 7')), /declares 7 items but grid contains 8 voxels/);
  assert.throws(() => parseOpenDx(dx.replace('rank 0 items 8 data follows', 'rank 0 items 8 data file density.bin')), /Binary OpenDX arrays are not supported/);
  assert.throws(() => parseOpenDx(dx.replace('delta 0 1 0', 'delta 0.2 1 0')), /oblique grids are not rendered/);
  assert.throws(() => parseOpenDx(dx.replace('delta 0 0 1', 'delta 0 0 0')), /grid axes are zero or singular/);
});
