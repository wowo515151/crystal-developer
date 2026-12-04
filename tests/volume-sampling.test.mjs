import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCube, sampleCubeText } from '../dataviewer/orbitals/volume.mjs';

function cube(dimensions = [5, 3, 3]) {
  const [nx, ny, nz] = dimensions;
  const lines = ['CUBE test', 'One atom; grid values encode x/y/z', '1 0 0 0',
    `${nx} 1 0 0`, `${ny} 0 1 0`, `${nz} 0 0 1`, '6 0 0 0 0 0'];
  const values = [];
  for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) values.push(100 * x + 10 * y + z);
  for (let i = 0; i < values.length; i += 6) lines.push(values.slice(i, i + 6).join(' '));
  return lines.join('\n') + '\n';
}

test('stride sampling keeps source scalar values at their exact renderer grid coordinates', () => {
  const sampled = sampleCubeText(cube(), { stride: 2 });
  const parsed = parseCube(sampled.text);
  assert.deepEqual(sampled.sourceDimensions, [5, 3, 3]);
  assert.deepEqual(sampled.dimensions, [3, 2, 2]);
  assert.deepEqual(parsed.dimensions, [3, 2, 2]);
  assert.deepEqual(Array.from(parsed.values), [0, 2, 20, 22, 200, 202, 220, 222, 400, 402, 420, 422]);
  for (const axis of parsed.axes) assert.ok(Math.abs(axis[axis.findIndex(value => value !== 0)] - 2 * 0.529177210903) < 1e-10);
  assert.equal(sampled.valuesUnchanged, true);
});

test('sampling rejects grids over the declared source and display bounds', () => {
  assert.throws(() => sampleCubeText(cube(), { maxSourceVoxels: 10 }), /source grid exceeds/u);
  assert.throws(() => sampleCubeText(cube(), { maxOutputVoxels: 4 }), /interactive renderer voxel limit/u);
});

test('sampling rejects truncated and nonfinite scalar data', () => {
  assert.throws(() => sampleCubeText(cube().replace(/\n\d+(?: \d+)*\n$/u, '\n')), /scalar count/u);
  assert.throws(() => sampleCubeText(cube().replace('0 1 2', '0 NaN 2')), /non-finite/u);
});
