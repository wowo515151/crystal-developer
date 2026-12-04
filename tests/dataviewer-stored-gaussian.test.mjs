import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateStoredGaussianMo, storedGaussianCube, STORED_GAUSSIAN_LIMITS } from '../dataviewer/orbitals/stored-gaussian.mjs';
import { parseCube } from '../dataviewer/orbitals/volume.mjs';

function payload(overrides = {}) {
  return {
    schema: 'crystal-developer.stored-gaussian-sp-mo.v1',
    source: { provider: 'ioChem-BD PubChemDFT', itemId: 'fixture-1', outputSHA256: 'a'.repeat(64),
      geometryBinding: 'Input orientation preceding selected MO table' },
    coordinateUnits: 'angstrom', basisFunctions: 4,
    atoms: [{ atomicNumber: 1, positionAngstrom: [0, 0, 0] }],
    aoLabels: ['1:1S', '1:2PX', '1:2PY', '1:2PZ'],
    shells: [
      { atomIndex: 0, angular: 'S', aoIndices: [0], primitives: [{ exponent: 1, coefficient: 1 }] },
      { atomIndex: 0, angular: 'P', aoIndices: [1, 2, 3], primitives: [{ exponent: 0.5, coefficient: 1 }] },
    ],
    molecularOrbitals: [
      { sourceIndex: 1, occupancyMarker: 'O', eigenvalueSourceUnits: -0.5, coefficients: [1, 0, 0, 0] },
      { sourceIndex: 2, occupancyMarker: 'V', eigenvalueSourceUnits: 0.1, coefficients: [0, 1, 0, 0] },
    ],
    ...overrides,
  };
}

test('evaluates the selected stored MO and serializes a parseable Bohr CUBE without a solver', async () => {
  const data = payload();
  const evaluated = await evaluateStoredGaussianMo(data, 2, { spacingBohr: 0.6, marginBohr: 1.2,
    maxDimension: 12, maxVoxels: 1728, yieldEverySlices: 2 });
  assert.equal(evaluated.sourceIndex, 2);
  assert.equal(evaluated.occupancyMarker, 'V');
  assert.equal(evaluated.valueUnits, 'bohr^-3/2');
  assert.ok(evaluated.values.some(value => value < 0));
  assert.ok(evaluated.values.some(value => value > 0));
  assert.ok(evaluated.values.every(Number.isFinite));
  assert.ok(evaluated.voxelCount <= STORED_GAUSSIAN_LIMITS.maxGridVoxels);
  const parsed = parseCube(storedGaussianCube(data, evaluated, { label: 'source item 1' }));
  assert.deepEqual(parsed.dimensions, evaluated.dimensions);
  assert.equal(parsed.voxelCount, evaluated.voxelCount);
  assert.equal(parsed.atoms.length, 1);
  assert.equal(parsed.atoms[0].atomicNumber, 1);
  assert.ok(Math.abs(parsed.origin[0] - evaluated.originBohr[0] * 0.529177210903) < 1e-5);
});

test('rejects missing MO indexes and malformed AO mappings', async () => {
  await assert.rejects(evaluateStoredGaussianMo(payload(), 99), /not present/);
  const malformed = payload(); malformed.shells[1].aoIndices[2] = 1;
  await assert.rejects(evaluateStoredGaussianMo(malformed, 1), /duplicated or outside/);
});

test('honors caller cancellation before and during the bounded evaluation', async () => {
  const before = new AbortController(); before.abort();
  await assert.rejects(evaluateStoredGaussianMo(payload(), 1, { signal: before.signal }), { name: 'AbortError' });
  const during = new AbortController();
  const operation = evaluateStoredGaussianMo(payload(), 1, { signal: during.signal, yieldEverySlices: 1,
    spacingBohr: 0.25, marginBohr: 2.5, maxDimension: 24, maxVoxels: 13_824 });
  setTimeout(() => during.abort(), 0);
  await assert.rejects(operation, { name: 'AbortError' });
});
