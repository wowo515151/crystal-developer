import test from 'node:test';
import assert from 'node:assert/strict';
import { atomVolumeBounds, fitVolumeCameraView, fullGridVolumeBounds, mergeVolumeBounds, visibleVolumeBounds } from '../dataviewer/orbitals/volume-fit.mjs';

function linearIndex(dimensions, x, y, z) { return x * dimensions[1] * dimensions[2] + y * dimensions[2] + z; }

test('volume bounds follow threshold-active noncubic affine grid voxels and include one interpolation cell', () => {
  const dimensions = [7, 5, 3]; const values = new Float32Array(dimensions.reduce((a, b) => a * b, 1));
  values[linearIndex(dimensions, 3, 2, 1)] = 1;
  const grid = { dimensions, origin: [10, 20, 30], axes: [[2, 0, 0], [0, 1, 0], [0, 0, 0.5]] };
  const bounds = visibleVolumeBounds(grid, values, { mode: 'phase', signed: true, isovalue: 0.5 });
  assert.equal(bounds.visibleVoxelCount, 1);
  assert.deepEqual(bounds.indexMin, [2, 1, 0]);
  assert.deepEqual(bounds.indexMax, [4, 3, 2]);
  assert.deepEqual(bounds.min, [14, 21, 30]);
  assert.deepEqual(bounds.max, [18, 23, 31]);
  assert.equal(values[linearIndex(dimensions, 3, 2, 1)], 1, 'bounds analysis does not alter source scalar values');
});

test('full grid reference corners and atom fit radius use the renderer coordinate frame and zoomTo extent', () => {
  const grid = { dimensions: [3, 2, 4], origin: [1, 2, 3], axes: [[1, 0, 0], [0.25, 2, 0], [0, 0, -0.5]] };
  assert.deepEqual(fullGridVolumeBounds(grid), { min: [1, 2, 1.5], max: [3.25, 4, 3] });
  const cross = atomVolumeBounds([{ x: -1, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: -1, z: 0 }, { x: 0, y: 1, z: 0 }], 0.25);
  assert.equal(cross.fitRadius, 1, 'the sparse atom set radius is smaller than the bounding-box corner radius');
});

test('cloud bounds use the same transfer-function deadband, include negative signed lobes, and do not include transparent tails', () => {
  const dimensions = [5, 3, 2]; const values = new Float32Array(dimensions.reduce((a, b) => a * b, 1)).fill(0.01);
  values[linearIndex(dimensions, 1, 1, 0)] = -1;
  values[linearIndex(dimensions, 4, 2, 1)] = 0.029;
  const grid = { dimensions, origin: [0, 0, 0], axes: [[0.25, 0, 0], [0, 0.5, 0], [0, 0, 1]] };
  const bounds = visibleVolumeBounds(grid, values, { mode: 'cloud', signed: true, isovalue: 0.03 });
  assert.equal(bounds.cutoff, 0.0294);
  assert.equal(bounds.visibleVoxelCount, 1);
  assert.deepEqual(bounds.indexMin, [0, 0, 0]);
  assert.deepEqual(bounds.indexMax, [2, 2, 1]);
  assert.deepEqual(bounds.min, [0, 0, 0]);
  assert.deepEqual(bounds.max, [0.5, 1, 1]);
});

test('camera bounds union visible field and real atoms, fit portrait aspect, and preserve camera rotation', () => {
  const atoms = atomVolumeBounds([{ x: -1, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }]);
  assert.equal(atoms.fitRadius, 5, 'the reference radius matches the pinned renderer default zoomTo minimum');
  const field = { min: [-4, -2, -1], max: [4, 2, 1] };
  const combined = mergeVolumeBounds(atoms, field);
  assert.deepEqual(combined, field);
  const baseline = [0, 0, 0, -90, 0.1, 0.2, 0.3, 0.9];
  const portrait = fitVolumeCameraView({ baseView: baseline, baseDistance: 50, referenceBounds: atoms, referenceRadius: atoms.fitRadius, targetBounds: combined,
    currentAspect: 0.6 });
  const portraitRepeat = fitVolumeCameraView({ baseView: baseline, baseDistance: 50, referenceBounds: atoms, referenceRadius: atoms.fitRadius, targetBounds: combined,
    currentAspect: 0.6 });
  const landscape = fitVolumeCameraView({ baseView: baseline, baseDistance: 50, referenceBounds: atoms, referenceRadius: atoms.fitRadius, targetBounds: combined,
    currentAspect: 1.5 });
  assert.ok(portrait.distance > landscape.distance, 'portrait aspect increases camera-to-model distance based on available width');
  assert.equal(portraitRepeat.distance, portrait.distance, 'the same saved baseline yields an idempotent refit instead of cumulative zoom');
  assert.equal(portrait.view[3], baseline[3], 'fit does not treat rotation-group z translation as camera distance');
  assert.deepEqual(portrait.view.slice(4), baseline.slice(4), 'fitting retains the user/source camera quaternion');
  assert.deepEqual(portrait.view.slice(0, 3), [0, 0, 0]);
  assert.deepEqual(baseline, [0, 0, 0, -90, 0.1, 0.2, 0.3, 0.9], 'fit does not mutate the saved baseline view');
});

test('field-only camera fit remains bounded and rejects malformed grid or viewport inputs', () => {
  const values = Float32Array.from([0, 0, 1, 0, 0, 0, 0, 0]);
  const grid = { dimensions: [2, 2, 2], origin: [-1, 0, 1], axes: [[0.5, 0, 0], [0, 0.5, 0], [0, 0, 0.5]] };
  const field = visibleVolumeBounds(grid, values, { mode: 'density', isovalue: 0.5 });
  const fit = fitVolumeCameraView({ baseView: [0, 0, 0, -100, 0, 0, 0, 1], baseDistance: 100, referenceBounds: field, targetBounds: field,
    currentAspect: 0.65 });
  assert.ok(fit.view.every(Number.isFinite));
  assert.throws(() => visibleVolumeBounds({ ...grid, dimensions: [2, 2] }, values, { mode: 'density', isovalue: 0.5 }), /valid affine/u);
  assert.throws(() => fitVolumeCameraView({ baseView: [0, 0, 0, 10], baseDistance: 10, referenceBounds: field, targetBounds: field, currentAspect: 1 }), /invalid/u);
  assert.throws(() => fitVolumeCameraView({ baseView: [0, 0, 0, 10, 0, 0, 0, 1], referenceBounds: field, targetBounds: field, currentAspect: 1 }), /invalid/u);
});
