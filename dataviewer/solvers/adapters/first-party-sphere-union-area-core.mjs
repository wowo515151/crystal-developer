import { validateFirstPartySphereUnionAreaInput } from './first-party-sphere-union-area-contract.mjs';

const GOLDEN_ANGLE_RADIANS = Math.PI * (3 - Math.sqrt(5));

function finite(value, label) {
  if (!Number.isFinite(value)) throw new RangeError(`${label} is non-finite.`);
  return value;
}

function fibonacciMidpointDirections(count) {
  const directions = new Array(count);
  for (let index = 0; index < count; index++) {
    const z = 1 - 2 * ((index + 0.5) / count);
    const radial = Math.sqrt(Math.max(0, 1 - z * z));
    const azimuth = index * GOLDEN_ANGLE_RADIANS;
    directions[index] = [radial * Math.cos(azimuth), radial * Math.sin(azimuth), z];
  }
  return directions;
}

export function calculateFirstPartySphereUnionArea(untrustedInput) {
  const input = validateFirstPartySphereUnionAreaInput(untrustedInput);
  const siteCount = input.coordinatesAngstrom.length;
  const directions = fibonacciMidpointDirections(input.samplesPerSphere);
  const exposedSampleCounts = new Array(siteCount).fill(0);
  const estimatedAreasAngstrom2 = new Array(siteCount).fill(0);

  for (let site = 0; site < siteCount; site++) {
    const center = input.coordinatesAngstrom[site];
    const radius = input.expandedRadiiAngstrom[site];
    for (const direction of directions) {
      let exposed = true;
      for (let other = 0; other < siteCount; other++) {
        if (other === site) continue;
        const neighbor = input.coordinatesAngstrom[other];
        const dx = center[0] - neighbor[0];
        const dy = center[1] - neighbor[1];
        const dz = center[2] - neighbor[2];
        const neighborRadius = input.expandedRadiiAngstrom[other];
        const centerDistanceSquared = dx * dx + dy * dy + dz * dz;
        const radiusDifferenceProduct = (neighborRadius - radius) * (neighborRadius + radius);
        const relativeDot = dx * direction[0] + dy * direction[1] + dz * direction[2];
        // From |(center_i-center_j) + R_i*u|² <= R_j². Equality counts as covered.
        if (2 * radius * relativeDot <= radiusDifferenceProduct - centerDistanceSquared) {
          exposed = false;
          break;
        }
      }
      if (exposed) exposedSampleCounts[site]++;
    }
    const fullSphereArea = 4 * Math.PI * radius * radius;
    estimatedAreasAngstrom2[site] = finite(
      fullSphereArea * (exposedSampleCounts[site] / input.samplesPerSphere),
      'Estimated per-site area',
    );
  }

  const totalEstimatedAreaAngstrom2 = finite(
    estimatedAreasAngstrom2.reduce((sum, area) => sum + area, 0),
    'Total estimated area',
  );
  const totalSampleCount = siteCount * input.samplesPerSphere;
  const metrics = [
    { label: 'Site count', value: siteCount, units: 'sites' },
    { label: 'Samples per sphere', value: input.samplesPerSphere, units: 'surface samples' },
    { label: 'Total surface samples', value: totalSampleCount, units: 'surface samples' },
    { label: 'Total estimated exposed area', value: totalEstimatedAreaAngstrom2, units: 'Å²' },
  ];
  for (let site = 0; site < siteCount; site++) {
    const label = input.siteLabels[site];
    metrics.push({ label: `Site ${label} exposed samples`, value: exposedSampleCounts[site], units: 'surface samples' });
    metrics.push({ label: `Site ${label} estimated exposed area`, value: estimatedAreasAngstrom2[site], units: 'Å²' });
  }
  if (metrics.length !== 4 + 2 * siteCount || metrics.length > 52) {
    throw new Error('Sphere-union-area exceeded its bounded metric contract.');
  }

  return {
    kind: 'sphere-union-area-core-data',
    summary: `Deterministic sampled exposed area for ${siteCount} caller-defined expanded spheres (${input.samplesPerSphere} directions per sphere).`,
    metrics,
    geometryData: {
      centersAngstrom: input.coordinatesAngstrom.map(point => [...point]),
      siteLabels: [...input.siteLabels],
      expandedRadiiAngstrom: [...input.expandedRadiiAngstrom],
      exposedSampleCounts: [...exposedSampleCounts],
      estimatedAreasAngstrom2: [...estimatedAreasAngstrom2],
      meaning: 'Caller-defined sphere centers, expanded radii, and sampled per-site exposed areas; this data is not a viewer network or rendered surface.',
    },
    provenance: {
      engine: 'Original first-party JavaScript geometry calculation',
      method: 'Per-site expanded-sphere area 4πR² times exposed Fibonacci-midpoint sample fraction; each sample is tested against every other expanded sphere using relative center coordinates.',
      coordinateUnits: 'caller-supplied Angstroms',
      radii: 'Caller-supplied sphere radii plus a caller-supplied nonnegative synthetic probe radius; the default 0.25 Å is not a water or physical-solvent parameter.',
      sampling: `Deterministic Fibonacci-midpoint directions; ${input.samplesPerSphere} directions per sphere. Estimates can change with orientation; no general error guarantee or monotone-convergence claim.`,
      boundaryConvention: 'A surface sample on another sphere boundary is conservatively treated as covered; exact duplicate expanded spheres are rejected.',
      inputProvenance: 'Caller-supplied centers, labels, sphere radii, probe radius, and sample count.',
      limits: 'Geometric union-of-spheres estimate only; no atom typing, inferred chemistry, element radii, solvent identity or behavior, hydration thermodynamics, molecular surface mesh, or physical solvent-accessibility claim.',
    },
  };
}
