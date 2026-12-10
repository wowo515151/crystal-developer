import { symmetricEigenDecomposition } from './first-party-symmetric-eigen.mjs';
import { validateFirstPartyMassInertiaInput } from './first-party-mass-inertia-contract.mjs';
import { calculateFirstPartyMassProperties } from './first-party-mass-properties.mjs';

const PSD_SCALE_TOLERANCE = 1e-10;
const METRIC_LABELS = [
  'Site count',
  'Total supplied mass',
  'Center of mass x',
  'Center of mass y',
  'Center of mass z',
  'Inertia Ixx',
  'Inertia Iyy',
  'Inertia Izz',
  'Inertia Ixy',
  'Inertia Ixz',
  'Inertia Iyz',
  'Principal moment IA',
  'Principal moment IB',
  'Principal moment IC',
  'Radius of gyration Rg',
];

function metric(label, value, units) { return { label, value, units }; }

export function calculateFirstPartyMassInertia(untrustedInput) {
  const input = validateFirstPartyMassInertiaInput(untrustedInput);
  const properties = calculateFirstPartyMassProperties(input);
  const { count, totalMass, centerOfMass, centeredCoordinates, tensor, infinityNorm } = properties;
  if (!Number.isFinite(totalMass) || totalMass <= 0 || totalMass > 640_000) {
    throw new RangeError('Total supplied mass is outside the finite model bound.');
  }

  const eigen = symmetricEigenDecomposition(tensor.flat(), 3);
  const psdTolerance = PSD_SCALE_TOLERANCE * Math.max(1, infinityNorm);
  const moments = eigen.eigenvalues.map(value => {
    if (value < -psdTolerance) throw new RangeError('Inertia tensor has a negative principal moment beyond the frozen PSD tolerance.');
    return value < 0 ? 0 : value;
  });
  if (!moments.every(Number.isFinite) || moments[0] > moments[1] || moments[1] > moments[2]) {
    throw new Error('Principal moments are not finite and sorted ascending.');
  }

  const weightedRadiusSquared = properties.weightedRadiusSquared;
  const radiusOfGyration = Math.sqrt(weightedRadiusSquared);
  if (!Number.isFinite(weightedRadiusSquared) || weightedRadiusSquared < 0 || !Number.isFinite(radiusOfGyration)) {
    throw new Error('Radius of gyration is non-finite.');
  }
  const maxMass = Math.max(...input.massesDalton);
  const relativeMasses = input.massesDalton.map(mass => mass / maxMass);
  if (!relativeMasses.every(value => Number.isFinite(value) && value > 0 && value <= 1)) {
    throw new Error('Relative supplied-mass display values are invalid.');
  }

  const values = [
    count, totalMass, ...centerOfMass,
    tensor[0][0], tensor[1][1], tensor[2][2], tensor[0][1], tensor[0][2], tensor[1][2],
    ...moments, radiusOfGyration,
  ];
  const units = [
    'sites', 'Da', 'Å', 'Å', 'Å',
    'Da Å²', 'Da Å²', 'Da Å²', 'Da Å²', 'Da Å²', 'Da Å²',
    'Da Å²', 'Da Å²', 'Da Å²', 'Å',
  ];
  const metrics = METRIC_LABELS.map((label, index) => metric(label, values[index], units[index]));
  if (metrics.length !== 15) throw new Error('Mass-inertia result must contain exactly 15 metrics.');

  return {
    summary: `Mass-weighted rigid point-set descriptors for ${count} supplied sites: Rg ${radiusOfGyration} Å and principal moments ${moments.join(', ')} Da Å².`,
    metrics,
    network: {
      label: `First-party mass inertia · ${input.name}`,
      nodeCoordinatesAngstrom: centeredCoordinates,
      nodeLabels: [...input.siteLabels],
      edges: [],
      nodeValues: relativeMasses,
      coordinatesMeaning: 'Caller-supplied points shifted to their supplied-mass center of mass; no axes or orientation are exposed.',
      nodeValueMeaning: 'relative supplied mass m_i/max(m); display only, not physical atomic radius or size',
      edgeMeaning: 'No graph edges; no bonds are inferred.',
    },
    provenance: {
      engine: 'First-party double-precision symmetric Jacobi eigensolver',
      method: 'point-mass center of mass, inertia tensor, sorted principal moments, and mass-weighted radius of gyration',
      massSource: 'caller-supplied positive masses; no element or isotope lookup',
      coordinateUnits: 'Å',
      massUnits: 'Da',
      tensorUnits: 'Da Å²',
      principalMomentOrder: 'ascending IA <= IB <= IC',
      radiusDefinition: 'sqrt(sum_i m_i*|r_i-COM|^2 / total supplied mass)',
      psdPolicy: `reject values below -${PSD_SCALE_TOLERANCE}*max(1, inertia tensor infinity norm); clamp only negative roundoff within that threshold`,
      axisPolicy: 'No eigenvectors or principal-axis frame are returned, even when moments are distinct.',
      limits: 'Supplied point-mass descriptors only; no atom identity, inferred mass, bonds, energy, motion, rotational spectrum, thermal property, or physical-accuracy claim.',
    },
  };
}
