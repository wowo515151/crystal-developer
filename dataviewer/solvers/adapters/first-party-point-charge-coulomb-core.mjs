import { validateFirstPartyPointChargeCoulombInput } from './first-party-point-charge-coulomb-contract.mjs';

const METRIC_UNITS = Object.freeze({
  siteCount: 'sites',
  totalCharge: 'reduced charge',
  energy: 'reduced energy',
  separation: 'reduced length',
  force: 'reduced force',
  torque: 'reduced energy',
  potential: 'reduced potential',
});

function accumulator() {
  let sum = 0;
  let correction = 0;
  return {
    add(value) {
      if (!Number.isFinite(value)) throw new RangeError('Point-charge calculation produced a non-finite intermediate.');
      const adjusted = value - correction;
      const next = sum + adjusted;
      correction = (next - sum) - adjusted;
      sum = next;
      if (!Number.isFinite(sum) || !Number.isFinite(correction)) {
        throw new RangeError('Point-charge calculation exceeded the finite numeric range.');
      }
    },
    value() { return sum; },
  };
}

function vectorAccumulators() {
  return [accumulator(), accumulator(), accumulator()];
}

function addVector(target, vector) {
  for (let axis = 0; axis < 3; axis++) target[axis].add(vector[axis]);
}

function readVector(target) {
  return target.map(component => component.value());
}

function dot(left, right) {
  return left[0] * right[0] + left[1] * right[1] + left[2] * right[2];
}

function cross(left, right) {
  return [
    left[1] * right[2] - left[2] * right[1],
    left[2] * right[0] - left[0] * right[2],
    left[0] * right[1] - left[1] * right[0],
  ];
}

function finiteResult(value) {
  if (!Number.isFinite(value)) throw new RangeError('Point-charge calculation produced a non-finite result.');
  return value;
}

function metric(label, value, units) {
  return { label, value: finiteResult(value), units };
}

