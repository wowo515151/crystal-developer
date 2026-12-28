import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { summarizeCafesGridEvidence } from '../packages/data/src/cafes-grid-evidence.mjs';

const hashBytes = bytes => createHash('sha256').update(bytes).digest('hex');
const axes = [[0.529177210903, 0, 0], [0, 0.529177210903, 0], [0, 0, 0.529177210903]];
const origin = [0, 0, 0], dimensions = [2, 2, 2];
const densityGrid = (shape, fn, gridAxes = axes) => {
  const values = [];
  for (let i = 0; i < shape[0]; i++) for (let j = 0; j < shape[1]; j++)
    for (let k = 0; k < shape[2]; k++) values.push(fn(i, j, k));
  return summarizeCafesGridEvidence({ values, axes: gridAxes, origin, dimensions: shape,
    coordinateUnits: 'angstrom', kind: 'ccsd-density', hashBytes });
};

test('whole-grid orbital fingerprint is invariant to global phase and retains relative signs', async () => {
  const left = await summarizeCafesGridEvidence({ values: Float64Array.from([0, 0, 0.5, -2, 4, 1, 2, 3]),
    axes, origin, dimensions, coordinateUnits: 'angstrom', kind: 'rhf-mo', hashBytes });
  const negated = await summarizeCafesGridEvidence({ values: Float64Array.from([-0, -0, -0.5, 2, -4, -1, -2, -3]),
    axes, origin, dimensions, coordinateUnits: 'angstrom', kind: 'rhf-mo', hashBytes });
  const localFlip = await summarizeCafesGridEvidence({ values: Float64Array.from([0, 0, 0.5, 2, 4, 1, 2, 3]),
    axes, origin, dimensions, coordinateUnits: 'angstrom', kind: 'rhf-mo', hashBytes });
  assert.equal(left.gridComparisonSHA256, negated.gridComparisonSHA256);
  assert.equal(left.gridDefinitionSHA256, negated.gridDefinitionSHA256);
  assert.notEqual(left.gridComparisonSHA256, localFlip.gridComparisonSHA256);
  assert.ok(Math.abs(left.voxelVolumeBohr3 - 1) < 1e-12);
  assert.equal('finiteGridIntegralElectronCount' in left, false);
});

test('constant signed density separates raw samples from nested volume-weighted integrals', async () => {
  const result = await densityGrid([2, 2, 2], () => 0.125);
  assert.equal(result.rawSampleSum, 1);
  assert.ok(Math.abs(result.finiteGridIntegralElectronCount - 0.125) < 1e-12);
  assert.ok(Math.abs(result.nestedQuadrature.coarse.finiteGridIntegralElectronCount - 0.125) < 1e-12);
  assert.ok(Math.abs(result.nestedQuadrature.fine.finiteGridIntegralElectronCount - 0.125) < 1e-12);
  assert.equal(result.nestedQuadrature.absoluteCoarseFineDifferenceElectronCount, 0);
  assert.equal(result.nestedQuadrature.relativeCoarseFineDifference, 0);
  assert.match(result.normalizationStatus, /physical error, source rights, and convergence remain unverified/u);
  const negated = await summarizeCafesGridEvidence({ values: Float64Array.from(Array(8).fill(-0.125)), axes, origin, dimensions,
    coordinateUnits: 'angstrom', kind: 'ccsd-density', hashBytes });
  assert.notEqual(result.gridComparisonSHA256, negated.gridComparisonSHA256);
});

test('nested stride-two tensor trapezoid exactly integrates linear and mixed axes on even dimensions', async () => {
  const result = await densityGrid([4, 3, 2], (x, y, z) => 1 + x + 2 * y + 3 * z + x * y + x * z + y * z + x * y * z);
  // Multilinear functions are exact under tensor-product trapezoid on the [0,3]×[0,2]×[0,1] domain.
  assert.ok(Math.abs(result.nestedQuadrature.coarse.finiteGridIntegralElectronCount - 57) < 1e-12);
  assert.ok(Math.abs(result.nestedQuadrature.fine.finiteGridIntegralElectronCount - 57) < 1e-12);
  assert.equal(result.nestedQuadrature.absoluteCoarseFineDifferenceElectronCount, 0);
  assert.match(result.nestedQuadrature.evenDimensionTerminalInterval, /last coarse interval is one grid step/u);
});

test('curved axis reports a nonzero coarse/fine convergence indicator, not a bound', async () => {
  const result = await densityGrid([4, 2, 2], x => x * x);
  assert.ok(Math.abs(result.nestedQuadrature.coarse.finiteGridIntegralElectronCount - 10.5) < 1e-12);
  assert.ok(Math.abs(result.nestedQuadrature.fine.finiteGridIntegralElectronCount - 9.5) < 1e-12);
  assert.equal(result.nestedQuadrature.absoluteCoarseFineDifferenceElectronCount, 1);
  assert.ok(result.nestedQuadrature.relativeCoarseFineDifference > 0);
  assert.match(result.nestedQuadrature.interpretation, /not a physical error bound/u);
});

