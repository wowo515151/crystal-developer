import { validateFirstPartyMorseBondGraphInput } from './first-party-morse-bond-graph-contract.mjs';

const METRIC_UNITS = Object.freeze({
  sites: 'sites',
  bonds: 'bonds',
  energy: 'kJ/mol',
  distance: 'Angstrom',
  force: 'kJ/(mol Angstrom)',
});

function accumulator() {
  let sum = 0;
  let correction = 0;
  return {
    add(value) {
      if (!Number.isFinite(value)) throw new RangeError('Morse bond graph calculation produced a non-finite intermediate.');
      const adjusted = value - correction;
      const next = sum + adjusted;
      correction = (next - sum) - adjusted;
      sum = next;
      if (!Number.isFinite(sum) || !Number.isFinite(correction)) {
        throw new RangeError('Morse bond graph calculation exceeded the finite numeric range.');
      }
    },
    value() { return sum; },
  };
}

function vectorAccumulators() {
  return [accumulator(), accumulator(), accumulator()];
}

function addVector(target, values) {
  for (let axis = 0; axis < 3; axis += 1) target[axis].add(values[axis]);
}

function readVector(target) {
  return target.map(component => component.value());
}

function finiteResult(value) {
  if (!Number.isFinite(value)) throw new RangeError('Morse bond graph calculation produced a non-finite result.');
  return value === 0 ? 0 : value;
}

function metric(label, value, units) {
  return { label, value: finiteResult(value), units };
}