export function calculateFirstPartyPointChargeCoulomb(untrustedInput) {
  const input = validateFirstPartyPointChargeCoulombInput(untrustedInput);
  const count = input.siteLabels.length;
  const positions = input.coordinatesReduced;
  const charges = input.chargesReduced;
  const energy = accumulator();
  const chargeTotal = accumulator();
  const potentialSums = Array.from({ length: count }, accumulator);
  const forceSums = Array.from({ length: count }, vectorAccumulators);
  let minimumSeparation = Infinity;

  for (const charge of charges) chargeTotal.add(charge);
  for (let first = 0; first < count; first++) {
    for (let second = first + 1; second < count; second++) {
      const delta = [0, 1, 2].map(axis => positions[first][axis] - positions[second][axis]);
      const separation = Math.hypot(delta[0], delta[1], delta[2]);
      if (!Number.isFinite(separation) || separation === 0) {
        throw new RangeError('Coincident point charges are singular and are not supported.');
      }
      minimumSeparation = Math.min(minimumSeparation, separation);
      const inverseSeparation = 1 / separation;
      const chargeProduct = charges[first] * charges[second];
      const pairEnergy = finiteResult(chargeProduct * inverseSeparation);
      const inverseCube = inverseSeparation * inverseSeparation * inverseSeparation;
      const forceScale = finiteResult(chargeProduct * inverseCube);
      const forceOnFirst = delta.map(component => finiteResult(forceScale * component));
      const forceOnSecond = forceOnFirst.map(value => -value);

      energy.add(pairEnergy);
      potentialSums[first].add(finiteResult(charges[second] * inverseSeparation));
      potentialSums[second].add(finiteResult(charges[first] * inverseSeparation));
      addVector(forceSums[first], forceOnFirst);
      addVector(forceSums[second], forceOnSecond);
    }
  }

  const totalEnergy = energy.value();
  const potentials = potentialSums.map(sum => sum.value());
  const forces = forceSums.map(readVector);
  const centerSums = vectorAccumulators();
  for (const position of positions) addVector(centerSums, position);
  const center = readVector(centerSums).map(value => finiteResult(value / count));
  const centeredCoordinates = positions.map(position => position.map(
    (value, axis) => finiteResult(value - center[axis]),
  ));

  const netForceSums = vectorAccumulators();
  const netTorqueSums = vectorAccumulators();
  const virialSum = accumulator();
  for (let site = 0; site < count; site++) {
    const centered = centeredCoordinates[site];
    const force = forces[site];
    addVector(netForceSums, force);
    addVector(netTorqueSums, cross(centered, force));
    virialSum.add(finiteResult(dot(centered, force)));
  }
  const netForce = readVector(netForceSums);
  const netTorque = readVector(netTorqueSums);
  const virial = virialSum.value();

  const metrics = [
    metric('Site count', count, METRIC_UNITS.siteCount),
    metric('Total supplied reduced charge', chargeTotal.value(), METRIC_UNITS.totalCharge),
    metric('Pair potential energy', totalEnergy, METRIC_UNITS.energy),
    metric('Minimum pair separation', minimumSeparation, METRIC_UNITS.separation),
    metric('Net force, X', netForce[0], METRIC_UNITS.force),
    metric('Net force, Y', netForce[1], METRIC_UNITS.force),
    metric('Net force, Z', netForce[2], METRIC_UNITS.force),
    metric('Net torque about display center, X', netTorque[0], METRIC_UNITS.torque),
    metric('Net torque about display center, Y', netTorque[1], METRIC_UNITS.torque),
    metric('Net torque about display center, Z', netTorque[2], METRIC_UNITS.torque),
    metric('Virial sum r dot F', virial, METRIC_UNITS.energy),
  ];
  for (let site = 0; site < count; site++) {
    const label = input.siteLabels[site];
    metrics.push(metric(`Potential at ${label}`, potentials[site], METRIC_UNITS.potential));
    metrics.push(metric(`Force at ${label}, X`, forces[site][0], METRIC_UNITS.force));
    metrics.push(metric(`Force at ${label}, Y`, forces[site][1], METRIC_UNITS.force));
    metrics.push(metric(`Force at ${label}, Z`, forces[site][2], METRIC_UNITS.force));
  }
  if (metrics.length !== 11 + 4 * count || metrics.length > 200) {
    throw new Error('Point-charge result exceeded the bounded metric contract.');
  }

  return {
    summary: `Static reduced point-charge Coulomb descriptors for ${count} caller-supplied sites; pair energy ${totalEnergy} reduced energy.`,
    metrics,
    network: {
      label: `First-party point-charge Coulomb · ${input.name}`,
      nodeCoordinatesAngstrom: centeredCoordinates,
      nodeLabels: [...input.siteLabels],
      edges: [],
      nodeValues: null,
      coordinatesMeaning: 'Caller-supplied reduced coordinates shifted to their unweighted arithmetic center; display uses one Angstrom per reduced length only and implies no physical length.',
      nodeValueMeaning: '',
      edgeMeaning: 'No graph edges; no chemical bonds are inferred.',
    },
    provenance: {
      engine: 'Original first-party JavaScript static point-charge calculation',
      method: 'Pair energy k*q_i*q_j/r, per-site potential, and central Coulomb pair forces',
      model: 'Idealized point charges with fixed reduced coupling k=1',
      inputProvenance: 'Caller-supplied coordinates, charges, and labels; no atom identity or charge assignment',
      coordinateUnits: 'arbitrary reduced length; display scale is display-only',
      chargeUnits: 'arbitrary reduced charge',
      energyUnits: METRIC_UNITS.energy,
      forceUnits: METRIC_UNITS.force,
      potentialUnits: METRIC_UNITS.potential,
      limits: 'Static point-charge descriptor only; no chemical parameterization, dielectric, solvent, periodic model, cutoff, softening, optimization, dynamics, quantum calculation, or molecular-accuracy claim.',
    },
  };
}