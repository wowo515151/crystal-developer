import { symmetricEigenDecomposition } from './first-party-symmetric-eigen.mjs';
import { validateFirstPartyMassInertiaInput } from './first-party-mass-inertia-contract.mjs';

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
  const count = input.siteLabels.length;
  const totalMass = input.massesDalton.reduce((sum, mass) => sum + mass, 0);
  if (!Number.isFinite(totalMass) || totalMass <= 0 || totalMass > 640_000) {
    throw new RangeError('Total supplied mass is outside the finite model bound.');
  }
  const centerOfMass = [0, 1, 2].map(axis => input.coordinatesAngstrom.reduce(
    (sum, point, index) => sum + input.massesDalton[index] * point[axis], 0) / totalMass);
  if (!centerOfMass.every(Number.isFinite)) throw new Error('Center of mass is non-finite.');
  const centeredCoordinates = input.coordinatesAngstrom.map(point => point.map((value, axis) => value - centerOfMass[axis]));
  if (!centeredCoordinates.every(point => point.every(value => Number.isFinite(value) && Math.abs(value) <= 400 + 1e-9))) {
    throw new RangeError('Center-of-mass-centered coordinates exceed the derived ±400 Å bound.');
  }

  const tensor = Array.from({ length: 3 }, () => [0, 0, 0]);
  for (let site = 0; site < count; site++) {
    const [x, y, z] = centeredCoordinates[site];
    const mass = input.massesDalton[site];
    tensor[0][0] += mass * (y * y + z * z);
    tensor[1][1] += mass * (x * x + z * z);
    tensor[2][2] += mass * (x * x + y * y);
    tensor[0][1] -= mass * x * y;
    tensor[0][2] -= mass * x * z;
    tensor[1][2] -= mass * y * z;
  }
  tensor[1][0] = tensor[0][1];
  tensor[2][0] = tensor[0][2];
  tensor[2][1] = tensor[1][2];
  if (!tensor.flat().every(Number.isFinite)) throw new RangeError('Inertia tensor exceeds the finite numeric range.');
  const infinityNorm = Math.max(...tensor.map(row => row.reduce((sum, value) => sum + Math.abs(value), 0)));
  if (!Number.isFinite(infinityNorm)) throw new RangeError('Inertia tensor infinity norm is non-finite.');

  const eigen = symmetricEigenDecomposition(tensor.flat(), 3);
  const psdTolerance = PSD_SCALE_TOLERANCE * Math.max(1, infinityNorm);
  const moments = eigen.eigenvalues.map(value => {
    if (value < -psdTolerance) throw new RangeError('Inertia tensor has a negative principal moment beyond the frozen PSD tolerance.');
    return value < 0 ? 0 : value;
  });
  if (!moments.every(Number.isFinite) || moments[0] > moments[1] || moments[1] > moments[2]) {
    throw new Error('Principal moments are not finite and sorted ascending.');
  }

  const weightedRadiusSquared = input.massesDalton.reduce((sum, mass, site) => {
    const point = centeredCoordinates[site];
    return sum + mass * (point[0] * point[0] + point[1] * point[1] + point[2] * point[2]);
  }, 0) / totalMass;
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
