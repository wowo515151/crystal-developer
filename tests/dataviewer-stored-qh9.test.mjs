import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateStoredQh9AtPoint, evaluateStoredQh9Mo, evaluateStoredQh9CcsdDensity,
  storedQh9Cube, STORED_QH9_LIMITS } from '../dataviewer/orbitals/stored-qh9.mjs';
import { parseCube } from '../dataviewer/orbitals/volume.mjs';

const gaussian = (schemaOverrides = {}) => ({
  schema: 'crystal-developer.stored-qh9-spatial-molecular.v1',
  source: { provider: 'CAFES-QM9', moleculeId: 'qm9_000001', sampleId: 'qm9_000001:frame-000217',
    shardSHA256: 'a'.repeat(64), license: 'CC BY 4.0', geometryBinding: 'source HF/CCSD geometry' },
  coordinateUnits: 'angstrom', aoConvention: 'qh9', basisFunctions: 14,
  aoLabels: ['0:C:1s','0:C:2py','0:C:2pz','0:C:2px','0:C:3dxy','0:C:3dyz','0:C:3dz^2','0:C:3dxz','0:C:3dx2-y2',
    '1:H:1s','1:H:2py','1:H:2pz','1:H:2px','1:H:2s'],
  aoSourceIndices: [0,2,3,1,4,5,6,7,8,9,11,12,10,13], aoPhaseSigns: Array(14).fill(1),
  atoms: [{ atomicNumber: 6, positionAngstrom: [0,0,0] }, { atomicNumber: 1, positionAngstrom: [0.529177210903, 0.529177210903, 0.529177210903] }],
  shells: [
    { atomIndex: 0, angular: 'S', aoIndices: [0], primitives: [{ exponent: 0.8, coefficient: 0.4 }, { exponent: 0.2, coefficient: 1 }] },
    { atomIndex: 0, angular: 'P', aoIndices: [3,1,2], primitives: [{ exponent: 0.6, coefficient: 1 }] },
    { atomIndex: 0, angular: 'D', aoIndices: [4,5,6,7,8], components: ['dxy','dyz','dz2','dxz','dx2-y2'], primitives: [{ exponent: 0.5, coefficient: 1 }] },
    { atomIndex: 1, angular: 'S', aoIndices: [9], primitives: [{ exponent: 0.7, coefficient: 1 }] },
    { atomIndex: 1, angular: 'P', aoIndices: [12,10,11], primitives: [{ exponent: 0.4, coefficient: 1 }] },
    { atomIndex: 1, angular: 'S', aoIndices: [13], primitives: [{ exponent: 0.12, coefficient: 0.1 }] },
  ],
  molecularOrbitals: [{ sourceIndex: 1, sourceOccupation: 0, energyHartree: 0.25, coefficients: [0,0,0,0,1,0,0,0,0,0,0,0,0,0] },
    { sourceIndex: 2, sourceOccupation: 2, energyHartree: -0.5, coefficients: [0,0,0,1,0,0,0,0,0,0,0,0,0,0] }],
  densityMatrixCCSD: Array.from({ length: 14 }, (_, i) => Array.from({ length: 14 }, (_, j) => i === j ? (i === 0 || i === 9 ? 1 : 0) : 0)),
  densityConvention: 'source spin-summed unrelaxed CCSD 1-RDM',
  ...schemaOverrides,
});

test('evaluates normalized S/P/real-spherical-D basis without solving and preserves signed MO lobes', () => {
  const data = gaussian();
  // Source QH9 label order is py,pz,px while the shell maps function values to
  // those source AO indices. The p-x orbital must change sign across x=0.
  const left = evaluateStoredQh9AtPoint(data, 2, [-0.3, 0.2, 0.1]);
  const right = evaluateStoredQh9AtPoint(data, 2, [0.3, 0.2, 0.1]);
  assert.equal(left.sourceOccupation, 2);
  assert.ok(left.signedAmplitudeBohrMinusThreeHalves < 0);
  assert.ok(right.signedAmplitudeBohrMinusThreeHalves > 0);
  const dPositive = evaluateStoredQh9AtPoint(data, 1, [0.2, 0.2, 0.1]);
  const dNegative = evaluateStoredQh9AtPoint(data, 1, [0.2, -0.2, 0.1]);
  assert.ok(dPositive.signedAmplitudeBohrMinusThreeHalves * dNegative.signedAmplitudeBohrMinusThreeHalves < 0);
  assert.ok(dPositive.rhoCCSDSpinSummedUnrelaxedElectronsPerBohr3 >= 0);
});

test('builds bounded source RHF MO and CCSD-density CUBEs with the matching XYZ frame', async () => {
  const data = gaussian();
  const policy = { spacingBohr: 0.5, marginBohr: 1.5, maxDimension: 16, maxVoxels: 4096 };
  const mo = await evaluateStoredQh9Mo(data, 2, policy);
  const moCube = parseCube(storedQh9Cube(data, mo));
  assert.equal(moCube.atoms.length, data.atoms.length);
  assert.equal(moCube.voxelCount, mo.voxelCount);
  assert.ok(mo.minimum < 0 && mo.maximum > 0);
  const density = await evaluateStoredQh9CcsdDensity(data, policy);
  const densityCube = parseCube(storedQh9Cube(data, density));
  assert.equal(densityCube.atoms.length, data.atoms.length);
  assert.equal(densityCube.voxelCount, density.voxelCount);
  assert.equal(density.valueUnits, 'electron/bohr^3');
  assert.ok(density.minimum >= -1e-12);
  assert.ok(density.maximum > 0);
  assert.ok(density.voxelCount <= STORED_QH9_LIMITS.maxGridVoxels);
});

test('rejects malformed source AO ownership/order, duplicate MO indices, and non-symmetric density', async () => {
  const wrongD = gaussian(); wrongD.shells[2].components[0] = 'dyz';
  await assert.rejects(evaluateStoredQh9Mo(wrongD, 1), /d shell.*order/iu);
  const wrongMap = gaussian(); wrongMap.shells[1].aoIndices[0] = 0;
  await assert.rejects(evaluateStoredQh9Mo(wrongMap, 1), /duplicated or outside/iu);
  const wrongOwner = gaussian(); wrongOwner.shells[3].atomIndex = 0;
  await assert.rejects(evaluateStoredQh9Mo(wrongOwner, 1), /label does not match its source atom/iu);
  const wrongRadial = gaussian(); wrongRadial.aoLabels[13] = '1:H:1s';
  await assert.rejects(evaluateStoredQh9Mo(wrongRadial, 1), /source shell .* duplicated/iu);
  const duplicateMo = gaussian(); duplicateMo.molecularOrbitals[1].sourceIndex = 1;
  await assert.rejects(evaluateStoredQh9Mo(duplicateMo, 1), /MO indices are duplicated/iu);
  const wrongDensity = gaussian(); wrongDensity.densityMatrixCCSD[0][1] = 0.1;
  await assert.rejects(evaluateStoredQh9CcsdDensity(wrongDensity), /not symmetric/iu);
});

test('honors abort during the responsive field evaluation', async () => {
  const data = gaussian(); const controller = new AbortController();
  const operation = evaluateStoredQh9Mo(data, 2, { spacingBohr: 0.12, marginBohr: 2, maxDimension: 32, maxVoxels: 32768, signal: controller.signal });
  setTimeout(() => controller.abort(), 0);
  await assert.rejects(operation, { name: 'AbortError' });
});
