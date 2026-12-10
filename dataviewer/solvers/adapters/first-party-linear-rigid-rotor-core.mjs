import { symmetricEigenDecomposition } from './first-party-symmetric-eigen.mjs';
import { calculateFirstPartyMassProperties } from './first-party-mass-properties.mjs';
import { validateFirstPartyLinearRigidRotorInput } from './first-party-linear-rigid-rotor-contract.mjs';

const LINEARITY_RELATIVE_TOLERANCE = 1e-10;
const PLANCK_JOULE_SECOND = 6.62607015e-34;
const SPEED_OF_LIGHT_METRE_PER_SECOND = 299792458;
const ATOMIC_MASS_CONSTANT_KILOGRAM = 1.66053906892e-27;
const ANGSTROM_METRE = 1e-10;
const DALTON_ANGSTROM2_TO_KG_METRE2 = ATOMIC_MASS_CONSTANT_KILOGRAM * ANGSTROM_METRE ** 2;

function metric(label, value, units) { return { label, value, units }; }

export function calculateFirstPartyLinearRigidRotor(untrustedInput) {
  const input = validateFirstPartyLinearRigidRotorInput(untrustedInput);
  const properties = calculateFirstPartyMassProperties(input);
  const { count, totalMass, centerOfMass, centeredCoordinates, tensor, infinityNorm } = properties;
  if (!Number.isFinite(totalMass) || totalMass <= 0 || totalMass > 640_000) {
    throw new RangeError('Total supplied mass is outside the finite model bound.');
  }
  if (!(infinityNorm > 0) || !Number.isFinite(infinityNorm)) {
    throw new RangeError('A positive finite inertia tensor is required for a linear rotor.');
  }

  // Normalize before Jacobi decomposition. Its fixed max(1, matrixScale)
  // convergence threshold is appropriate for bounded legacy descriptors but
  // would erase physically meaningful small tensors here.
  const normalizedTensor = tensor.flat().map(value => value / infinityNorm);
  if (!normalizedTensor.every(Number.isFinite)) throw new RangeError('Normalized inertia tensor is non-finite.');
  const eigen = symmetricEigenDecomposition(normalizedTensor, 3);
  const normalizedMoments = eigen.eigenvalues;
  if (!normalizedMoments.every(Number.isFinite)
    || normalizedMoments[0] > normalizedMoments[1] || normalizedMoments[1] > normalizedMoments[2]) {
    throw new Error('Normalized principal moments are not finite and sorted ascending.');
  }
  if (normalizedMoments[0] < -LINEARITY_RELATIVE_TOLERANCE) {
    throw new RangeError('Normalized inertia tensor has a negative principal moment beyond the frozen PSD tolerance.');
  }
  const perpendicularMeanNormalized = (normalizedMoments[1] + normalizedMoments[2]) / 2;
  if (!(perpendicularMeanNormalized > 0) || !Number.isFinite(perpendicularMeanNormalized)) {
    throw new RangeError('A positive finite perpendicular moment is required for a linear rotor.');
  }
  const linearityResidual = Math.max(
    Math.abs(normalizedMoments[0]),
    Math.abs(normalizedMoments[2] - normalizedMoments[1]),
  ) / perpendicularMeanNormalized;
  if (!Number.isFinite(linearityResidual)) throw new RangeError('Linearity residual is non-finite.');
  if (linearityResidual > LINEARITY_RELATIVE_TOLERANCE) {
    throw new RangeError(`Supplied point masses are not linear within relative residual ${LINEARITY_RELATIVE_TOLERANCE}.`);
  }

  const perpendicularMomentDaltonAngstrom2 = infinityNorm * perpendicularMeanNormalized;
  const momentSI = perpendicularMomentDaltonAngstrom2 * DALTON_ANGSTROM2_TO_KG_METRE2;
  if (!(perpendicularMomentDaltonAngstrom2 > 0) || !Number.isFinite(perpendicularMomentDaltonAngstrom2)
    || !(momentSI > 0) || !Number.isFinite(momentSI)) {
    throw new RangeError('Perpendicular moment is zero, non-finite, or unrepresentable in SI units.');
  }
  const rotationalConstantCmInverse = PLANCK_JOULE_SECOND
    / (8 * Math.PI ** 2 * (100 * SPEED_OF_LIGHT_METRE_PER_SECOND) * momentSI);
  if (!(rotationalConstantCmInverse > 0) || !Number.isFinite(rotationalConstantCmInverse)) {
    throw new RangeError('Rigid-rotor constant is zero, non-finite, or unrepresentable.');
  }

  const levels = Array.from({ length: input.maximumJ + 1 }, (_, J) => {
    const energyCmInverse = rotationalConstantCmInverse * J * (J + 1);
    if (!Number.isFinite(energyCmInverse)) throw new RangeError('Rigid-rotor level is non-finite.');
    return { J, energyCmInverse };
  });
  const adjacentLevelGaps = Array.from({ length: input.maximumJ }, (_, lowerJ) => {
    const upperJ = lowerJ + 1;
    const gapCmInverse = rotationalConstantCmInverse * 2 * (lowerJ + 1);
    if (!(gapCmInverse > 0) || !Number.isFinite(gapCmInverse)) throw new RangeError('Adjacent level gap is non-finite.');
    return { lowerJ, upperJ, gapCmInverse };
  });
  const maxMass = Math.max(...input.massesDalton);
  const relativeMasses = input.massesDalton.map(mass => mass / maxMass);
  if (!relativeMasses.every(value => Number.isFinite(value) && value > 0 && value <= 1)) {
    throw new Error('Relative supplied-mass display values are invalid.');
  }

  return {
    summary: `Ideal linear rigid-rotor levels for ${count} caller-supplied point masses through J=${input.maximumJ}.`,
    metrics: [
      metric('Site count', count, 'sites'),
      metric('Total supplied mass', totalMass, 'Da'),
      metric('Perpendicular moment mean', perpendicularMomentDaltonAngstrom2, 'Da Å²'),
      metric('Rigid-rotor constant B', rotationalConstantCmInverse, 'cm⁻¹'),
      metric('Relative linearity residual', linearityResidual, 'dimensionless'),
    ],
    rotor: {
      maximumJ: input.maximumJ,
      rotationalConstantCmInverse,
      levels,
      adjacentLevelGaps,
      linearityResidual,
      linearityTolerance: LINEARITY_RELATIVE_TOLERANCE,
      perpendicularMomentDaltonAngstrom2,
      normalizedPrincipalMoments: normalizedMoments,
      normalizedEigenResidual: eigen.maxResidual,
    },
    network: {
      label: `First-party ideal linear rigid rotor · ${input.name}`,
      nodeCoordinatesAngstrom: centeredCoordinates,
      nodeLabels: [...input.siteLabels],
      edges: [],
      nodeValues: relativeMasses,
      coordinatesMeaning: 'Caller-supplied coordinates translated by the supplied-mass center of mass only; no rotation or bonds are inferred.',
      nodeValueMeaning: 'relative supplied mass m_i/max(m); display only, not physical atomic radius or size',
      edgeMeaning: 'No graph edges; no bonds are inferred.',
    },
    provenance: {
      engine: 'First-party double-precision symmetric Jacobi eigensolver on inertia tensor normalized by its infinity norm',
      method: 'supplied point-mass center of mass, inertia tensor, normalized linearity residual, ideal linear rigid-rotor B J(J+1) level ladder',
      massSource: 'caller-supplied positive masses; no element or isotope lookup',
      coordinateUnits: 'Å',
      massUnits: 'Da',
      inertiaUnits: 'Da Å²',
      rotorConstantUnits: 'cm⁻¹',
      constants: 'h and c exact SI values; atomic mass constant from CODATA 2022 with relative standard uncertainty 3.1e-10',
      linearityPolicy: `accept when max(|lambda_min|, |lambda_max-lambda_middle|)/mean(lambda_middle,lambda_max) <= ${LINEARITY_RELATIVE_TOLERANCE} after scale normalization`,
      tableMeaning: 'Mathematical ideal rigid-rotor level values and adjacent energy gaps only; they are not allowed or observable spectral lines.',
      excludedPhysics: 'No dipole or selection rule, intensity, population, spin weight, vibration, centrifugal distortion, bond inference, geometry optimization, or experimental/accuracy claim.',
    },
  };
}
