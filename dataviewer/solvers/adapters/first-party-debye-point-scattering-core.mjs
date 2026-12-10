import { validateFirstPartyDebyePointScatteringInput } from './first-party-debye-point-scattering-contract.mjs';

const METRIC_UNITS = Object.freeze({
  pointCount: 'sites',
  totalWeight: 'reduced amplitude',
  intensity: 'reduced amplitude squared',
});

function accumulator() {
  let sum = 0;
  let correction = 0;
  return {
    add(value) {
      if (!Number.isFinite(value)) throw new RangeError('Debye calculation produced a non-finite intermediate.');
      const adjusted = value - correction;
      const next = sum + adjusted;
      correction = (next - sum) - adjusted;
      sum = next;
      if (!Number.isFinite(sum) || !Number.isFinite(correction)) {
        throw new RangeError('Debye calculation exceeded the finite numeric range.');
      }
    },
    value() { return sum; },
  };
}

function finiteResult(value) {
  if (!Number.isFinite(value)) throw new RangeError('Debye calculation produced a non-finite result.');
  return value;
}

function sinc(value) {
  if (value === 0) return 1;
  return Math.sin(value) / value;
}

function metric(label, value, units) {
  return { label, value: finiteResult(value), units };
}

export function calculateFirstPartyDebyePointScattering(untrustedInput) {
  const input = validateFirstPartyDebyePointScatteringInput(untrustedInput);
  const siteCount = input.siteLabels.length;
  const weightTotal = accumulator();
  for (let site = 0; site < siteCount; site++) weightTotal.add(input.weightsReduced[site]);
  const totalWeight = weightTotal.value();
  const selfContribution = accumulator();
  for (let site = 0; site < siteCount; site++) {
    selfContribution.add(input.weightsReduced[site] * input.weightsReduced[site]);
  }
  const selfValue = selfContribution.value();

  const pairs = [];
  for (let first = 0; first < siteCount; first++) {
    for (let second = first + 1; second < siteCount; second++) {
      const dx = input.coordinatesReduced[first][0] - input.coordinatesReduced[second][0];
      const dy = input.coordinatesReduced[first][1] - input.coordinatesReduced[second][1];
      const dz = input.coordinatesReduced[first][2] - input.coordinatesReduced[second][2];
      const distance = Math.hypot(dx, dy, dz);
      if (!Number.isFinite(distance)) throw new RangeError('Debye point separation is not finite.');
      pairs.push({ first, second, distance });
    }
  }

  const metrics = [
    metric('Site count', siteCount, METRIC_UNITS.pointCount),
    metric('Total supplied reduced weight', totalWeight, METRIC_UNITS.totalWeight),
  ];
  for (const q of input.qValuesReduced) {
    let intensity;
    if (q === 0) {
      // The Debye sum at q=0 is exactly the square of the total supplied amplitude.
      intensity = finiteResult(totalWeight * totalWeight);
    } else {
      const sum = accumulator();
      for (let site = 0; site < siteCount; site++) {
        sum.add(input.weightsReduced[site] * input.weightsReduced[site]);
      }
      for (const pair of pairs) {
        const argument = finiteResult(q * pair.distance);
        const pairTerm = finiteResult(2 * input.weightsReduced[pair.first]
          * input.weightsReduced[pair.second] * sinc(argument));
        sum.add(pairTerm);
      }
      // Do not normalize by I(0) or clamp small signed floating-point residuals.
      intensity = sum.value();
    }
    metrics.push(metric(`Intensity at q=${String(q)}`, intensity, METRIC_UNITS.intensity));
  }
  metrics.push(metric('Self contribution', selfValue, METRIC_UNITS.intensity));
  for (const q of input.qValuesReduced) {
    const pairSum = accumulator();
    for (const pair of pairs) {
      const argument = finiteResult(q * pair.distance);
      const pairTerm = finiteResult(2 * input.weightsReduced[pair.first]
        * input.weightsReduced[pair.second] * sinc(argument));
      pairSum.add(pairTerm);
    }
    metrics.push(metric(`Pair interference at q=${String(q)}`, pairSum.value(), METRIC_UNITS.intensity));
  }
  if (metrics.length !== 3 + 2 * input.qValuesReduced.length || metrics.length > 131) {
    throw new Error('Debye result exceeded the bounded 3+2Q metric contract.');
  }

  const centerSums = [accumulator(), accumulator(), accumulator()];
  for (const position of input.coordinatesReduced) {
    for (let axis = 0; axis < 3; axis++) centerSums[axis].add(position[axis]);
  }
  const center = centerSums.map(component => finiteResult(component.value() / siteCount));
  const centeredCoordinates = input.coordinatesReduced.map(position => [
    finiteResult(position[0] - center[0]),
    finiteResult(position[1] - center[1]),
    finiteResult(position[2] - center[2]),
  ]);

  return {
    summary: `Static ideal isotropic point-scattering descriptor for ${siteCount} caller-supplied points at ${input.qValuesReduced.length} q values.`,
    metrics,
    network: {
      label: `First-party Debye point scattering · ${input.name}`,
      nodeCoordinatesAngstrom: centeredCoordinates,
      nodeLabels: [...input.siteLabels],
      edges: [],
      nodeValues: null,
      coordinatesMeaning: 'Caller-supplied reduced coordinates shifted to their unweighted arithmetic center; display uses one Angstrom per reduced length only and implies no physical length.',
      nodeValueMeaning: '',
      edgeMeaning: 'No graph edges; no bonds are inferred.',
    },
    provenance: {
      engine: 'Original first-party JavaScript point-scattering calculation',
      method: 'Isotropic Debye sum for caller-supplied point coordinates and constant real weights',
      model: 'Ideal finite point scatterers in arbitrary reduced units',
      inputProvenance: 'Caller-supplied coordinates, weights, and labels; no species or form factors assigned',
      coordinateUnits: 'arbitrary reduced length; display scale is display-only',
      weightUnits: 'arbitrary reduced scattering amplitude',
      intensityUnits: METRIC_UNITS.intensity,
      limits: 'Static ideal point-scatterer descriptor only; no physical calibration, form factors, species assignment, solvent/background, experiment comparison, molecular-accuracy claim, or quantum claim.',
    },
  };
}
