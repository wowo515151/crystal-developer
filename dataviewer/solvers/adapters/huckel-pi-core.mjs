import { symmetricEigenDecomposition } from './first-party-symmetric-eigen.mjs';
import { validateHuckelPiInput } from './huckel-pi-contract.mjs';

const DEGENERACY_TOLERANCE_EV = 1e-7;

export function calculateHuckelPi(untrustedInput) {
  const input = validateHuckelPiInput(untrustedInput);
  const siteCount = input.coordinatesAngstrom.length;
  const adjacency = Array(siteCount * siteCount).fill(0);
  for (const [left, right] of input.conjugationEdges) {
    adjacency[left * siteCount + right] = 1;
    adjacency[right * siteCount + left] = 1;
  }

  // Diagonalize the dimensionless graph operator, then transform and re-sort
  // its paired eigenvectors. This avoids losing eigenvector accuracy when α
  // is large relative to a small allowed |β|; β is validated negative.
  const adjacencyEigen = symmetricEigenDecomposition(adjacency, siteCount);
  const paired = adjacencyEigen.eigenvalues.map((value, mode) => ({
    energy: input.alphaEv + input.betaEv * value,
    vector: adjacencyEigen.eigenvectorsModeMajor.slice(mode * siteCount, (mode + 1) * siteCount),
  })).sort((left, right) => left.energy - right.energy);
  const eigenvalues = paired.map(pair => pair.energy);
  const eigenvectorsModeMajor = paired.flatMap(pair => pair.vector);
  let maxResidualEv = 0;
  for (let mode = 0; mode < siteCount; mode++) {
    const offset = mode * siteCount;
    let residualSquared = 0;
    for (let row = 0; row < siteCount; row++) {
      let product = input.alphaEv * eigenvectorsModeMajor[offset + row];
      for (let col = 0; col < siteCount; col++) product += input.betaEv * adjacency[row * siteCount + col] * eigenvectorsModeMajor[offset + col];
      const residual = product - eigenvalues[mode] * eigenvectorsModeMajor[offset + row];
      if (!Number.isFinite(product) || !Number.isFinite(residual)) throw new Error('Hückel eigenpair residual is non-finite.');
      residualSquared += residual * residual;
    }
    maxResidualEv = Math.max(maxResidualEv, Math.sqrt(residualSquared));
  }
  const energyResidualLimit = 1e-10 * Math.max(1, Math.abs(input.alphaEv) + 3 * Math.abs(input.betaEv));
  if (!Number.isFinite(maxResidualEv) || maxResidualEv > energyResidualLimit) throw new Error('Hückel eigenpair residual check failed against the original operator.');
  const occupiedOrbitalCount = input.electronCount / 2;
  if (occupiedOrbitalCount < siteCount) {
    const frontierGap = eigenvalues[occupiedOrbitalCount] - eigenvalues[occupiedOrbitalCount - 1];
    if (!Number.isFinite(frontierGap) || frontierGap <= DEGENERACY_TOLERANCE_EV) {
      throw new RangeError(`Partially occupied degenerate frontier is unsupported (gap ≤ ${DEGENERACY_TOLERANCE_EV} eV).`);
    }
  }

  const populations = Array(siteCount).fill(0);
  const bondOrders = input.conjugationEdges.map(() => 0);
  let totalPiEnergy = 0;
  for (let orbital = 0; orbital < occupiedOrbitalCount; orbital++) {
    totalPiEnergy += 2 * eigenvalues[orbital];
    const offset = orbital * siteCount;
    for (let site = 0; site < siteCount; site++) {
      const coefficient = eigenvectorsModeMajor[offset + site];
      populations[site] += 2 * coefficient * coefficient;
    }
    for (let edgeIndex = 0; edgeIndex < input.conjugationEdges.length; edgeIndex++) {
      const [left, right] = input.conjugationEdges[edgeIndex];
      bondOrders[edgeIndex] += 2 * eigenvectorsModeMajor[offset + left] * eigenvectorsModeMajor[offset + right];
    }
  }
  if (!Number.isFinite(totalPiEnergy) || !populations.every(Number.isFinite) || !bondOrders.every(Number.isFinite)) {
    throw new Error('Hückel calculation produced a non-finite result.');
  }
  const populationSum = populations.reduce((sum, value) => sum + value, 0);
  const bondEnergy = input.alphaEv * input.electronCount + 2 * input.betaEv * bondOrders.reduce((sum, value) => sum + value, 0);
  const invariantTolerance = 1e-9 * Math.max(1, siteCount, Math.abs(totalPiEnergy));
  if (Math.abs(populationSum - input.electronCount) > invariantTolerance
    || Math.abs(totalPiEnergy - bondEnergy) > invariantTolerance) {
    throw new Error('Hückel population or energy conservation invariant failed.');
  }

  const metrics = [
    { label: 'Site count', value: siteCount, units: 'carbon pz sites' },
    { label: 'Conjugation edge count', value: input.conjugationEdges.length, units: 'specified graph edges' },
    { label: 'Electron count', value: input.electronCount, units: 'pi electrons' },
    { label: 'Occupied orbital count', value: occupiedOrbitalCount, units: 'orbitals' },
    ...eigenvalues.map((value, index) => ({ label: `Orbital ${index + 1} energy`, value, units: 'eV' })),
    { label: 'Total pi-electronic energy', value: totalPiEnergy, units: 'eV (pi-electronic only)' },
    ...(occupiedOrbitalCount < siteCount ? [{
      label: 'Closed-shell frontier gap', value: eigenvalues[occupiedOrbitalCount] - eigenvalues[occupiedOrbitalCount - 1], units: 'eV',
    }] : []),
    ...populations.map((value, index) => ({ label: `Pi population at C${index + 1}`, value, units: 'electrons (model population)' })),
    ...bondOrders.map((value, index) => ({ label: `Pi bond order edge ${input.conjugationEdges[index][0] + 1}-${input.conjugationEdges[index][1] + 1}`, value, units: 'dimensionless Hückel bond order' })),
    { label: 'Maximum eigenpair residual', value: maxResidualEv, units: 'eV (2-norm)' },
  ];
  return {
    summary: `First-party Hückel pi graph calculation for ${siteCount} carbon pz sites. The supplied conjugation graph defines H = αI + βA; coordinates are display-only. Energy is pi-electronic only.`,
    metrics,
    network: {
      label: `Hückel pi graph · ${input.name}`,
      nodeCoordinatesAngstrom: input.coordinatesAngstrom,
      nodeLabels: input.coordinatesAngstrom.map((_, index) => `C${index + 1}`),
      edges: input.conjugationEdges,
      nodeValues: populations,
      nodeValueMeaning: 'closed-shell pi population per carbon pz site in this Hückel model; not spatially calibrated density',
      edgeMeaning: 'user-specified conjugation graph edge; topology defines the Hamiltonian and is not inferred from coordinates',
    },
    provenance: {
      engine: 'First-party symmetric Jacobi eigensolver',
      method: 'closed-shell Hückel pi-electron graph model',
      model: 'H = alphaEv * I + betaEv * adjacency; overlap S = I',
      basis: 'one pz orbital per supplied carbon site',
      alphaEv: input.alphaEv,
      betaEv: input.betaEv,
      electronCount: input.electronCount,
      coordinatesMeaning: 'display-only Angstrom coordinates; graph topology alone defines H',
      bondOrderDefinition: '2 times occupied-orbital coefficient products summed over each specified edge',
      eigensolver: 'double-precision cyclic Jacobi on dimensionless adjacency; alpha/beta-transformed energies are re-sorted with their mode-major vectors and checked against the original H operator',
      frontierPolicy: 'reject partially occupied frontier degeneracy at or below 1e-7 eV; fully occupied basis has no LUMO or frontier-gap claim',
      limits: 'No ab initio, SCF, geometry optimization, calibrated parameterization, molecular total energy, or out-of-plane pi model claim.',
    },
  };
}