test('negative orientation in axes uses absolute physical voxel volume', async () => {
  const reflected = [[-axes[0][0], 0, 0], [0, axes[1][1], 0], [0, 0, axes[2][2]]];
  const result = await densityGrid([2, 2, 2], () => 1, reflected);
  assert.ok(Math.abs(result.voxelVolumeBohr3 - 1) < 1e-12);
  assert.ok(Math.abs(result.finiteGridIntegralElectronCount - 1) < 1e-12);
});

test('rejects invalid grid identity, unsupported coordinate units and all-zero orbitals', async () => {
  await assert.rejects(summarizeCafesGridEvidence({ values: Float64Array.from([1, Infinity]), axes, origin, dimensions,
    coordinateUnits: 'angstrom', kind: 'rhf-mo', hashBytes }), { code: 'DATA_CORRUPT' });
  await assert.rejects(summarizeCafesGridEvidence({ values: Array(8).fill(1), axes, origin, dimensions,
    coordinateUnits: 'bohr', kind: 'rhf-mo', hashBytes }), { code: 'DATA_CORRUPT' });
  await assert.rejects(summarizeCafesGridEvidence({ values: Array(8).fill(0), axes, origin, dimensions,
    coordinateUnits: 'angstrom', kind: 'rhf-mo', hashBytes }), { code: 'DATA_CORRUPT' });
  await assert.rejects(summarizeCafesGridEvidence({ values: [1], axes: [[1, 0, 0], [2, 0, 0], [0, 0, 1]],
    origin, dimensions, coordinateUnits: 'angstrom', kind: 'rhf-mo', hashBytes }), { code: 'DATA_CORRUPT' });
  await assert.rejects(summarizeCafesGridEvidence({ values: Array(8).fill(1), axes, origin, dimensions: [2, 2, 3],
    coordinateUnits: 'angstrom', kind: 'ccsd-density', hashBytes }), { code: 'DATA_CORRUPT' });
  await assert.rejects(summarizeCafesGridEvidence({ values: Array(8).fill(1), axes: [[1, 0, 0], [2, 0, 0], [0, 0, 1]], origin, dimensions,
    coordinateUnits: 'angstrom', kind: 'ccsd-density', hashBytes }), { code: 'DATA_CORRUPT' });
});

test('grid identity changes with origin while global orbital phase remains canonicalized', async () => {
  const left = await summarizeCafesGridEvidence({ values: Array(8).fill(1), axes, origin, dimensions,
    coordinateUnits: 'angstrom', kind: 'rhf-mo', hashBytes });
  const stale = await summarizeCafesGridEvidence({ values: Array(8).fill(-1), axes, origin: [0.25, 0, 0], dimensions,
    coordinateUnits: 'angstrom', kind: 'rhf-mo', hashBytes });
  assert.equal(left.gridComparisonSHA256, stale.gridComparisonSHA256);
  assert.notEqual(left.gridDefinitionSHA256, stale.gridDefinitionSHA256);
});

test('caller mutation while digest is pending cannot split fingerprint identity from quadrature snapshot', async () => {
  const values = Float64Array.from({ length: 16 }, (_, index) => index / 8);
  const gridAxes = axes.map(row => [...row]), gridOrigin = [...origin], shape = [4, 2, 2];
  const expected = await summarizeCafesGridEvidence({ values: Float64Array.from(values), axes: gridAxes.map(row => [...row]),
    origin: [...gridOrigin], dimensions: [...shape], coordinateUnits: 'angstrom', kind: 'ccsd-density', hashBytes });
  let enterDigest, releaseDigest;
  const entered = new Promise(resolve => { enterDigest = resolve; });
  const gate = new Promise(resolve => { releaseDigest = resolve; });
  let digestCount = 0;
  const delayedHash = async bytes => {
    digestCount++;
    if (digestCount === 1) { enterDigest(); await gate; }
    return hashBytes(bytes);
  };
  const pending = summarizeCafesGridEvidence({ values, axes: gridAxes, origin: gridOrigin, dimensions: shape,
    coordinateUnits: 'angstrom', kind: 'ccsd-density', hashBytes: delayedHash });
  await entered;
  values.fill(800);
  gridAxes[0][0] *= 3;
  gridOrigin[0] = 19;
  shape[0] = 2;
  releaseDigest();
  const actual = await pending;
  assert.equal(digestCount, 2);
  assert.deepEqual(actual, expected);
});