export function calculateFirstPartyMorseBondGraph(untrustedInput) {
  const input = validateFirstPartyMorseBondGraphInput(untrustedInput);
  const siteCount = input.siteLabels.length;
  const totalEnergy = accumulator();
  const forceSums = Array.from({ length: siteCount }, vectorAccumulators);
  const bondMetrics = [];

  for (const [first, second] of input.bonds) {
    const left = input.coordinatesAngstrom[first];
    const right = input.coordinatesAngstrom[second];
    const delta = [left[0] - right[0], left[1] - right[1], left[2] - right[2]];
    const distance = Math.hypot(delta[0], delta[1], delta[2]);
    if (!Number.isFinite(distance) || distance < 0.1) {
      throw new RangeError('Morse bond graph bonded separation must remain at least 0.1 Angstrom.');
    }
    const exponent = input.rangeInverseAngstrom * (distance - input.equilibriumDistanceAngstrom);
    if (!Number.isFinite(exponent) || exponent < -8 || exponent > 40) {
      throw new RangeError('Morse bond graph exponent x must remain within [-8, 40].');
    }
    const expNegative = Math.exp(-exponent);
    const oneMinusExp = -Math.expm1(-exponent);
    const bondEnergy = finiteResult(input.dissociationEnergyKjMol * oneMinusExp * oneMinusExp);
    const radialDerivative = finiteResult(2 * input.dissociationEnergyKjMol
      * input.rangeInverseAngstrom * expNegative * oneMinusExp);
    const forceOnFirst = delta.map(component => finiteResult(-radialDerivative * component / distance));
    const forceOnSecond = forceOnFirst.map(component => finiteResult(-component));
    totalEnergy.add(bondEnergy);
    addVector(forceSums[first], forceOnFirst);
    addVector(forceSums[second], forceOnSecond);
    bondMetrics.push({ length: distance, energy: bondEnergy, radialDerivative });
  }

  const siteForces = forceSums.map(readVector);
  const siteMagnitudes = siteForces.map(force => finiteResult(Math.hypot(force[0], force[1], force[2])));
  const netForceSums = vectorAccumulators();
  for (const force of siteForces) addVector(netForceSums, force);
  const netForce = readVector(netForceSums).map(finiteResult);
  const centerSums = vectorAccumulators();
  for (const point of input.coordinatesAngstrom) addVector(centerSums, point);
  const center = readVector(centerSums).map(value => finiteResult(value / siteCount));
  const centeredCoordinates = input.coordinatesAngstrom.map(point => point.map(
    (value, axis) => finiteResult(value - center[axis]),
  ));

  const metrics = [
    metric('Site count', siteCount, METRIC_UNITS.sites),
    metric('Bond count', input.bonds.length, METRIC_UNITS.bonds),
    metric('Supplied dissociation energy D', input.dissociationEnergyKjMol, METRIC_UNITS.energy),
    metric('Supplied range parameter alpha', input.rangeInverseAngstrom, '1/Angstrom'),
    metric('Supplied equilibrium distance', input.equilibriumDistanceAngstrom, METRIC_UNITS.distance),
    metric('Total Morse bond energy', totalEnergy.value(), METRIC_UNITS.energy),
    metric('Net force, X', netForce[0], METRIC_UNITS.force),
    metric('Net force, Y', netForce[1], METRIC_UNITS.force),
    metric('Net force, Z', netForce[2], METRIC_UNITS.force),
    metric('Maximum site force magnitude', Math.max(...siteMagnitudes), METRIC_UNITS.force),
  ];
  for (let site = 0; site < siteCount; site += 1) {
    const label = input.siteLabels[site];
    metrics.push(metric(`Force at ${label}, X`, siteForces[site][0], METRIC_UNITS.force));
    metrics.push(metric(`Force at ${label}, Y`, siteForces[site][1], METRIC_UNITS.force));
    metrics.push(metric(`Force at ${label}, Z`, siteForces[site][2], METRIC_UNITS.force));
    metrics.push(metric(`Force magnitude at ${label}`, siteMagnitudes[site], METRIC_UNITS.force));
  }
  for (let edge = 0; edge < input.bonds.length; edge += 1) {
    const oneBasedIndex = edge + 1;
    metrics.push(metric(`Bond ${oneBasedIndex} length`, bondMetrics[edge].length, METRIC_UNITS.distance));
    metrics.push(metric(`Bond ${oneBasedIndex} energy`, bondMetrics[edge].energy, METRIC_UNITS.energy));
    metrics.push(metric(`Bond ${oneBasedIndex} radial derivative`, bondMetrics[edge].radialDerivative, METRIC_UNITS.force));
  }
  if (metrics.length !== 10 + 4 * siteCount + 3 * input.bonds.length || metrics.length > 200) {
    throw new Error('Morse bond graph result exceeded the bounded metric contract.');
  }

  return {
    summary: `Static Morse bond energy and analytical forces for ${siteCount} caller-supplied sites and ${input.bonds.length} explicit edges. Displayed positions are supplied coordinates centered for viewing. No molecular parameterization, dynamics, or physical accuracy is inferred.`,
    metrics,
    structure: null,
    network: {
      label: `Caller-supplied Morse model bond graph · ${input.name}`,
      nodeCoordinatesAngstrom: centeredCoordinates,
      nodeLabels: [...input.siteLabels],
      edges: input.bonds.map(edge => [...edge]),
      nodeValues: null,
      nodeValueMeaning: '',
      edgeMeaning: 'Caller-supplied Morse model bond; no inferred chemical connectivity.',
      coordinatesMeaning: 'Caller-supplied coordinates in Angstrom, translated by the arithmetic mean of all supplied sites for display only.',
    },
    provenance: {
      engine: 'Original first-party JavaScript Morse bond graph',
      model: 'Explicit supplied undirected edges, one global D, alpha and r0; omitted edges have no interaction.',
      energyConvention: 'D(1-exp(-alpha(r-r0)))^2; equilibrium energy is 0 and each-edge dissociation asymptote is D.',
      units: 'Caller-supplied Angstrom coordinates, kJ/mol dissociation energy, and inverse Angstrom range parameter.',
      scope: 'Static supplied-graph energy and analytical forces; no minimization, integration or topology change.',
    },
  };
}
