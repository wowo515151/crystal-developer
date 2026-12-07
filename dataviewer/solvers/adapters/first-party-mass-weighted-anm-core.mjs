import { symmetricEigenDecomposition } from './first-party-symmetric-eigen.mjs';
import { buildFirstPartyMassWeightedANMModel, massWeightedANMOutputContract as OUTPUT } from './first-party-mass-weighted-anm-contract.mjs';

// Method verification (2026-12-07): mass weighting D0=M^-1/2 H0 M^-1/2
// and the square-root relation were checked against GROMACS NMA Eq.122:
// https://manual.gromacs.org/current/reference-manual/algorithms/normal-mode-analysis.html
// Here sqrt(springScale*lambda) is an uncalibrated angular-frequency factor
// for an original rest-contact model, not a physical or cyclic frequency.
// Exact tetrahedral spectra were independently checked by edge-Gram algebra.
const RIGID_ZERO_MODE_COUNT = 6;
const ZERO_RELATIVE_TOLERANCE = 1e-8;
const DEGENERACY_RELATIVE_TOLERANCE = 1e-8;

export function calculateFirstPartyMassWeightedANM(untrustedInput) {
  const model = buildFirstPartyMassWeightedANMModel(untrustedInput);
  const { input, siteCount, dimension, matrix, edges, infinityNorm } = model;
  const scale = Math.max(1, infinityNorm);
  const zeroTolerance = ZERO_RELATIVE_TOLERANCE * scale;
  const degeneracyTolerance = DEGENERACY_RELATIVE_TOLERANCE * scale;
  // The existing original eigensolver validates full-system norms,
  // orthogonality and residuals before it returns any eigenpair.
  const eigen = symmetricEigenDecomposition(matrix, dimension);
  const zeroIndices = [];
  for (let index = 0; index < eigen.eigenvalues.length; index += 1) {
    const value = eigen.eigenvalues[index];
    if (value < -zeroTolerance) throw new Error('Mass-weighted ANM Hessian has a negative eigenvalue outside scaled zero tolerance.');
    if (Math.abs(value) <= zeroTolerance) zeroIndices.push(index);
  }
  if (zeroIndices.length !== RIGID_ZERO_MODE_COUNT || zeroIndices.some((index, ordinal) => index !== ordinal)) {
    throw new RangeError('Connected mass-weighted ANM model must have exactly 6 rigid zero modes; extra floppy or missing modes are unsupported.');
  }
  const positive = eigen.eigenvalues.slice(RIGID_ZERO_MODE_COUNT);
  if (positive.length !== dimension - RIGID_ZERO_MODE_COUNT || positive.some(value => !Number.isFinite(value) || value <= zeroTolerance)) {
    throw new Error('Mass-weighted ANM positive spectrum is incomplete.');
  }
  if (input.modeCount < positive.length
    && Math.abs(positive[input.modeCount] - positive[input.modeCount - 1]) <= degeneracyTolerance) {
    throw new RangeError('Selected mass-weighted ANM modes would split a degenerate eigenvalue group.');
  }
  const selected = positive.slice(0, input.modeCount).map(value => input.springScale * value);
  const angularFactors = selected.map(value => Math.sqrt(value));
  const residual = input.springScale * eigen.maxResidual;
  const residualLimit = 1e-9 * Math.max(1, input.springScale * infinityNorm);
  if (!selected.every(value => Number.isFinite(value) && value > 0)
    || !angularFactors.every(value => Number.isFinite(value) && value > 0)
    || !Number.isFinite(residual) || residual < 0 || residual > residualLimit) {
    throw new Error('Mass-weighted ANM scaled output or residual is invalid.');
  }
  return {
    schema: 1,
    summary: `Original mass-weighted central-force network for ${siteCount} supplied sites and ${edges.length} spatial contacts. Reports ${input.modeCount} positive eigenvalues and relative model angular-frequency factors from supplied relative masses; no physical calibration or covariance is inferred.`,
    metrics: [
      { label: 'Site count', value: siteCount, units: 'supplied sites' },
      { label: 'Contact count', value: edges.length, units: 'undirected spatial contacts' },
      { label: 'Rigid zero mode count', value: RIGID_ZERO_MODE_COUNT, units: 'three translations and three rotations' },
      { label: 'Selected positive mode count', value: input.modeCount, units: 'modes' },
      ...selected.map((value, index) => ({ label: OUTPUT.eigenvaluePrefix + (index + 1), value, units: OUTPUT.eigenvalueUnits })),
      ...angularFactors.map((value, index) => ({ label: OUTPUT.angularFrequencyPrefix + (index + 1), value, units: OUTPUT.angularFrequencyUnits })),
      { label: OUTPUT.residualLabel, value: residual, units: OUTPUT.residualUnits },
    ],
    structure: null,
    network: {
      label: `Mass-weighted ANM supplied contact network - ${input.name}`,
      nodeCoordinatesAngstrom: input.coordinatesAngstrom.map(point => [...point]),
      nodeLabels: input.coordinatesAngstrom.map((_, index) => `S${index + 1}`),
      edges: edges.map(edge => [...edge]), nodeValues: null,
      nodeValueMeaning: OUTPUT.nodeValueMeaning,
      coordinatesMeaning: OUTPUT.coordinatesMeaning,
      edgeMeaning: OUTPUT.edgeMeaning,
    },
    provenance: {
      engine: OUTPUT.engine, method: OUTPUT.method, massMeaning: OUTPUT.massMeaning,
      relativeMasses: input.relativeMasses.join(', '), springScale: input.springScale,
      cutoffAngstrom: input.cutoffAngstrom, selectedPositiveModeCount: input.modeCount,
      angularFrequencyDefinition: OUTPUT.angularFrequencyDefinition,
      zeroModeClassification: `Exactly six eigenvalues within ${ZERO_RELATIVE_TOLERANCE} times max(1, ||D0||infinity), before spring scaling.`,
      degeneracyPolicy: `A selected boundary cannot split modes within ${DEGENERACY_RELATIVE_TOLERANCE} times max(1, ||D0||infinity).`,
      limits: 'Original supplied-rest contact model, not an atomistic potential or an external-engine fallback. No inferred chemistry, geometry minimization, molecular dynamics, physical frequencies, calibrated B-factors, covariance or individual displacement eigenvectors.',
    },
  };
}
