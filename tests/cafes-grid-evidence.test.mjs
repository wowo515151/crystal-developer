import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { summarizeCafesGridEvidence } from '../packages/data/src/cafes-grid-evidence.mjs';

const hashBytes = bytes => createHash('sha256').update(bytes).digest('hex');
const axes = [[0.529177210903, 0, 0], [0, 0.529177210903, 0], [0, 0, 0.529177210903]];
const origin = [0, 0, 0], dimensions = [2, 2, 2];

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

test('density keeps signed samples and reports only an unqualified finite-grid integral', async () => {
  const values = Float64Array.from(Array(8).fill(0.125));
  const result = await summarizeCafesGridEvidence({ values, axes, origin, dimensions,
    coordinateUnits: 'angstrom', kind: 'ccsd-density', hashBytes });
  assert.ok(Math.abs(result.finiteGridIntegralElectronCount - 1) < 1e-12);
  assert.match(result.normalizationStatus, /no declared quadrature error/u);
  const negated = await summarizeCafesGridEvidence({ values: Float64Array.from(Array(8).fill(-0.125)), axes, origin, dimensions,
    coordinateUnits: 'angstrom', kind: 'ccsd-density', hashBytes });
  assert.notEqual(result.gridComparisonSHA256, negated.gridComparisonSHA256);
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
});
