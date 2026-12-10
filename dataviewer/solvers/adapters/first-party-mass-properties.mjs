/**
 * Named, nonmutating point-mass geometry helper shared by the legacy descriptor
 * route and the isolated rigid-rotor kernel. Input must already be validated.
 */
export function calculateFirstPartyMassProperties(input) {
  const count = input.siteLabels.length;
  const totalMass = input.massesDalton.reduce((sum, mass) => sum + mass, 0);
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
  const weightedRadiusSquared = input.massesDalton.reduce((sum, mass, site) => {
    const point = centeredCoordinates[site];
    return sum + mass * (point[0] * point[0] + point[1] * point[1] + point[2] * point[2]);
  }, 0) / totalMass;
  return { count, totalMass, centerOfMass, centeredCoordinates, tensor, infinityNorm, weightedRadiusSquared };
}
