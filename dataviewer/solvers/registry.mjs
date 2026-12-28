// A solver appears here only after its browser execution and output claims have
// been reviewed against public source evidence. Survey candidates are not yet
// runnable adapters and must not be represented as such.
import { WITHHELD_PUBLIC_SOLVERS } from './public-runtime-availability.mjs';
import { pubchemMmff94Profile } from './pubchem-profiles.mjs';
import { runOpenChemLibMMFF94 } from './adapters/openchemlib-adapter.mjs';
import { openChemLibParallelExample } from './adapters/openchemlib-captured-parallel.mjs';
import { runQftRHFSTO3G } from './adapters/qft-rhf-sto3g-adapter.mjs';
import { runNmaJsGNM } from './adapters/nmajs-adapter.mjs';
import { runOpenMMVariant } from './adapters/openmm-dispatcher.mjs';
import { lammpsDispatcher } from './adapters/lammps-dispatcher.mjs';
import { runWebgpuQCpuH2 } from './adapters/webgpu-q-adapter.mjs';
import { webgpuMdLJAdapter, checkWebgpuMdLJAvailability } from './adapters/webgpu-md-lj-adapter.mjs';
import { runHuckelPi } from './adapters/huckel-pi-adapter.mjs';
import { runFirstPartyGNM } from './adapters/first-party-gnm-adapter.mjs';
import { runFirstPartyANMVariant } from './adapters/first-party-anm-dispatcher.mjs';
import { runFirstPartyDistanceGeometry } from './adapters/first-party-distance-geometry-adapter.mjs';
import { runFirstPartyProperSuperposition } from './adapters/first-party-proper-superposition-adapter.mjs';
import { runFirstPartyMassInertia } from './adapters/first-party-mass-inertia-adapter.mjs';
import { runFirstPartyPointChargeCoulomb } from './adapters/first-party-point-charge-coulomb-adapter.mjs';
import { runFirstPartyDebyePointScattering } from './adapters/first-party-debye-point-scattering-adapter.mjs';
import { runFirstPartyPairDistanceHistogram } from './adapters/first-party-pair-distance-histogram-adapter.mjs';
import { runFirstPartySphereUnionArea } from './adapters/first-party-sphere-union-area-adapter.mjs';
import { runFirstPartySignedTorsionGeometry } from './adapters/first-party-signed-torsion-geometry-adapter.mjs';
import { runFirstPartyMorseBondGraph } from './adapters/first-party-morse-bond-graph-adapter.mjs';
import { runFirstPartyGraphAutomorphism } from './adapters/first-party-graph-automorphism-adapter.mjs';
import { runFirstPartyCoulombMatrixSpectrum } from './adapters/first-party-coulomb-matrix-spectrum-adapter.mjs';
import { runMolstarTMAlign } from './adapters/molstar-tmalign-adapter.mjs';
import { molstarTMAlignExample } from './adapters/molstar-tmalign-example.mjs';

const firstPartyMorseBondGraphExamples = [
  { id: 'morse-equilibrium-pair', label: 'Morse bond: equilibrium', input: {
    name: 'morse-equilibrium-pair', coordinatesAngstrom: [[-1, 0, 0], [1, 0, 0]],
    siteLabels: ['A', 'B'], bonds: [[0, 1]], dissociationEnergyKjMol: 2,
    rangeInverseAngstrom: 1, equilibriumDistanceAngstrom: 2,
  } },
  { id: 'morse-stretched-pair', label: 'Morse bond: stretched', input: {
    name: 'morse-stretched-pair', coordinatesAngstrom: [[-1.5, 0, 0], [1.5, 0, 0]],
    siteLabels: ['A', 'B'], bonds: [[0, 1]], dissociationEnergyKjMol: 2,
    rangeInverseAngstrom: 1, equilibriumDistanceAngstrom: 2,
  } },
  { id: 'morse-compressed-pair', label: 'Morse bond: compressed', input: {
    name: 'morse-compressed-pair', coordinatesAngstrom: [[-0.5, 0, 0], [0.5, 0, 0]],
    siteLabels: ['A', 'B'], bonds: [[0, 1]], dissociationEnergyKjMol: 2,
    rangeInverseAngstrom: 1, equilibriumDistanceAngstrom: 2,
  } },
  { id: 'morse-three-four-five-triangle', label: 'Morse bonds: 3-4-5 triangle', input: {
    name: 'morse-three-four-five-triangle', coordinatesAngstrom: [[0, 0, 0], [3, 0, 0], [0, 4, 0]],
    siteLabels: ['A', 'B', 'C'], bonds: [[0, 1], [0, 2], [1, 2]], dissociationEnergyKjMol: 2,
    rangeInverseAngstrom: 1, equilibriumDistanceAngstrom: 2,
  } },
];
const firstPartyGraphAutomorphismExamples = [
  { id: "path3-uncolored", label: "Path of three vertices", input: {"name":"path3-uncolored","coordinatesAngstrom":[[-1,0,0],[0,0,0],[2,1,0]],"siteLabels":["A","B","C"],"vertexClasses":[0,0,0],"edges":[[0,1],[1,2]]} },
  { id: "triangle-uncolored", label: "Triangle (one class)", input: {"name":"triangle-uncolored","coordinatesAngstrom":[[0,0,0],[2,0,0],[1,2,0]],"siteLabels":["U","V","W"],"vertexClasses":[0,0,0],"edges":[[0,1],[0,2],[1,2]]} },
  { id: "cycle4-uncolored", label: "Cycle of four vertices", input: {"name":"cycle4-uncolored","coordinatesAngstrom":[[0,0,0],[2,0,0],[3,1,0],[0,3,0]],"siteLabels":["P","Q","R","S"],"vertexClasses":[0,0,0,0],"edges":[[0,1],[1,2],[2,3],[0,3]]} },
  { id: "cycle4-alternating-classes", label: "Cycle with alternating classes", input: {"name":"cycle4-alternating-classes","coordinatesAngstrom":[[0,0,0],[2,0,0],[3,1,0],[0,3,0]],"siteLabels":["P","Q","R","S"],"vertexClasses":[0,1,0,1],"edges":[[0,1],[1,2],[2,3],[0,3]]} },
];
const openChemLibMMFF94Examples = [
  openChemLibParallelExample,
  { id: 'ocl-methane', label: 'Methane · MMFF94', input: { smiles: 'C', maxIterations: 1000 } },
  { id: 'ocl-ethane', label: 'Ethane · MMFF94', input: { smiles: 'CC', maxIterations: 1000 } },
  { id: 'ocl-cyclopropane', label: 'Cyclopropane · MMFF94', input: { smiles: 'C1CC1', maxIterations: 1000 } },
  { id: 'ocl-benzene', label: 'Benzene · MMFF94', input: { smiles: 'c1ccccc1', maxIterations: 1000 } },
  { id: 'ocl-aniline-mmff94s', label: 'Aniline · MMFF94s table', input: { smiles: 'Nc1ccccc1', maxIterations: 1000, forceFieldTable: 'MMFF94s' } },
  { id: 'ocl-aniline-mmff94s-plus', label: 'Aniline · MMFF94s+ table', input: { smiles: 'Nc1ccccc1', maxIterations: 1000, forceFieldTable: 'MMFF94s+' } },
];
export const solverRegistry = Object.freeze([Object.freeze({
  id: pubchemMmff94Profile.id,
  name: pubchemMmff94Profile.name,
  description: 'Minimize one SMILES input in a dedicated worker, or submit two captured-source requests in parallelCaptures through the fixed two-worker host when provisioned.',
  status: 'Browser adapter',
  browserExecution: 'The SMILES path uses a disposable browser worker. The opt-in captured-source path uses two fixed reusable workers when its pinned runtime is provisioned.',
  outputEvidence: 'Default one-candidate runs report initial and minimized energy. Optional bounded ensemble runs report every candidate status, finite successful candidate energies, selected-table provenance, and the lowest-energy successful sampled candidate as XYZ.',
  inputExample: { smiles: 'CCO', maxIterations: 1000 },
  curatedExamples: openChemLibMMFF94Examples,
  evidence: [
    { title: 'OpenChemLib ForceFieldMMFF94 API', url: 'https://cheminfo.github.io/openchemlib-js/classes/ForceFieldMMFF94.html', checkedAt: '2026-12-05' },
    { title: 'OpenChemLib ConformerGenerator API', url: 'https://cheminfo.github.io/openchemlib-js/classes/ConformerGenerator.html', checkedAt: '2026-12-05' },
    { title: 'OpenChemLib JavaScript release v9.26.0', url: 'https://github.com/cheminfo/openchemlib-js/releases/tag/v9.26.0', checkedAt: '2026-12-05' },
    { title: 'OpenChemLib browser examples', url: 'https://primary3d.cheminfo.org/about', checkedAt: '2026-12-05' },
    { title: 'MMFF94 energy units', url: 'https://www.ccl.net/cca/data/MMFF94/index.shtml', checkedAt: '2026-12-05' },
  ],
  licenseNotice: 'OpenChemLib JS 9.26.0 is distributed under BSD-3-Clause.',
  licenseUrl: '../../assets/solvers/openchemlib-LICENSE.txt',
  limits: [
    'This is a molecular mechanics force-field minimization, not an electronic-structure or quantum-chemistry calculation.',
    'When conformerCount is omitted or 1, one starting conformer is minimized; no ensemble ranking or global-minimum search is performed.',
    'Optional conformerCount accepts 2–4 generated candidates with fixed seeds 1–4; omitted or 1 preserves the original single-seed path. Ensembles require at most 24 heavy atoms and maxIterations 50–1000 per candidate. Candidates may duplicate; failures, including nonfinite energy differences, are reported and only finite, converged candidates are ranked. If none succeed, the run fails with all attempt statuses.',
    'An ensemble minimum is only the lowest energy among this bounded generated sample under one selected MMFF94-family table. It does not establish a global minimum, conformer uniqueness, equilibrium populations, experimental structure, binding affinity, or quantum accuracy.',
    'The SMILES path and opt-in two-capture path use separate fixed contracts. Captured sources remain caller-supplied and unverified; the parallel host must be provisioned. Unparameterized chemistry is reported as an error.',
    'The energy zero is force-field dependent; use it for comparisons only under matching modeling conditions.',
    'forceFieldTable accepts MMFF94, MMFF94s, or MMFF94s+; omission defaults to MMFF94. This selector does not rank accuracy.',
  ],
  run: runOpenChemLibMMFF94,
}), Object.freeze({
  id: 'qft-rhf-sto3g',
  name: 'QFT Molecules · RHF / STO-3G',
  description: 'Run a browser-local Restricted Hartree–Fock single point for neutral singlet H/C/N/O molecules up to eight atoms. Returns the total and energy components in Hartree and displays the supplied XYZ geometry.',
  status: 'Browser adapter',
  browserExecution: 'The exact pinned quantum-field-molecules JavaScript core runs in an owned same-origin classic worker. No calculation request leaves this browser.',
  outputEvidence: 'Reports RHF total energy from scf.E, electronic energy from scf.Eelec, nuclear repulsion from scf.Enuc, convergence, SCF iterations, and supplied XYZ geometry.',
  inputExample: {
    xyzText: '2\nH2 at 0.735 angstrom\nH 0.000000 0.000000 0.000000\nH 0.735000 0.000000 0.000000',
    charge: 0, multiplicity: 1, basis: 'STO-3G',
  },
  curatedExamples: [
    { id: 'qft-water-bent-single-point', label: 'Water · bent supplied geometry', input: { xyzText: '3\nH2O supplied geometry\nO 0.000000 0.000000 0.000000\nH 0.957200 0.000000 0.000000\nH -0.239987 0.926627 0.000000', charge: 0, multiplicity: 1, basis: 'STO-3G' } },
    { id: 'qft-methane-tetrahedral-single-point', label: 'Methane · tetrahedral supplied geometry', input: { xyzText: '5\nCH4 tetrahedral supplied geometry\nC 0.000000 0.000000 0.000000\nH 0.629000 0.629000 0.629000\nH -0.629000 -0.629000 0.629000\nH -0.629000 0.629000 -0.629000\nH 0.629000 -0.629000 -0.629000', charge: 0, multiplicity: 1, basis: 'STO-3G' } },
    { id: 'qft-ammonia-pyramidal-single-point', label: 'Ammonia · symmetric pyramidal supplied geometry', input: { xyzText: '4\nNH3 symmetric pyramidal construction, 107 degree pair-angle\nN 0.000000 0.000000 0.000000\nH 0.939353 0.000000 0.376511\nH -0.469677 0.813503 0.376511\nH -0.469677 -0.813503 0.376511', charge: 0, multiplicity: 1, basis: 'STO-3G' } },
  ],
  evidence: [
    { title: 'Pinned quantum-field-molecules source commit', url: 'https://github.com/W1neSkin/quantum-field-molecules/tree/c82e243ed7324d488d46ab55031cff3575680d55', checkedAt: '2026-12-05' },
    { title: 'Upstream browser application', url: 'https://w1neskin.github.io/quantum-field-molecules/', checkedAt: '2026-12-05' },
    { title: 'RHF/STO-3G engine entry point', url: 'https://github.com/W1neSkin/quantum-field-molecules/blob/c82e243ed7324d488d46ab55031cff3575680d55/js/engine.js', checkedAt: '2026-12-05' },
    { title: 'Independent PySCF RHF/STO-3G H2 reference', url: 'https://qiskit-community.github.io/qiskit-nature/tutorials/01_electronic_structure.html', checkedAt: '2026-12-05' },
  ],
  licenseNotice: 'Quantum Field Molecules pinned core source is distributed under the MIT License.',
  licenseUrl: '../../assets/solvers/qft-c82e243ed7324d488d46ab55031cff3575680d55/LICENSE',
  limits: [
    'Neutral singlet only, with H/C/N/O atoms and at most eight atoms; STO-3G basis only.',
    'One Restricted Hartree–Fock single-point calculation is run at the supplied XYZ geometry. The viewer shows that supplied geometry; it is not optimized.',
    'Reported values are the engine’s RHF/STO-3G single-point outputs; additional engine values are not included or validated. The independent H2 reference is a single verified case.',
  ],
  run: runQftRHFSTO3G,
}), Object.freeze({
  id: 'nmajs-gnm',
  name: 'nmaJS · Gaussian Network Model',
  description: 'Compute a coarse-grained contact graph spectrum and relative, uncalibrated node fluctuation scores for supplied C-alpha-like coordinates. The 3D view draws explicit GNM contacts, not chemical bonds.',
  status: 'Browser adapter',
  browserExecution: 'Pinned nmaJS geometry and diagonalization modules run in a disposable same-origin browser worker using the versioned WebAssembly diagonalizer.',
  outputEvidence: 'Reports the Kirchhoff contact graph, positive-mode eigenvalues, per-node relative fluctuations, and the supplied site coordinates in a network visualization.',
  inputExample: {
    name: 'three-node-path', coordinatesAngstrom: [[0, 0, 0], [3.8, 0, 0], [7.6, 0, 0]], cutoffAngstrom: 4.1, modeCount: 2,
  },
  curatedExamples: [
    { id: 'nmajs-gnm-two-node-pair', label: 'Two-node contact pair · full spectrum', input: { name: 'two-node-pair', coordinatesAngstrom: [[0, 0, 0], [1, 0, 0]], cutoffAngstrom: 1.5, modeCount: 1 } },
    { id: 'nmajs-gnm-four-node-path', label: 'Four-node short path · full spectrum', input: { name: 'four-node-path', coordinatesAngstrom: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]], cutoffAngstrom: 1.25, modeCount: 3 } },
    { id: 'nmajs-gnm-three-leaf-star', label: 'Three-leaf contact star · full spectrum', input: { name: 'three-leaf-star', coordinatesAngstrom: [[0, 0, 0], [1, 0, 0], [-0.5, 0.8660254037844386, 0], [-0.5, -0.8660254037844386, 0]], cutoffAngstrom: 1.25, modeCount: 3 } },
  ],
  evidence: [
    { title: 'Pinned nmaJS source commit', url: 'https://github.com/JoaoRodrigues/nmaJS/tree/cb63218e4b611aec61b421d31e6eb1828567b382', checkedAt: '2026-12-06' },
    { title: 'nmaJS GNM browser application', url: 'https://joaorodrigues.github.io/nmaJS', checkedAt: '2026-12-06' },
    { title: 'GCC Runtime Library Exception 3.1 guidance', url: 'https://www.gnu.org/licenses/gcc-exception-3.1-faq.html', checkedAt: '2026-12-06' },
    { title: 'Reference-LAPACK license', url: 'https://github.com/Reference-LAPACK/lapack/blob/master/LICENSE', checkedAt: '2026-12-06' },
  ],
  licenseNotice: 'The pinned nmaJS application is MIT-licensed; runtime notices include GCC GPL-3.0/RLE3.1, Reference-LAPACK/ReferenceBLAS, and the separate Intel LAPACKE license. See the bundled notice index and original notice files.',
  licenseUrl: '../../assets/solvers/nmajs-cb63218e4b611aec61b421d31e6eb1828567b382/THIRD_PARTY_NOTICES.txt',
  limits: [
    'Coarse-grained Gaussian Network Model only: 2–64 supplied C-alpha-like sites, one connected contact graph, a finite distance cutoff, and selected positive modes.',
    'Outputs are dimensionless graph eigenvalues and relative, uncalibrated mean-square fluctuation scores; no atomic energy, molecular dynamics, calibrated B-factors, or unique 3D displacement directions are computed.',
    'Contact lines represent GNM spatial contacts and are not covalent bonds. No PDB fetching or remote service is used.',
  ],
  run: runNmaJsGNM,
}), Object.freeze({
  id: 'openmm-lj-pair',
  name: 'OpenMM · LJ, harmonic bond, and harmonic angle',
  description: 'Evaluate a custom two-site neutral Lennard–Jones system, an explicit two-site harmonic bond, or an explicit three-site harmonic angle with the OpenMM 8.2 Reference platform. Returns native energy, forces, and supplied geometry; no molecular parameterization or optimization is performed.',
  status: 'Browser adapter',
  browserExecution: 'Pinned OpenMM 8.2 WebAssembly and the Molarium C bridge run in an owned same-origin worker; the worker verifies wrapper and WASM hashes before use. Exact input shape selects the LJ, harmonic-bond, or harmonic-angle mode.',
  outputEvidence: 'LJ reports energy, X forces and analytic residuals. Harmonic-bond mode reports native energy and six force components; harmonic-angle mode reports native energy and nine Cartesian force components. Each displays its supplied generic geometry without inferred chemistry.',
  inputExample: { separationAngstrom: 4.5, sigmaNm: 0.3, epsilonKjMol: 1 },
  curatedExamples: [
    { id: 'lj-attractive-reference', label: 'Attractive pair · reference geometry', input: { separationAngstrom: 4.5, sigmaNm: 0.3, epsilonKjMol: 1 } },
    { id: 'lj-zero-energy-repulsive-force', label: 'Zero potential · repulsive force', input: { separationAngstrom: 4, sigmaNm: 0.4, epsilonKjMol: 1 } },
    { id: 'lj-attractive-tail-double-epsilon', label: 'Attractive tail · doubled epsilon', input: { separationAngstrom: 8, sigmaNm: 0.4, epsilonKjMol: 2 } },
    { id: 'lj-repulsive-short-range', label: 'Short-range repulsive pair', input: { separationAngstrom: 4, sigmaNm: 0.5, epsilonKjMol: 0.5 } },
      { id: 'bond-equilibrium', label: 'Harmonic bond · equilibrium', input: { mode: 'harmonic-bond', separationAngstrom: 2, equilibriumDistanceNm: 0.2, forceConstantKjMolNm2: 100 } },
      { id: 'bond-stretched', label: 'Harmonic bond · stretched', input: { mode: 'harmonic-bond', separationAngstrom: 3, equilibriumDistanceNm: 0.2, forceConstantKjMolNm2: 100 } },
      { id: 'bond-compressed', label: 'Harmonic bond · compressed', input: { mode: 'harmonic-bond', separationAngstrom: 1, equilibriumDistanceNm: 0.2, forceConstantKjMolNm2: 100 } },
      { id: 'bond-stiffness-doubled', label: 'Harmonic bond · doubled stiffness', input: { mode: 'harmonic-bond', separationAngstrom: 3, equilibriumDistanceNm: 0.2, forceConstantKjMolNm2: 200 } },
      { id: 'angle-equilibrium-right', label: 'Harmonic angle · right-angle equilibrium', input: { mode: 'harmonic-angle', armLengthAngstrom: 1, angleDegrees: 90, equilibriumAngleDegrees: 90, forceConstantKjMolRad2: 100 } },
      { id: 'angle-widened-sixty', label: 'Harmonic angle · widened from 30°', input: { mode: 'harmonic-angle', armLengthAngstrom: 1, angleDegrees: 60, equilibriumAngleDegrees: 30, forceConstantKjMolRad2: 100 } },
      { id: 'angle-compressed-sixty', label: 'Harmonic angle · compressed from 90°', input: { mode: 'harmonic-angle', armLengthAngstrom: 1, angleDegrees: 60, equilibriumAngleDegrees: 90, forceConstantKjMolRad2: 100 } },
      { id: 'angle-stiffness-doubled-sixty', label: 'Harmonic angle · doubled stiffness', input: { mode: 'harmonic-angle', armLengthAngstrom: 1, angleDegrees: 60, equilibriumAngleDegrees: 30, forceConstantKjMolRad2: 200 } },
  ],
  evidence: [
    { title: 'Pinned Molarium Local Lab 1.0.0 runtime manifest', url: 'https://molarium.org/local-lab-manifest.json', checkedAt: '2026-12-06' },
    { title: 'Reviewed OpenMM C bridge source', url: 'https://github.com/rafwiewiora/molarium/blob/f362735706a3455ab37f2a16d94acf9cbbccdc2e/openmm/molarium_openmm.cpp', checkedAt: '2026-12-06' },
    { title: 'OpenMM 8.2 nonbonded parameter units', url: 'https://docs.openmm.org/8.2.0/api-python/generated/openmm.openmm.NonbondedForce.html', checkedAt: '2026-12-06' },
    { title: 'OpenMM 8.2 harmonic angle force API', url: 'https://docs.openmm.org/8.2.0/api-python/generated/openmm.openmm.HarmonicAngleForce.html', checkedAt: '2026-12-07' },
    { title: 'Independent Lennard–Jones equation', url: 'https://docs.lammps.org/pair_lj.html', checkedAt: '2026-12-06' },
  ],
  licenseNotice: 'OpenMM 8.2 uses its MIT notice; the Molarium Apache-2.0 license, NOTICE, third-party inventory, OpenMM license, and 3Dmol BSD-3-Clause license are bundled beside the runtime.',
  licenseUrl: '../../assets/solvers/openmm-molarium-v1.0.0/notices/NOTICE.txt',
  limits: [
    'LJ mode: exactly two generic neutral sites with explicit numeric parameters and supplied coordinates. Sites are not chemically parameterized argon atoms.',
    'LJ mode: one single-point Reference-platform energy and force calculation; no geometry minimization, periodic boundary conditions, bonds, or force-field parameterization.',
    'LJ reference inputs are checked against the analytic 12/6 equation. Harmonic modes evaluate one explicit generic interaction at supplied geometry; no mode establishes molecular accuracy.',
    'Harmonic-bond input uses exactly mode, separationAngstrom, equilibriumDistanceNm and forceConstantKjMolNm2; its interaction is explicit and not inferred chemistry.',
    'Harmonic-angle input uses exactly mode, armLengthAngstrom, angleDegrees, equilibriumAngleDegrees and forceConstantKjMolRad2. It reports a fixed-geometry model energy and forces; generic sites and interaction arms are not atoms or inferred chemical bonds. It does not minimize or run dynamics, and does not establish molecular accuracy.',
  ],
    run: runOpenMMVariant,
}), Object.freeze({
  id: lammpsDispatcher.id,
  name: 'LAMMPS · reduced LJ and explicit harmonic valence',
  description: 'Existing two-site reduced Lennard–Jones mode plus bounded static explicit harmonic bond, angle, and dihedral energy inputs using the pinned serial LAMMPS WebAssembly runtime.',
  status: 'Browser adapter',
  browserExecution: 'Pinned lammps.js 1.6.2 serial WebAssembly runs in a disposable same-origin worker. Harmonic mode accepts explicit bounded reduced-unit topology and requests one static step without a time-integration fix; Float32 coordinate transport must match the supplied points.',
  outputEvidence: 'Existing LJ outputs remain unchanged. Harmonic mode reports raw total, bond and angle energies and centered caller-supplied schematic points; no forces, minimization or inferred topology.',
  inputExample: { initialDistance: 1.5, epsilon: 1, sigma: 1, cutoff: 2.5, maxIterations: 1000 },
  curatedExamples: [
    { id: 'baseline', label: 'Baseline · ε=1 σ=1', input: { initialDistance: 1.5, epsilon: 1, sigma: 1, cutoff: 2.5, maxIterations: 1000 } },
    { id: 'epsilon-half', label: 'Half ε · same initial separation', input: { initialDistance: 1.5, epsilon: 0.5, sigma: 1, cutoff: 2.5, maxIterations: 1000 } },
    { id: 'sigma-three-quarters', label: 'Three-quarter σ · same initial separation', input: { initialDistance: 1.5, epsilon: 1, sigma: 0.75, cutoff: 2.5, maxIterations: 1000 } },
    { id: 'scaled-distance-equals-sigma', label: 'Initial separation equals σ', input: { initialDistance: 1.25, epsilon: 1.5, sigma: 1.25, cutoff: 3, maxIterations: 1000 } },
    { id: 'harmonic-bond-baseline', label: 'Harmonic bond · baseline', input: { name: 'bond-baseline', coordinatesReduced: [[0,0,0],[2,0,0]], siteLabels: ['A','B'], bonds: [{ i:0,j:1,forceConstant:2,equilibriumDistance:1.5 }], angles: [] } },
    { id: 'harmonic-bond-force-constant-scale', label: 'Harmonic bond · doubled force constant', input: { name: 'bond-force-constant-scale', coordinatesReduced: [[0,0,0],[2,0,0]], siteLabels: ['A','B'], bonds: [{ i:0,j:1,forceConstant:4,equilibriumDistance:1.5 }], angles: [] } },
    { id: 'harmonic-angle-right-angle', label: 'Harmonic angle · right angle', input: { name: 'angle-right-angle', coordinatesReduced: [[0,0,0],[2,0,0],[2,2,0]], siteLabels: ['A','B','C'], bonds: [], angles: [{ i:0,center:1,j:2,forceConstant:2,equilibriumDegrees:60 }] } },
    { id: 'harmonic-combined-bond-and-angle', label: 'Harmonic bond and angle', input: { name: 'combined-bond-and-angle', coordinatesReduced: [[0,0,0],[2,0,0],[2,2,0]], siteLabels: ['A','B','C'], bonds: [{ i:0,j:1,forceConstant:2,equilibriumDistance:1.5 }], angles: [{ i:0,center:1,j:2,forceConstant:2,equilibriumDegrees:60 }] } },
    { id: 'dihedral-cis-plus-n1', label: 'Harmonic dihedral · cis, n=1', input: {"name":"dihedral-cis-plus-n1","coordinatesReduced":[[0,1,0],[0,0,0],[1,0,0],[1,1,0]],"siteLabels":["P1","P2","P3","P4"],"bonds":[{"i":0,"j":1,"forceConstant":0,"equilibriumDistance":1},{"i":1,"j":2,"forceConstant":0,"equilibriumDistance":1},{"i":2,"j":3,"forceConstant":0,"equilibriumDistance":1}],"angles":[],"dihedrals":[{"i":0,"j":1,"k":2,"l":3,"forceConstant":2,"sign":1,"multiplicity":1}]} },
    { id: 'dihedral-trans-plus-n1', label: 'Harmonic dihedral · trans, n=1', input: {"name":"dihedral-trans-plus-n1","coordinatesReduced":[[0,1,0],[0,0,0],[1,0,0],[1,-1,0]],"siteLabels":["P1","P2","P3","P4"],"bonds":[{"i":0,"j":1,"forceConstant":0,"equilibriumDistance":1},{"i":1,"j":2,"forceConstant":0,"equilibriumDistance":1},{"i":2,"j":3,"forceConstant":0,"equilibriumDistance":1}],"angles":[],"dihedrals":[{"i":0,"j":1,"k":2,"l":3,"forceConstant":2,"sign":1,"multiplicity":1}]} },
    { id: 'dihedral-orthogonal-minus-n2', label: 'Harmonic dihedral · orthogonal, d=−1, n=2', input: {"name":"dihedral-orthogonal-minus-n2","coordinatesReduced":[[0,1,0],[0,0,0],[1,0,0],[1,0,1]],"siteLabels":["P1","P2","P3","P4"],"bonds":[{"i":0,"j":1,"forceConstant":0,"equilibriumDistance":1},{"i":1,"j":2,"forceConstant":0,"equilibriumDistance":1},{"i":2,"j":3,"forceConstant":0,"equilibriumDistance":1}],"angles":[],"dihedrals":[{"i":0,"j":1,"k":2,"l":3,"forceConstant":1.5,"sign":-1,"multiplicity":2}]} },
    { id: 'dihedral-orthogonal-plus-n0', label: 'Harmonic dihedral · orthogonal, n=0', input: {"name":"dihedral-orthogonal-plus-n0","coordinatesReduced":[[0,1,0],[0,0,0],[1,0,0],[1,0,1]],"siteLabels":["P1","P2","P3","P4"],"bonds":[{"i":0,"j":1,"forceConstant":0,"equilibriumDistance":1},{"i":1,"j":2,"forceConstant":0,"equilibriumDistance":1},{"i":2,"j":3,"forceConstant":0,"equilibriumDistance":1}],"angles":[],"dihedrals":[{"i":0,"j":1,"k":2,"l":3,"forceConstant":1.25,"sign":1,"multiplicity":0}]} },
    { id: 'dihedral-cis-minus-n0', label: 'Harmonic dihedral · cis, d=−1, n=0', input: {"name":"dihedral-cis-minus-n0","coordinatesReduced":[[0,1,0],[0,0,0],[1,0,0],[1,1,0]],"siteLabels":["P1","P2","P3","P4"],"bonds":[{"i":0,"j":1,"forceConstant":0,"equilibriumDistance":1},{"i":1,"j":2,"forceConstant":0,"equilibriumDistance":1},{"i":2,"j":3,"forceConstant":0,"equilibriumDistance":1}],"angles":[],"dihedrals":[{"i":0,"j":1,"k":2,"l":3,"forceConstant":3,"sign":-1,"multiplicity":0}]} },
    { id: 'dihedral-two-components-mixed-bond', label: 'Harmonic dihedrals · two components and one bond', input: {"name":"dihedral-two-components-mixed-bond","coordinatesReduced":[[0,1,0],[0,0,0],[1,0,0],[1,1,0],[4,1,0],[4,0,0],[5,0,0],[5,-1,0]],"siteLabels":["P1","P2","P3","P4","P5","P6","P7","P8"],"bonds":[{"i":0,"j":1,"forceConstant":2,"equilibriumDistance":0.5},{"i":1,"j":2,"forceConstant":0,"equilibriumDistance":1},{"i":2,"j":3,"forceConstant":0,"equilibriumDistance":1},{"i":4,"j":5,"forceConstant":0,"equilibriumDistance":1},{"i":5,"j":6,"forceConstant":0,"equilibriumDistance":1},{"i":6,"j":7,"forceConstant":0,"equilibriumDistance":1}],"angles":[{"i":0,"center":1,"j":2,"forceConstant":3,"equilibriumDegrees":90}],"dihedrals":[{"i":0,"j":1,"k":2,"l":3,"forceConstant":0.5,"sign":1,"multiplicity":2},{"i":4,"j":5,"k":6,"l":7,"forceConstant":0.75,"sign":-1,"multiplicity":3}]} },
  ],
  evidence: [
    { title: 'Pinned lammps.js wrapper source', url: 'https://github.com/andeplane/lammps.js/tree/c6e5499716c87ba688d60e9b90edbc49d5fb748c', checkedAt: '2026-12-06' },
    { title: 'Pinned LAMMPS native source', url: 'https://github.com/lammps/lammps/tree/098ffdefa525cabc82272925de02e9884f58c657', checkedAt: '2026-12-06' },
    { title: 'Selected serial browser build recipe', url: 'https://github.com/andeplane/lammps.js/blob/c6e5499716c87ba688d60e9b90edbc49d5fb748c/cpp/build.py', checkedAt: '2026-12-06' },
    { title: 'Published runtime and source manifest', url: 'https://wowo515151.github.io/crystal-developer/assets/solvers/lammps-js-1.6.2-c6e5499/runtime-manifest.json', checkedAt: '2026-12-06' },
    { title: 'Published selected corresponding-source archive', url: 'https://wowo515151.github.io/crystal-developer/assets/solvers/lammps-js-1.6.2-c6e5499/source/lammps-corresponding-source.tar.gz', checkedAt: '2026-12-06' },
    { title: 'Published source archive inventory', url: 'https://wowo515151.github.io/crystal-developer/assets/solvers/lammps-js-1.6.2-c6e5499/source/lammps-source-packet-manifest.json', checkedAt: '2026-12-06' },
    { title: 'Complete GPL, MIT, and renderer notices', url: 'https://wowo515151.github.io/crystal-developer/assets/solvers/lammps-js-1.6.2-c6e5499/notices/THIRD_PARTY_NOTICES.txt', checkedAt: '2026-12-06' },
    { title: 'Private hosted Chrome numerical pilot', url: 'https://github.com/wowo515151/crystal-developer/actions/runs/47644844364', checkedAt: '2026-12-06' },
  ],
  licenseNotice: 'The pinned wrapper and native LAMMPS source LICENSE files are GPL-2.0. The npm manifest separately claims MIT and is retained as provenance. Full wrapper/native GPL-2.0, project MIT, and 3Dmol BSD-3-Clause texts are published beside the source packet. The runtime manifest lists source/archive SHA-256 hashes and the selected build recipe.',
  licenseUrl: '../../assets/solvers/lammps-js-1.6.2-c6e5499/notices/THIRD_PARTY_NOTICES.txt',
  limits: [
    'LJ mode remains exactly two generic nonperiodic sites. Harmonic mode accepts 2–8 generic sites with explicit bounded bond/angle records; no arbitrary LAMMPS commands are accepted.',
    'LJ mode is one pair-potential calculation and local minimization, not general molecular dynamics, material modeling, or physical species parameterization.',
    'For LJ mode, reported energy values are raw reduced Lennard–Jones energy units and are not divided by the supplied epsilon coefficient; its length metrics are reduced by sigma.',
    'Displayed sites are schematic only. They are not Argon atoms or physical molecular coordinates.',
    'Harmonic modes report static explicit reduced-unit valence energies only; no forces, minimization, dynamics, physical mapping or molecular-accuracy claim. The proposed dihedral term follows K[1 + d cos(n phi)] with caller-supplied d and n. The six frozen cases provide verification inputs; the normal Chrome checks require four independent native energy values and include n=0 cases. The cosine reference does not qualify signed torsion orientation or map these generic points to a molecular force field. The public packet records the pinned selected source/build closure but makes no independent rebuild or bit-identical runtime claim.',
  ],
  run: lammpsDispatcher.run,
}), Object.freeze({
  id: 'webgpu-q-cpu-h2',
  name: 'webgpu-q · CPU RHF / STO-3G H₂',
  description: 'Run the pinned webgpu-q CPU RHF/STO-3G single-point path for neutral singlet H₂ at supplied coordinates. This adapter uses CPU code only and does not optimize geometry.',
  status: 'Browser adapter',
  browserExecution: 'The exact v0.12.0 CPU source closure is compiled in the guarded hosted site build and loaded from a same-origin disposable worker; WebGPU is not used.',
  outputEvidence: 'Reports the RHF total energy, the source-derived electronic-energy field, nuclear repulsion, convergence, SCF iterations, and supplied XYZ geometry.',
  inputExample: { xyzText: '2\nH2 at 0.735 angstrom along X\nH -0.367500 0.000000 0.000000\nH 0.367500 0.000000 0.000000', charge: 0, multiplicity: 1, method: 'RHF', basis: 'STO-3G' },
  evidence: [
    { title: 'Pinned webgpu-q v0.12.0 source', url: 'https://github.com/abgnydn/webgpu-q/tree/aad6fc7525488242b0665a7e0c5df019a1810b02', checkedAt: '2026-12-06' },
    { title: 'Pinned CPU RHF calculation path', url: 'https://github.com/abgnydn/webgpu-q/blob/aad6fc7525488242b0665a7e0c5df019a1810b02/src/chemistry/hf-scf.ts', checkedAt: '2026-12-06' },
    { title: 'Independent PySCF RHF/STO-3G H2 reference', url: 'https://qiskit-community.github.io/qiskit-nature/tutorials/01_electronic_structure.html', checkedAt: '2026-12-06' },
  ],
  licenseNotice: 'The app source is MIT; the HF code includes PySCF-derived Apache-2.0 portions and STO-3G basis data attribution under CC-BY-4.0. Original notices and license texts are bundled.',
  licenseUrl: '../../assets/solvers/webgpu-q-v0.12.0/aad6fc7525488242b0665a7e0c5df019a1810b02/notices/NOTICE.txt',
  limits: [
    'Current public adapter accepts only exactly two hydrogen atoms, neutral charge, singlet multiplicity, RHF method, and STO-3G basis.',
    'CPU path only. The tested independent total-energy reference is H2 at 0.735 angstrom; this is not a general molecular-chemistry accuracy claim.',
    'The electronic-energy field is derived from total energy minus nuclear repulsion. The viewer displays supplied geometry, without optimization.',
  ],
  run: runWebgpuQCpuH2,
}), Object.freeze({
  id: 'huckel-pi',
  name: 'First-party Hückel π graph model',
  description: 'Compute the closed-shell π-only Hückel spectrum, site populations, and edge bond orders for an explicitly supplied carbon pz conjugation graph. Coordinates are schematic display positions; graph edges alone define the model.',
  status: 'Browser adapter',
  browserExecution: 'First-party authored JavaScript runs in a disposable same-origin module worker. No external engine, package, or service is used.',
  outputEvidence: 'Reports all orbital energies in eV, total π-electronic model energy, per-site π populations, edge bond orders in caller edge order, and a labeled graph view.',
  inputExample: {
    name: 'benzene-c6-cycle',
    coordinatesAngstrom: [[1.4, 0, 0], [0.7, 1.212435565298214, 0], [-0.7, 1.212435565298214, 0], [-1.4, 0, 0], [-0.7, -1.212435565298214, 0], [0.7, -1.212435565298214, 0]],
    conjugationEdges: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [0, 5]],
    electronCount: 6, alphaEv: 0, betaEv: -1,
  },
  curatedExamples: [
    { id: 'benzene-c6-cycle', label: 'Benzene · six-site π ring', input: {
      name: 'benzene-c6-cycle',
      coordinatesAngstrom: [[1.4, 0, 0], [0.7, 1.212435565298214, 0], [-0.7, 1.212435565298214, 0], [-1.4, 0, 0], [-0.7, -1.212435565298214, 0], [0.7, -1.212435565298214, 0]],
      conjugationEdges: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [0, 5]], electronCount: 6, alphaEv: 0, betaEv: -1,
    } },
    { id: 'open-c6-zigzag-chain', label: 'Open chain · six-site π path', input: {
      name: 'open-c6-zigzag-chain',
      coordinatesAngstrom: [[0, 0, 0], [1.4, 0, 0], [2.1, 1.212435565298214, 0], [3.5, 1.212435565298214, 0], [4.2, 2.424871130596428, 0], [5.6, 2.424871130596428, 0]],
      conjugationEdges: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5]], electronCount: 6, alphaEv: 0, betaEv: -1,
    } },
    { id: 'fused-six-six-c10', label: 'Fused 6+6 · ten-site π graph', input: {
      name: 'fused-six-six-c10',
      coordinatesAngstrom: [[0, 1, 0], [0, -1, 0], [-1, -2, 0], [-3, -1, 0], [-3, 1, 0], [-1, 2, 0], [1, -2, 0], [3, -1, 0], [3, 1, 0], [1, 2, 0]],
      conjugationEdges: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [0, 5], [1, 6], [6, 7], [7, 8], [8, 9], [0, 9]],
      electronCount: 10, alphaEv: 0, betaEv: -1,
    } },
    { id: 'fused-five-seven-c10', label: 'Fused 5+7 · ten-site π graph', input: {
      name: 'fused-five-seven-c10',
      coordinatesAngstrom: [[0, 1, 0], [0, -1, 0], [-2, -1.5, 0], [-3, 0, 0], [-2, 1.5, 0], [1, -2, 0], [3, -2, 0], [4, 0, 0], [3, 2, 0], [1, 2, 0]],
      conjugationEdges: [[0, 1], [1, 2], [2, 3], [3, 4], [0, 4], [1, 5], [5, 6], [6, 7], [7, 8], [8, 9], [0, 9]],
      electronCount: 10, alphaEv: 0, betaEv: -1,
    } },
  ],
  evidence: [
    { title: 'MIT 5.61 lecture 26 · Hückel theory', url: 'https://ocw.mit.edu/courses/5-61-physical-chemistry-fall-2017/0d3d7427e4180c2e1b59bb0c09827092_MIT5_61F17_lec26.pdf', checkedAt: '2026-12-06' },
    { title: 'UC Davis course notes · Hückel approximations', url: 'https://chem.libretexts.org/Courses/University_of_California_Davis/Chem_110B%3A_Physical_Chemistry_II/Chapter_10A%3A_Electronic_Structure_Fundamentals/2.08%3A_Further_approximations_in_MO_theory', checkedAt: '2026-12-06' },
  ],
  licenseNotice: 'First-party authored code is covered by the existing Crystal Developer repository MIT License.',
  licenseUrl: '../../LICENSE',
  limits: [
    'The input is an explicitly supplied connected graph of 2–32 carbon pz sites, with maximum site degree three and an even electron count; the graph is not inferred from coordinates.',
    'alphaEv=0 and betaEv=-1 eV are illustrative, unfitted defaults. A partially occupied degenerate frontier is rejected; this adapter does not add electron smearing or an alternate occupation rule.',
    'The model is a closed-shell, orthonormal-basis, π-only Hückel adjacency model. It is not ab initio, SCF, a molecular total energy, geometry optimization, or physically calibrated prediction.',
    'The 3D view is a schematic labeled graph with populations and user-specified conjugation edges; it does not render orbital shapes or determine molecular geometry.',
  ],
  run: runHuckelPi,
}), Object.freeze({
  id: 'first-party-gnm',
  name: 'First-party Gaussian Network Model',
  description: 'Compute the contact-graph Laplacian spectrum and relative uncalibrated node fluctuations for 2–64 supplied sites. Supplied Cartesian coordinates define spatial contacts and are shown in the 3D network view. An optional reference-site choice adds a normalized scalar correlation row to numeric output.',
  status: 'Browser adapter',
  browserExecution: 'First-party JavaScript and the shared first-party symmetric eigensolver run in a disposable same-origin module worker; no external solver package or service is used.',
  outputEvidence: 'Reports the full selected positive Laplacian spectrum, relative uncalibrated per-site fluctuation scores, the exact distance-defined contacts, and the supplied 3D coordinates. If requested, it also reports one normalized selected-mode correlation row as numeric metrics.',
  inputExample: {
    name: 'cube-edges-cutoff-4-1',
    coordinatesAngstrom: [
      [-2.711136697446, -1.631142371878, -0.905048269668],
      [-0.468421089837, -2.555417250469, 2.020006029348],
      [-2.597066589787, 2.014889063522, 0.159584428786],
      [-0.354350982179, 1.090614184931, 3.084638727802],
      [0.354350982179, -1.090614184931, -3.084638727802],
      [2.597066589787, -2.014889063522, -0.159584428786],
      [0.468421089837, 2.555417250469, -2.020006029348],
      [2.711136697446, 1.631142371878, 0.905048269668],
    ],
    cutoffAngstrom: 4.1,
    modeCount: 7,
  },
  curatedExamples: [
    { id: 'cube-edges-cutoff-4-1', label: 'Cube · 12 contacts (4.1 Å cutoff)', input: {
      name: 'cube-edges-cutoff-4-1',
      coordinatesAngstrom: [[-2.711136697446, -1.631142371878, -0.905048269668], [-0.468421089837, -2.555417250469, 2.020006029348], [-2.597066589787, 2.014889063522, 0.159584428786], [-0.354350982179, 1.090614184931, 3.084638727802], [0.354350982179, -1.090614184931, -3.084638727802], [2.597066589787, -2.014889063522, -0.159584428786], [0.468421089837, 2.555417250469, -2.020006029348], [2.711136697446, 1.631142371878, 0.905048269668]],
      cutoffAngstrom: 4.1, modeCount: 7,
    } },
    { id: 'cube-distance-1-or-2-cutoff-5-5', label: 'Cube · 24 contacts (5.5 Å cutoff)', input: {
      name: 'cube-distance-1-or-2-cutoff-5-5',
      coordinatesAngstrom: [[-2.711136697446, -1.631142371878, -0.905048269668], [-0.468421089837, -2.555417250469, 2.020006029348], [-2.597066589787, 2.014889063522, 0.159584428786], [-0.354350982179, 1.090614184931, 3.084638727802], [0.354350982179, -1.090614184931, -3.084638727802], [2.597066589787, -2.014889063522, -0.159584428786], [0.468421089837, 2.555417250469, -2.020006029348], [2.711136697446, 1.631142371878, 0.905048269668]],
      cutoffAngstrom: 5.5, modeCount: 7,
    } },
  ],
  evidence: [
    { title: 'Bahar, Atilgan & Erman, 1997 · Gaussian network model', url: 'https://pubmed.ncbi.nlm.nih.gov/9218955/', checkedAt: '2026-12-06' },
    { title: 'Original GNM paper', url: 'https://ccbb.pitt.edu/archive/PDFs/DynPro97.pdf', checkedAt: '2026-12-06' },
    { title: 'oGNM method · Kirchhoff matrix and mode expansion', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC1538811/', checkedAt: '2026-12-06' },
  ],
  licenseNotice: 'The first-party GNM adapter and numerical helper are covered by the existing Crystal Developer repository MIT License.',
  licenseUrl: '../../LICENSE',
  limits: [
    'This is an unweighted Gaussian Network Model for 2–64 supplied sites, one connected spatial contact graph, and selected positive Laplacian modes.',
    'The base input is name, coordinatesAngstrom, cutoffAngstrom, and modeCount; optional correlationReferenceSite is a one-based site index. Contacts are formed when pair distance is strictly less than the cutoff; coordinates define both the graph and the displayed positions.',
    'Node values are relative and uncalibrated graph-model fluctuations. They are not B-factors, atomistic energies, molecular dynamics, or unique three-dimensional displacement directions.',
    'The optional one-based reference-site row reports signed scalar selected-mode correlations in numeric metrics only; network colors remain relative fluctuations. Correlations do not specify displacement directions, trajectories, or calibrated biology.',
    'This is a separate original first-party technique, not a modification or fallback for nmaJS. The network and matrix methods share only the numerical symmetric eigensolver helper.',
  ],
  run: runFirstPartyGNM,
}), Object.freeze({
  id: 'first-party-anm',
  name: 'First-party anisotropic network model',
  description: 'Compute a supplied-coordinate central-force network spectrum. The original five-field model reports relative fluctuation traces; an explicit six-field variant accepts caller-supplied relative masses and reports mass-weighted model eigenvalues and relative angular-frequency factors. Coordinates define contacts, spring directions, and the 3D display.',
  status: 'Browser adapter',
  browserExecution: 'First-party JavaScript and the shared first-party symmetric eigensolver run in a disposable same-origin module worker; no external engine, package, or service is used.',
  outputEvidence: 'The original five-field model reports selected positive eigenvalues and relative fluctuation traces. The six-field relative-mass variant reports selected mass-weighted eigenvalues and square-root relative model angular-frequency factors, exact contacts, and supplied coordinates; these arbitrary model quantities are not physical frequencies or calibrated molecular outputs.',
  inputExample: {
    name: 'anm-tetrahedron-full-gamma1',
    coordinatesAngstrom: [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]],
    cutoffAngstrom: 3,
    modeCount: 6,
    springScale: 1,
  },
  curatedExamples: [
    { id: 'anm-tetrahedron-full-gamma1', label: 'Tetrahedron · spring scale 1', input: {
      name: 'anm-tetrahedron-full-gamma1', coordinatesAngstrom: [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]],
      cutoffAngstrom: 3, modeCount: 6, springScale: 1,
    } },
    { id: 'anm-tetrahedron-full-gamma2', label: 'Tetrahedron · spring scale 2', input: {
      name: 'anm-tetrahedron-full-gamma2', coordinatesAngstrom: [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]],
      cutoffAngstrom: 3, modeCount: 6, springScale: 2,
    } },
    { id: 'mass-anm-tetrahedron-unit-full', label: 'Unit relative masses · full modes', input: {"name":"mass-anm-tetrahedron-unit-full","coordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"cutoffAngstrom":3,"modeCount":6,"springScale":1,"relativeMasses":[1,1,1,1]} },
    { id: 'mass-anm-tetrahedron-uniform4-full', label: 'Uniform relative masses 4 · full modes', input: {"name":"mass-anm-tetrahedron-uniform4-full","coordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"cutoffAngstrom":3,"modeCount":6,"springScale":1,"relativeMasses":[4,4,4,4]} },
    { id: 'mass-anm-tetrahedron-heavy-apex-full', label: 'Heavy apex relative mass 4 · full modes', input: {"name":"mass-anm-tetrahedron-heavy-apex-full","coordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"cutoffAngstrom":3,"modeCount":6,"springScale":1,"relativeMasses":[4,1,1,1]} },
    { id: 'mass-anm-tetrahedron-heavy-apex-lowest-pair', label: 'Heavy apex relative mass 4 · lowest two modes', input: {"name":"mass-anm-tetrahedron-heavy-apex-lowest-pair","coordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"cutoffAngstrom":3,"modeCount":2,"springScale":1,"relativeMasses":[4,1,1,1]} },
    { id: 'mass-anm-tetrahedron-heavy-apex-spring4', label: 'Heavy apex relative mass 4 · spring scale 4', input: {"name":"mass-anm-tetrahedron-heavy-apex-spring4","coordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"cutoffAngstrom":3,"modeCount":6,"springScale":4,"relativeMasses":[4,1,1,1]} },
  ],
  evidence: [
    { title: 'Eyal, Yang & Bahar, 2006 · Anisotropic network model: systematic evaluation and a new web interface', url: 'https://academic.oup.com/bioinformatics/article/22/21/2619/251345', checkedAt: '2026-12-06' },
    { title: 'Eyal, Yang & Bahar, 2006 · University of Pittsburgh PDF', url: 'https://anm.csb.pitt.edu/anmdocs/2619.pdf', checkedAt: '2026-12-06' },
    { title: 'ANM covariance, pseudoinverse, and rigid modes', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC3294121/', checkedAt: '2026-12-06' },
  ],
  licenseNotice: 'The first-party ANM adapters, dispatcher, contracts, workers, cores, and shared numerical helper are covered by the existing Crystal Developer repository MIT License.',
  licenseUrl: '../../LICENSE',
  limits: [
    'The original five-field ANM mode uses exactly these input fields: name, coordinatesAngstrom, cutoffAngstrom, modeCount, and springScale. It accepts 4–20 supplied sites and requires a connected network with exactly six rigid zero modes.',
    'Coordinates determine strict distance-based contacts and central-force directions; contact lines are not chemical bonds. Geometry is shown as supplied and is not optimized.',
    'In the original five-field mode, eigenvalues use arbitrary model spring-scale units and per-site outputs are relative, uncalibrated displacement-covariance traces, not B-factors. That mode does not compute atomistic energy, molecular dynamics, masses, physical frequencies, physical spring calibration, or unique individual degenerate-mode directions.',
    'This is distinct from nmaJS GNM and does not modify or fall back to it. The network and matrix methods share only the symmetric eigensolver helper.',
    'The explicit mass-weighted variant adds exactly one caller-supplied relativeMasses array to those five fields and uses the original central-force contact Hessian with relative mass weighting. This variant accepts 4-8 supplied sites within +/-20 Angstrom and one relative mass in [1,16] per site; the separate original mode retains its 4-20-site scope. It reports arbitrary-model eigenvalues and square-root relative model angular-frequency factors only; these are not physical frequencies, atom masses, covariance, forces, energy, or molecular dynamics.',
  ],
  run: runFirstPartyANMVariant,
}), Object.freeze({
  id: 'first-party-distance-geometry',
  name: 'First-party complete distance geometry',
  description: 'Reconstruct a centered 1–3D point configuration from a complete matrix of caller-supplied squared distances in Å². Lines show distance constraints, not chemical bonds.',
  status: 'Browser adapter',
  browserExecution: 'Original classical multidimensional scaling runs in a disposable same-origin module worker using the shared first-party symmetric eigensolver; no external engine, package, or service is used.',
  outputEvidence: 'Reports embedding rank, positive Gram eigenvalues in Å², every signed pairwise squared-distance residual, centered reconstructed coordinates, and exact caller site labels.',
  inputExample: {
    name: 'regular-tetrahedron',
    squaredDistancesAngstrom2: [[0, 8, 8, 8], [8, 0, 8, 8], [8, 8, 0, 8], [8, 8, 8, 0]],
    siteLabels: ['S1', 'S2', 'S3', 'S4'],
  },
  curatedExamples: [
    { id: 'regular-tetrahedron', label: 'Tetrahedron · 3D rank 3', input: {
      name: 'regular-tetrahedron',
      squaredDistancesAngstrom2: [[0, 8, 8, 8], [8, 0, 8, 8], [8, 8, 0, 8], [8, 8, 8, 0]],
      siteLabels: ['S1', 'S2', 'S3', 'S4'],
    } },
    { id: 'planar-square', label: 'Square · 2D rank 2', input: {
      name: 'planar-square',
      squaredDistancesAngstrom2: [[0, 4, 8, 4], [4, 0, 4, 8], [8, 4, 0, 4], [4, 8, 4, 0]],
      siteLabels: ['S1', 'S2', 'S3', 'S4'],
    } },
    { id: 'collinear-three', label: 'Line · 1D rank 1', input: {
      name: 'collinear-three',
      squaredDistancesAngstrom2: [[0, 1, 4], [1, 0, 1], [4, 1, 0]],
      siteLabels: ['S1', 'S2', 'S3'],
    } },
    { id: 'regular-tetrahedron-scale2', label: 'Scaled tetrahedron · rank 3', input: {
      name: 'regular-tetrahedron-scale2',
      squaredDistancesAngstrom2: [[0, 32, 32, 32], [32, 0, 32, 32], [32, 32, 0, 32], [32, 32, 32, 0]],
      siteLabels: ['S1', 'S2', 'S3', 'S4'],
    } },
  ],
  evidence: [
    { title: 'Euclidean distance geometry and applications · author research paper', url: 'https://arxiv.org/abs/1205.0349', checkedAt: '2026-12-06' },
    { title: 'A dual basis approach to multidimensional scaling · author research paper', url: 'https://arxiv.org/abs/2303.05682v2', checkedAt: '2026-12-06' },
  ],
  licenseNotice: 'The first-party distance-geometry adapter, contract, worker, core, and shared numerical helper are covered by the existing Crystal Developer repository MIT License.',
  licenseUrl: '../../LICENSE',
  limits: [
    'Input is a complete, finite, exactly symmetric squared-distance matrix in Å² for 2–20 distinct sites; incomplete distances are rejected rather than inferred.',
    'The three input fields are name, squaredDistancesAngstrom2, and siteLabels. The centered reconstruction is unique only up to rigid rotation and reflection; no unique orientation or handedness is inferred.',
    'All site pairs are shown as supplied distance constraints, not chemical bonds. No atom identity, bond perception, molecular energy, optimization, chirality, or molecular accuracy is inferred.',
    'This is an original first-party classical multidimensional scaling technique. The network and matrix methods share only the symmetric eigensolver helper.',
  ],
  run: runFirstPartyDistanceGeometry,
}), Object.freeze({
  id: 'first-party-proper-superposition',
  name: 'First-party proper rigid point superposition',
  description: 'Align caller-ordered source points to same-index target points with a fixed-scale proper rotation and translation, optionally using caller-supplied relative weights. The 3D view shows aligned source points only; it does not overlay the target set.',
  status: 'Browser adapter',
  browserExecution: 'Original first-party JavaScript performs a Horn unit-quaternion rigid fit in a disposable same-origin module worker; no external engine, package, or service is used.',
  outputEvidence: 'The original equal-weight input reports RMSD; an optional relativeWeights field reports weighted RMSD. Both report unweighted per-pair residual distances in ångströms and aligned source points with caller labels.',
  inputExample: {
    name: 'tetra-proper-rotation-translation',
    sourceCoordinatesAngstrom: [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]],
    targetCoordinatesAngstrom: [[2, -1, 6], [4, -1, 4], [2, -3, 4], [4, -3, 6]],
    siteLabels: ['S1', 'S2', 'S3', 'S4'],
  },
  curatedExamples: [
    { id: 'tetra-proper-rotation-translation', label: 'Tetrahedron · proper rotation and translation', input: {
      name: 'tetra-proper-rotation-translation',
      sourceCoordinatesAngstrom: [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]],
      targetCoordinatesAngstrom: [[2, -1, 6], [4, -1, 4], [2, -3, 4], [4, -3, 6]],
      siteLabels: ['S1', 'S2', 'S3', 'S4'],
    } },
    { id: 'tetra-scale-fixed-at-one', label: 'Tetrahedron · scale remains fixed', input: {
      name: 'tetra-scale-fixed-at-one',
      sourceCoordinatesAngstrom: [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]],
      targetCoordinatesAngstrom: [[2, 2, 2], [2, -2, -2], [-2, 2, -2], [-2, -2, 2]],
      siteLabels: ['S1', 'S2', 'S3', 'S4'],
    } },
    { id: 'anisotropic-tetra-reflection-proper-only', label: 'Anisotropic tetrahedron · reflection forbidden', input: {
      name: 'anisotropic-tetra-reflection-proper-only',
      sourceCoordinatesAngstrom: [[1, 2, 3], [1, -2, -3], [-1, 2, -3], [-1, -2, 3]],
      targetCoordinatesAngstrom: [[-1, 2, 3], [-1, -2, -3], [1, 2, -3], [1, -2, 3]],
      siteLabels: ['S1', 'S2', 'S3', 'S4'],
    } },
    { id: 'planar-noncollinear-triangle', label: 'Planar triangle · noncollinear', input: {
      name: 'planar-noncollinear-triangle',
      sourceCoordinatesAngstrom: [[0, 0, 0], [2, 0, 0], [0, 1, 0]],
      targetCoordinatesAngstrom: [[2, 3, -1], [2, 5, -1], [1, 3, -1]],
      siteLabels: ['S1', 'S2', 'S3'],
    } },
    { id: "weighted-tetra-exact-rigid", label: "Weighted tetrahedron · exact rigid fit", input: {"name":"weighted-tetra-exact-rigid","sourceCoordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"targetCoordinatesAngstrom":[[2,-1,6],[4,-1,4],[2,-3,4],[4,-3,6]],"siteLabels":["S1","S2","S3","S4"],"relativeWeights":[1,2,3,4]} },
    { id: "weighted-axis-compromise", label: "Weighted axis compromise", input: {"name":"weighted-axis-compromise","sourceCoordinatesAngstrom":[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]],"targetCoordinatesAngstrom":[[0,1,0],[0,-1,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]],"siteLabels":["Xp","Xm","Yp","Ym","Zp","Zm"],"relativeWeights":[3,3,4,4,1,1]} },
    { id: "weighted-axis-compromise-scale2", label: "Weighted axis compromise · weights scaled", input: {"name":"weighted-axis-compromise-scale2","sourceCoordinatesAngstrom":[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]],"targetCoordinatesAngstrom":[[0,1,0],[0,-1,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]],"siteLabels":["Xp","Xm","Yp","Ym","Zp","Zm"],"relativeWeights":[6,6,8,8,2,2]} },
    { id: "weighted-axis-reflection-proper-only", label: "Weighted reflection · proper rotation only", input: {"name":"weighted-axis-reflection-proper-only","sourceCoordinatesAngstrom":[[1,0,0],[-1,0,0],[0,2,0],[0,-2,0],[0,0,3],[0,0,-3]],"targetCoordinatesAngstrom":[[-1,0,0],[1,0,0],[0,2,0],[0,-2,0],[0,0,3],[0,0,-3]],"siteLabels":["Xp","Xm","Yp","Ym","Zp","Zm"],"relativeWeights":[1,1,2,2,3,3]} },
  ],
  evidence: [
    { title: 'Horn, Closed-form solution of absolute orientation using unit quaternions (1987)', url: 'https://doi.org/10.1364/JOSAA.4.000629', checkedAt: '2026-12-06' },
  ],
  licenseNotice: 'The original first-party proper-superposition adapter, contract, worker, core, and fit helper are covered by the existing Crystal Developer repository MIT License.',
  licenseUrl: '../../LICENSE',
  limits: [
    'Input contains the original four fields name, sourceCoordinatesAngstrom, targetCoordinatesAngstrom, and siteLabels for 3–64 paired sites, with optional relativeWeights of the same length. Pairing is by caller-supplied array index; labels are not atom matching.',
    'The original four-field input uses equal weights. The optional relativeWeights field supplies one finite positive dimensionless priority in [1e-4, 1e4] per site; weights are not masses or inferred confidences. Both variants use a proper rotation and translation at fixed scale 1. Reflections are forbidden. A nonunique orientation is rejected by the frozen largest-eigenvalue gap rule.',
    'This is coordinate registration only, not molecular energy, atom identity matching, geometry optimization, or physical-accuracy validation. Residuals compare transformed source points with the same-index target points.',
    'The 3D view displays aligned source points only with no graph edges or target overlay. It does not infer chemical bonds.',
    'Four original equal-weight cases and four separate relative-weight cases are available in the chooser. The weighted extension is compared with frozen analytic references; packaged and published-origin Chrome verification is required for that extension.',
  ],
  run: runFirstPartyProperSuperposition,
}), Object.freeze({
  id: 'first-party-mass-inertia',
  name: 'First-party mass-weighted point-set descriptors',
  description: 'Calculate the center of mass, inertia tensor, sorted principal moments, and radius of gyration for caller-supplied point coordinates and masses.',
  status: 'Browser adapter',
  browserExecution: 'Original first-party JavaScript calculates descriptors in a disposable same-origin module worker; no external engine, package, service, or mass lookup is used.',
  outputEvidence: 'Reports 15 ordered scalar descriptors and the caller-labeled points centered at their supplied-mass COM, with relative supplied-mass display values and no edges or axes.',
  inputExample: {
    name: 'anisotropic-tetra-equal-mass', coordinatesAngstrom: [[1, 2, 3], [1, -2, -3], [-1, 2, -3], [-1, -2, 3]],
    massesDalton: [1, 1, 1, 1], siteLabels: ['A', 'B', 'C', 'D'],
  },
  curatedExamples: [
    { id: 'anisotropic-tetra-equal-mass', label: 'Anisotropic tetrahedron · equal masses', input: {
      name: 'anisotropic-tetra-equal-mass', coordinatesAngstrom: [[1, 2, 3], [1, -2, -3], [-1, 2, -3], [-1, -2, 3]], massesDalton: [1, 1, 1, 1], siteLabels: ['A', 'B', 'C', 'D'],
    } },
    { id: 'anisotropic-tetra-double-mass', label: 'Anisotropic tetrahedron · doubled masses', input: {
      name: 'anisotropic-tetra-double-mass', coordinatesAngstrom: [[1, 2, 3], [1, -2, -3], [-1, 2, -3], [-1, -2, 3]], massesDalton: [2, 2, 2, 2], siteLabels: ['A', 'B', 'C', 'D'],
    } },
    { id: 'unequal-diatomic-linear', label: 'Unequal-mass linear diatomic', input: {
      name: 'unequal-diatomic-linear', coordinatesAngstrom: [[-1, 0, 0], [2, 0, 0]], massesDalton: [1, 2], siteLabels: ['L', 'H'],
    } },
    { id: 'isotropic-tetra-degenerate', label: 'Isotropic tetrahedron · repeated moments', input: {
      name: 'isotropic-tetra-degenerate', coordinatesAngstrom: [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]], massesDalton: [1, 1, 1, 1], siteLabels: ['A', 'B', 'C', 'D'],
    } },
    { id: 'anisotropic-tetra-oblique-rotated', label: 'Obliquely rotated anisotropic tetrahedron', input: {
      name: 'anisotropic-tetra-oblique-rotated', coordinatesAngstrom: [[4.8, 0, 7.6], [-0.13333333333333333, -2.6666666666666665, 3.066666666666667], [1.7333333333333334, -5.333333333333333, 6.133333333333334], [5.6, 0, 3.2]], massesDalton: [1, 1, 1, 1], siteLabels: ['A', 'B', 'C', 'D'],
    } },
    { id: 'coincident-positive-mass-sites', label: 'Coincident points · valid zero inertia', input: {
      name: 'coincident-positive-mass-sites', coordinatesAngstrom: [[7, -3, 2], [7, -3, 2], [7, -3, 2]], massesDalton: [1, 2, 3], siteLabels: ['A', 'B', 'C'],
    } },
  ],
  evidence: [
    { title: 'IUPAC Gold Book · moment of inertia', url: 'https://goldbook.iupac.org/terms/view/M04006', checkedAt: '2026-12-06' },
    { title: 'IUPAC Gold Book · radius of gyration', url: 'https://goldbook.iupac.org/terms/view/R05121', checkedAt: '2026-12-06' },
    { title: 'NIST Computational Chemistry Comparison and Benchmark Database', url: 'https://cccbdb.nist.gov/thermox.asp', checkedAt: '2026-12-06' },
  ],
  licenseNotice: 'Original first-party code is covered by the existing Crystal Developer repository MIT License.',
  licenseUrl: '../../LICENSE',
  limits: [
    'Exactly four JSON fields: name, coordinatesAngstrom, massesDalton, and siteLabels; 2–64 sites, coordinates within ±200 Å, masses from 0.001 to 10,000 Da, and total mass at most 640,000 Da.',
    'All results describe supplied point masses only. No atom identity, mass lookup, chemistry, bonds, energy, motion, rotational spectrum, thermal property, or physical accuracy is inferred.',
    'Principal moments are reported as sorted scalar values only. No eigenvectors or unique axes are returned, including for distinct moments; linear, isotropic, and coincident inputs remain valid.',
    'The geometry is shifted to the supplied-mass center of mass. Node appearance uses relative mass m_i/max(m) for display only; it is not an atomic radius or physical size.',
  ],
  run: runFirstPartyMassInertia,
}), Object.freeze({
  id: 'first-party-point-charge-coulomb',
  name: 'First-party reduced point-charge Coulomb descriptors',
  description: 'Evaluate static pair energy, per-site potential, and force from caller-supplied point coordinates and signed charges in an arbitrary reduced k=1 model; optionally query uncharged points for source potential and signed field. Probe points shift by the source-only arithmetic center for display.',
  status: 'Browser adapter',
  browserExecution: 'Original first-party JavaScript runs in a disposable same-origin module worker; no external engine, package, service, or charge assignment is used.',
  outputEvidence: 'Reports 11 global descriptors plus potential and three force components per site; optional uncharged query probes add potential and three signed field components each. Displays caller-labeled centered points without graph edges.',
  inputExample: {
    name: 'repulsive-pair-3-4-5', coordinatesReduced: [[0, 0, 0], [3, 4, 0]],
    chargesReduced: [1, 1], siteLabels: ['L', 'R'],
  },
  curatedExamples: [
    { id: 'repulsive-pair-3-4-5', label: 'Repulsive pair · 3–4–5 separation', input: {
      name: 'repulsive-pair-3-4-5', coordinatesReduced: [[0, 0, 0], [3, 4, 0]], chargesReduced: [1, 1], siteLabels: ['L', 'R'],
    } },
    { id: 'attractive-pair-3-4-5', label: 'Attractive pair · 3–4–5 separation', input: {
      name: 'attractive-pair-3-4-5', coordinatesReduced: [[0, 0, 0], [3, 4, 0]], chargesReduced: [2, -3], siteLabels: ['L', 'R'],
    } },
    { id: 'mixed-charge-triangle', label: 'Mixed-charge triangle', input: {
      name: 'mixed-charge-triangle', coordinatesReduced: [[0, 0, 0], [3, 0, 0], [0, 4, 0]], chargesReduced: [1, -2, 3], siteLabels: ['A', 'B', 'C'],
    } },
    { id: 'oblique-scaled-triangle', label: 'Oblique scaled triangle · covariance check', input: {
      name: 'oblique-scaled-triangle', coordinatesReduced: [[3, -2, 5], [30, 34, -55], [-77, 58, 5]],
      chargesReduced: [2, -4, 6], siteLabels: ['A', 'B', 'C'],
    } },

    { id: 'probe-equal-pair-midpoint-and-off-axis', label: 'Equal charges · zero and nonzero query fields', input: {"name":"probe-equal-pair-midpoint-and-off-axis","coordinatesReduced":[[-3,0,0],[3,0,0]],"chargesReduced":[1,1],"siteLabels":["SrcL","SrcR"],"probeCoordinatesReduced":[[0,0,0],[0,4,0]],"probeLabels":["Qry0","QryY"]} },
    { id: 'probe-dipole-midpoint-and-equator', label: 'Opposite charges · zero potential, nonzero field', input: {"name":"probe-dipole-midpoint-and-equator","coordinatesReduced":[[-3,0,0],[3,0,0]],"chargesReduced":[1,-1],"siteLabels":["SrcPlus","SrcMinus"],"probeCoordinatesReduced":[[0,0,0],[0,4,0]],"probeLabels":["Qry0","QryY"]} },
    { id: 'probe-oblique-three-dimensional', label: 'Mixed charges · oblique three-dimensional queries', input: {"name":"probe-oblique-three-dimensional","coordinatesReduced":[[0,-26,17],[6,22,-7]],"chargesReduced":[2,-1],"siteLabels":["SrcA","SrcB"],"probeCoordinatesReduced":[[19,-18,-23],[-13,14,33]],"probeLabels":["QryPlus","QryMinus"]} },
    { id: 'probe-oblique-double-length', label: 'Mixed charges · doubled lengths and shifted origin', input: {"name":"probe-oblique-double-length","coordinatesReduced":[[5,-49,30],[17,47,-18]],"chargesReduced":[2,-1],"siteLabels":["SrcA","SrcB"],"probeCoordinatesReduced":[[43,-33,-50],[-21,31,62]],"probeLabels":["QryPlus","QryMinus"]} },
  ],
  evidence: [
    { title: 'OpenStax University Physics · Coulomb law and force superposition', url: 'https://openstax.org/books/university-physics-volume-2/pages/5-3-coulombs-law', checkedAt: '2026-12-06' },
    { title: 'OpenStax University Physics · point-charge potential energy', url: 'https://openstax.org/books/university-physics-volume-2/pages/7-1-electric-potential-energy', checkedAt: '2026-12-06' },
  ],
  licenseNotice: 'The original first-party point-charge adapter, contract, worker, and core are covered by the existing Crystal Developer repository MIT License.',
  licenseUrl: '../../LICENSE',
  limits: [
    'Exactly four JSON fields for the original calculation, or those four plus both probeCoordinatesReduced and probeLabels; 2–32 sources, 1–15 uncharged probes, finite coordinates within ±200 reduced length, charges within ±8 reduced charge, and every source-source, source-probe, and probe-probe separation at least 0.001 reduced length.',
    'All numbers use one arbitrary reduced Coulomb convention with k=1. Display uses one Angstrom per reduced length only; no physical energy, length, charge, or molecular accuracy is claimed.',
    'This is a static supplied-point-charge model with optional uncharged query points. Queries report the supplied source charges’ reduced k=1 potential and signed field; they do not enter source interactions. It does not assign atom charges or infer atom identity, bonds, dielectric, solvent, periodicity, cutoff, softening, optimization, dynamics, or quantum behavior.',
    'The scene shows caller-labeled source points shifted to their unweighted arithmetic center; query points are shifted by that same source-only center. It shows no edges or force arrows, visualizes no interactions, and infers no chemical structure.',
  ],
  run: runFirstPartyPointChargeCoulomb,
}), Object.freeze({
  id: 'first-party-debye-point-scattering',
  name: 'First-party Debye point scattering',
  description: 'Evaluate static isotropic Debye intensity and its self/pair-interference decomposition from caller-supplied reduced point weights and distances. The viewer shows caller-labeled generic points shifted to their arithmetic center.',
  status: 'Browser adapter',
  browserExecution: 'Original first-party JavaScript computes the bounded static sum in a disposable same-origin module worker; no external engine, package, service, or weight assignment is used.',
  outputEvidence: 'Reports site count, total supplied reduced weight, the original intensity at each q, one self contribution, one signed pair-interference contribution per q, and caller-labeled centered points without graph edges.',
  inputExample: {"name":"equal_pair_3_4_5","coordinatesReduced":[[0.0,0.0,0.0],[3.0,4.0,0.0]],"weightsReduced":[1.0,1.0],"qValuesReduced":[0.0,0.1953125,0.390625,0.78125,1.5625],"siteLabels":["A","B"]},
  curatedExamples: [
    { id: "equal_pair_3_4_5", label: "Equal pair · 3–4–5 separation", input: {"name":"equal_pair_3_4_5","coordinatesReduced":[[0.0,0.0,0.0],[3.0,4.0,0.0]],"weightsReduced":[1.0,1.0],"qValuesReduced":[0.0,0.1953125,0.390625,0.78125,1.5625],"siteLabels":["A","B"]} },
    { id: "signed_pair_zero_forward", label: "Signed pair · zero forward intensity", input: {"name":"signed_pair_zero_forward","coordinatesReduced":[[0.0,0.0,0.0],[3.0,4.0,0.0]],"weightsReduced":[1.0,-1.0],"qValuesReduced":[0.0,0.1953125,0.390625,0.78125,1.5625],"siteLabels":["A","B"]} },
    { id: "signed_triangle_3_4_5", label: "Signed triangle · 3–4–5 geometry", input: {"name":"signed_triangle_3_4_5","coordinatesReduced":[[0.0,0.0,0.0],[3.0,0.0,0.0],[0.0,4.0,0.0]],"weightsReduced":[1.0,-2.0,3.0],"qValuesReduced":[0.0,0.1953125,0.390625,0.78125,1.5625],"siteLabels":["A","B","C"]} },
    { id: "rotated_scaled_translated_weight_scaled_triangle", label: "Rotated, scaled, translated signed triangle", input: {"name":"rotated_scaled_translated_weight_scaled_triangle","coordinatesReduced":[[3.0,-2.0,5.0],[30.0,34.0,-55.0],[-77.0,58.0,5.0]],"weightsReduced":[2.0,-4.0,6.0],"qValuesReduced":[0.0,0.0078125,0.015625,0.03125,0.0625],"siteLabels":["A","B","C"]} },
    { id: "debye-equal-line-triplet-q-response", label: "Equal line triplet: q response", input: {"name":"equal-line-triplet-q-response","coordinatesReduced":[[0,0,0],[1,0,0],[2,0,0]],"weightsReduced":[1,1,1],"qValuesReduced":[0,1.5707963267948966,3.141592653589793,6.283185307179586],"siteLabels":["A","B","C"]} },
    { id: "debye-signed-line-triplet-q-response", label: "Signed line triplet: q response", input: {"name":"signed-line-triplet-q-response","coordinatesReduced":[[0,0,0],[1,0,0],[2,0,0]],"weightsReduced":[1,-1,1],"qValuesReduced":[0,1.5707963267948966,3.141592653589793,6.283185307179586],"siteLabels":["A","B","C"]} },
    { id: "debye-equal-tetrahedron-decomposition", label: "Equal tetrahedron: self and pair terms", input: {"name":"debye-equal-tetrahedron-decomposition","coordinatesReduced":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"weightsReduced":[1,1,1,1],"qValuesReduced":[0,1.1107207345395915,1.666081101809387],"siteLabels":["A","B","C","D"]} },
  ],
  evidence: [
    { title: 'IUCr Journal · oriented averaging and the Debye scattering equation', url: 'https://journals.iucr.org/j/issues/2025/04/00/yr5152/index.html', checkedAt: '2026-12-06' },
    { title: 'Acta Crystallographica A · Debye scattering equation', url: 'https://journals.iucr.org/a/issues/2016/06/00/me0628/index.html', checkedAt: '2026-12-06' },
  ],
  licenseNotice: 'The original first-party Debye adapter, contract, worker, and core are covered by the existing Crystal Developer repository MIT License.',
  licenseUrl: '../../LICENSE',
  limits: [
    'Exactly five JSON fields: name, coordinatesReduced, weightsReduced, qValuesReduced, and siteLabels; 2–32 generic points and 1–64 strictly increasing q values in the frozen input range.',
    'All coordinates, weights, and q values use arbitrary reduced units. Display scale is one Angstrom per reduced length only; no physical length, scattering factor, material, solvent, or molecular accuracy is claimed.',
    'This is a static isotropic constant-real-weight point model only. It does not assign atom identity, form factors, bonds, disorder, dynamics, or experimental measurements.',
    'The scene shows caller-labeled points shifted to the unweighted arithmetic coordinate center, with no edges or node values. It does not visualize interactions or infer chemical structure.',
    'The frozen four-case intensity and fixed tetrahedron componentwise gates are not a uniform accuracy guarantee over every valid input.',
    'Returns 3+2Q numeric metrics, at most 131 for Q=64, within the shared 200-metric result limit; all decomposition values use reduced amplitude-squared units.'
  ],
  run: runFirstPartyDebyePointScattering,
}), Object.freeze({

  id: 'first-party-pair-distance-histogram',
  name: 'First-party pair-distance histogram',
  description: 'Count raw unordered distances between caller-supplied 3D points in explicit Angstrom bins. The scene shows the supplied labeled points without inferred edges.',
  status: 'Browser adapter',
  browserExecution: 'Original first-party JavaScript computes bounded pair counts in a disposable same-origin module worker; no external engine, package, service, or chemistry inference is used.',
  outputEvidence: 'Reports pair totals, underflow/overflow, and one raw count for each caller-defined distance interval; display points are centered only for visualization.',
  inputExample: { name: 'Interior bins', coordinatesAngstrom: [[0,0,0],[3,0,0],[0,4,0],[0,0,4]], siteLabels: ['A','B','C','D'], binEdgesAngstrom: [0,2.5,3.5,4.5,5.5,6] },
  curatedExamples: [
    { id: 'integer-square-distance-interior-bin-fixture', label: 'Interior bins · 3–4–5 geometry', input: { name: 'Interior bins', coordinatesAngstrom: [[0,0,0],[3,0,0],[0,4,0],[0,0,4]], siteLabels: ['A','B','C','D'], binEdgesAngstrom: [0,2.5,3.5,4.5,5.5,6] } },
    { id: 'interior-edge-and-final-edge-boundary-fixture', label: 'Interior and final edge membership', input: { name: 'Edges', coordinatesAngstrom: [[0,0,0],[2,0,0],[5,0,0]], siteLabels: ['A','B','C'], binEdgesAngstrom: [0,2,3,5] } },
    { id: 'coincident-pair-underflow-and-overflow-accounting', label: 'Coincident point · underflow and overflow', input: { name: 'Out of range', coordinatesAngstrom: [[0,0,0],[0,0,0],[2,0,0],[4,0,0]], siteLabels: ['A','B','C','D'], binEdgesAngstrom: [1,2,3] } },
    { id: 'coincident-pair-included-at-first-edge', label: 'Coincident pair at the first edge', input: { name: 'Coincident included', coordinatesAngstrom: [[0,0,0],[0,0,0]], siteLabels: ['L','R'], binEdgesAngstrom: [0,0.5,1] } },
  ],
  evidence: [
    { title: 'LAMMPS compute rdf documentation · binning and separate normalization context', url: 'https://docs.lammps.org/compute_rdf.html', checkedAt: '2026-12-08' },
    { title: 'IUCr Journal · pair-distance binning in structural scattering context', url: 'https://journals.iucr.org/j/issues/2023/04/00/jl5064/', checkedAt: '2026-12-08' },
  ],
  licenseNotice: 'The original first-party pair-distance histogram contract, core, adapter, and worker are covered by the existing Crystal Developer repository MIT License.',
  licenseUrl: '../../LICENSE',
  limits: [
    'Exactly four JSON fields: name, coordinatesAngstrom, siteLabels, and binEdgesAngstrom; 2–32 points and 1–32 caller-defined bins; coordinates within ±200 Å and edges within 0–700 Å.',
    'Each unordered index pair i<j contributes once using binary64 Math.hypot on original caller coordinates. Bins are [lo,hi), except the final [lo,hi]; no epsilon is applied, so roundoff near edges can change classification.',
    'Reports raw unweighted point-pair counts only. It does not infer chemistry, elements, bonds, or pair types; use periodic boundaries, masses, weights, ensemble averaging, or normalize by density/shell volume; or claim RDF, g(r), physical PDF, energy, or experiment.',
    'The viewer arithmetic-centers supplied points for display only, preserves caller labels, and draws no edges. Histogram distances use the unmodified coordinates.',
  ],
  run: runFirstPartyPairDistanceHistogram,
}), Object.freeze({
  id: 'first-party-sphere-union-area',
  name: 'First-party sphere-union area',
  description: 'Estimate sampled exposed area for caller-defined expanded spheres. The 3D view shows each full sphere at its supplied center and radius; it does not infer atoms, chemistry, or a solvent surface.',
  status: 'Browser adapter',
  browserExecution: 'Original first-party JavaScript uses a bounded same-origin module worker; no external engine, package, service, or chemistry inference is used.',
  outputEvidence: 'Reports total and per-site sampled exposed area and sample counts, plus the exact caller centers and expanded radii used for the sphere display.',
  inputExample: { name: 'Single sphere', coordinatesAngstrom: [[0,0,0]], siteLabels: ['A'], sphereRadiiAngstrom: [1] },
  curatedExamples: [
    { id: 'disjoint-spheres', label: 'Disjoint spheres', input: { name: 'disjoint', coordinatesAngstrom: [[0,0,0],[3,0,0]], siteLabels: ['A','B'], sphereRadiiAngstrom: [1,1], probeRadiusAngstrom: 0, samplesPerSphere: 256 } },
    { id: 'equal-partial-overlap-x-axis', label: 'Overlapping spheres', input: { name: 'overlap x', coordinatesAngstrom: [[0,0,0],[1,0,0]], siteLabels: ['A','B'], sphereRadiiAngstrom: [1,1], probeRadiusAngstrom: 0, samplesPerSphere: 4096 } },
    { id: 'unequal-concentric-containment', label: 'Nested concentric spheres', input: { name: 'nested', coordinatesAngstrom: [[0,0,0],[0,0,0]], siteLabels: ['outer','inner'], sphereRadiiAngstrom: [2,1], probeRadiusAngstrom: 0, samplesPerSphere: 256 } },
  ],
  evidence: [
    { title: 'Crystal Developer · first-party sampled sphere-union method and limits', url: 'https://github.com/wowo515151/crystal-developer/blob/main/dataviewer/solvers/README.md#first-party-sphere-union-area', checkedAt: '2026-12-09' },
  ],
  licenseNotice: 'The original first-party sphere-union contract, core, adapter, and worker are covered by the existing Crystal Developer repository MIT License.',
  licenseUrl: '../../LICENSE',
  limits: [
    '1–24 generic caller sites, finite coordinates within ±1000 Å, sphere radii 0.05–50 Å, and optional synthetic probe radius 0–5 Å (default 0.25 Å); expanded display radii are at most 55 Å.',
    'Deterministic Fibonacci-midpoint samples: 256, 1024, or 4096 per sphere (default 1024). Areas are finite-sample estimates and can depend on orientation; no global error guarantee or monotone convergence is claimed.',
    'The 3D view displays full caller-defined expanded spheres and their overlaps, not an exposed union-surface mesh. A six-color palette repeats after six colors; labels identify each site. Widely separated sites can render small; use zoom to inspect them. Extreme-span per-sphere visibility is unverified. No atom typing, chemical inference, physical solvent, hydration, or physical SASA claim is made.',
  ],
  run: runFirstPartySphereUnionArea,
}), Object.freeze({
  id: 'first-party-signed-torsion-geometry',
  name: 'First-party signed torsion geometry',
  description: 'Calculate signed dihedral angles for caller-supplied ordered points using Angstrom coordinates; return radians, degrees, sine, and cosine.',
  status: 'Browser adapter',
  browserExecution: 'Original first-party JavaScript runs in a disposable same-origin module worker; no external engine, package, service, or molecular parameterization is used.',
  outputEvidence: 'Reports four scalar values per torsion and displays centered caller-supplied points with exact labels and no inferred edges.',
  inputExample: {"name":"torsion-zero","coordinatesAngstrom":[[0,1,0],[0,0,0],[1,0,0],[1,1,0]],"siteLabels":["A","B","C","D"],"torsions":[[0,1,2,3]]},
  curatedExamples: [
    { id: "torsion-zero", label: "Zero torsion", input: {"name":"torsion-zero","coordinatesAngstrom":[[0,1,0],[0,0,0],[1,0,0],[1,1,0]],"siteLabels":["A","B","C","D"],"torsions":[[0,1,2,3]]} },
    { id: "torsion-positive-quarter-turn", label: "Positive quarter-turn", input: {"name":"torsion-positive-quarter-turn","coordinatesAngstrom":[[0,1,0],[0,0,0],[1,0,0],[1,0,1]],"siteLabels":["A","B","C","D"],"torsions":[[0,1,2,3]]} },
    { id: "torsion-negative-quarter-turn", label: "Negative quarter-turn", input: {"name":"torsion-negative-quarter-turn","coordinatesAngstrom":[[0,1,0],[0,0,0],[1,0,0],[1,0,-1]],"siteLabels":["A","B","C","D"],"torsions":[[0,1,2,3]]} },
    { id: "torsion-positive-half-turn", label: "Positive half-turn", input: {"name":"torsion-positive-half-turn","coordinatesAngstrom":[[0,1,0],[0,0,0],[1,0,0],[1,-1,0]],"siteLabels":["A","B","C","D"],"torsions":[[0,1,2,3]]} },
    { id: "torsion-atan2-four-three", label: "atan2(4, 3)", input: {"name":"torsion-atan2-four-three","coordinatesAngstrom":[[0,1,0],[0,0,0],[1,0,0],[1,3,4]],"siteLabels":["A","B","C","D"],"torsions":[[0,1,2,3]]} },
    { id: "torsion-two-queries-rigid-transform", label: "Two queries · rigid transform", input: {"name":"torsion-two-queries-rigid-transform","coordinatesAngstrom":[[0,1,0],[0,0,0],[1,0,0],[1,0,1],[10,-3,6],[10,-3,5],[10,-2,5],[9,-2,5]],"siteLabels":["A","B","C","D","E","F","G","H"],"torsions":[[0,1,2,3],[4,5,6,7]]} }
  ],
  evidence: [
    { title: 'IUPAC Gold Book · torsion', url: 'https://goldbook.iupac.org/terms/view/T06406', checkedAt: '2026-12-07' },
    { title: 'KTH Euclid Guide · signed dihedral convention', url: 'https://www.mech.kth.se/~hanno/EvclidGuideNew.pdf#page=28', checkedAt: '2026-12-07' },
  ],
  licenseNotice: 'The original first-party signed-torsion adapter, contract, worker, and core are covered by the existing Crystal Developer repository MIT License.',
  licenseUrl: '../../LICENSE',
  limits: [
    'Exactly four JSON fields: name, coordinatesAngstrom, siteLabels, and torsions; 4–64 supplied points and one or two ordered four-index queries.',
    'The signed angle is geometric, around the p1-to-p2 axis, in (-180, 180] degrees. Central, adjacent, and projected terminal arms must be at least 0.001 Å.',
    'Inputs are caller-ordered generic points. No atom identity, atom matching, connectivity, energy, force, chemical stereochemistry, chirality, or biological interpretation is inferred.',
    'The viewer shows arithmetic-mean-centered supplied coordinates and caller labels only. It draws no edges and does not imply a molecule or unique conformation.',
  ],
  run: runFirstPartySignedTorsionGeometry,
}), Object.freeze({
  id: 'first-party-morse-bond-graph',
  name: 'Original Morse bond graph',
  description: 'Evaluate static anharmonic Morse bond energy and analytical forces for an explicitly caller-supplied graph and dimensional model parameters.',
  status: 'Browser adapter',
  browserExecution: 'Original first-party JavaScript runs in a disposable same-origin module worker. It uses no external engine, package, service, or inferred molecular parameterization.',
  outputEvidence: 'Reports ordered scalar energy and signed force descriptors for the listed edges, with a centered, caller-labeled graph view. Packaged and published-origin Chrome verification remains required before route acceptance.',
  inputExample: firstPartyMorseBondGraphExamples[3].input,
  curatedExamples: firstPartyMorseBondGraphExamples,
  evidence: [
    { title: 'LAMMPS bond Morse energy convention', url: 'https://docs.lammps.org/bond_morse.html', checkedAt: '2026-12-07' },
    { title: 'LAMMPS pair Morse convention and energy-zero distinction', url: 'https://docs.lammps.org/pair_morse.html', checkedAt: '2026-12-07' },
  ],
  licenseNotice: 'The proposed original first-party Morse bond graph contract, core, adapter, and worker are covered by the existing Crystal Developer repository MIT License.',
  licenseUrl: '../../LICENSE',
  limits: [
    'Exactly seven JSON fields: name, coordinatesAngstrom, siteLabels, bonds, dissociationEnergyKjMol, rangeInverseAngstrom, and equilibriumDistanceAngstrom. Accept 2–16 generic caller-labeled sites, 1–24 explicit unique edges, coordinates within ±20 Angstrom, bonded lengths of at least 0.1 Angstrom, D in [0.1,100] kJ/mol, alpha in [0.1,4] 1/Angstrom, r0 in [0.1,5] Angstrom, and every edge exponent x in [-8,40].',
    'Names are 1–48 ASCII letters/digits/spaces/periods/underscores/hyphens beginning with a letter or digit; each unique site label is 1–20 ASCII letters/digits/periods/underscores/hyphens. Sanitized copied JSON is capped at 16,384 characters.',
    'Only the listed undirected edges interact. There are no omitted-edge, nonbonded, angular, torsional, exclusion, or long-range terms; disconnected sites are allowed.',
    'The Morse energy is D(1-exp(-alpha(r-r0)))^2 with analytical signed negative-gradient forces, one global caller-supplied D/alpha/r0, and caller-supplied Angstrom geometry. No species calibration is inferred.',
    'This is one static energy/force evaluation. It does not assign atoms or chemistry, infer connectivity, optimize geometry, run dynamics, or claim physical or molecular accuracy.',
    'The scene shows centered supplied points, exact caller labels, and only explicitly supplied graph edges. It has no force arrows, scalar coloring, or inferred bonds.',
    'Four frozen exact-input analytic development references use fixed numeric/coordinate tolerances; these exposed development references are not blind validation or molecular-accuracy evidence.',
  ],
  run: runFirstPartyMorseBondGraph,
}),
Object.freeze({
  id: 'first-party-graph-automorphism',
  name: 'First-party class-preserving graph automorphisms',
  description: 'Count class-preserving automorphisms and vertex orbits of a small caller-supplied abstract graph.',
  status: 'Browser adapter',
  browserExecution: 'Original first-party JavaScript enumerates bounded graph permutations in a disposable same-origin module worker.',
  outputEvidence: 'Reports graph/class/order/orbit descriptors and an arithmetic-mean-centered caller-supplied point view; points and display labels do not constrain graph symmetry.',
  inputExample: firstPartyGraphAutomorphismExamples[2].input,
  curatedExamples: firstPartyGraphAutomorphismExamples,
  evidence: [
    { title: 'SageMath graph automorphism groups and vertex partitions', url: 'https://doc.sagemath.org/html/en/reference/graphs/sage/graphs/generic_graph.html#sage.graphs.generic_graph.GenericGraph.automorphism_group', checkedAt: '2026-12-08' },
    { title: 'Original graph automorphism model and limits at source 730b18e', url: 'https://github.com/wowo515151/crystal-developer/blob/730b18e3f31353e26d50241e7d1920260be74ecd/dataviewer/solvers/README.md#first-party-class-preserving-graph-automorphisms', checkedAt: '2026-12-08' },
  ],
  licenseNotice: 'The original first-party graph automorphism contract, core, adapter, worker, and fixture are covered by the existing Crystal Developer repository MIT License.',
  licenseUrl: '../../LICENSE',
  limits: [
    'Exactly five JSON fields: name, coordinatesAngstrom, siteLabels, vertexClasses, and edges. Accept 2–8 sites and 0–28 unique ascending undirected edges; coordinates are within ±20 Å.',
    'Names and labels use bounded ASCII forms; vertex classes are integer IDs from 0 through 7. At most 40,320 class-preserving candidate permutations are considered.',
    'Class IDs and explicit abstract edges alone define the graph automorphism action. Coordinates and unique display labels do not restrict permutations; disconnected and zero-edge graphs are valid.',
    'The operation reports a finite integer automorphism count and per-input-site class/orbit descriptors. Orbit representatives are the smallest one-based caller input indices, not canonical chemistry labels.',
    'The viewer centers all supplied points for display and draws only supplied graph edges. It does not assign atoms, infer bonds, or claim point-group symmetry, physical degeneracy, energy, forces, or molecular accuracy.',
  ],
  run: runFirstPartyGraphAutomorphism,
}),
Object.freeze({
  id: 'first-party-coulomb-matrix-spectrum',
  name: 'First-party Coulomb-matrix spectrum',
  description: 'Build a bounded Coulomb-matrix spectral descriptor from caller-supplied atomic numbers and coordinates.',
  status: 'Browser adapter',
  browserExecution: 'Original first-party JavaScript calculates a symmetric descriptor in a disposable same-origin module worker; no external engine, package, service, or atom assignment is used.',
  outputEvidence: 'Reports atom count, descriptor-matrix trace and Frobenius norm, sorted eigenvalues, and centered XYZ for the exact supplied atomic numbers and coordinates.',
  inputExample: { name: 'homonuclear-hydrogen-pair', atomicNumbers: [1, 1], coordinatesBohr: [[-1, 0, 0], [1, 0, 0]], siteLabels: ['H1', 'H2'] },
  curatedExamples: [
    { id: 'homonuclear-hydrogen-pair', label: 'Hydrogen pair · two eigenvalues', input: {
      name: 'homonuclear-hydrogen-pair', atomicNumbers: [1, 1], coordinatesBohr: [[-1, 0, 0], [1, 0, 0]], siteLabels: ['H1', 'H2'],
    } },
    { id: 'equilateral-hydrogen-trimer-degenerate-spectrum', label: 'Equilateral hydrogen trimer · repeated eigenvalue', input: {
      name: 'equilateral-hydrogen-trimer-degenerate-spectrum', atomicNumbers: [1, 1, 1],
      coordinatesBohr: [[0, 0, 0], [2, 0, 0], [1, 1.7320508075688772, 0]], siteLabels: ['H1', 'H2', 'H3'],
    } },
  ],
  evidence: [{ title: 'Crystal Developer · first-party Coulomb-spectrum method and limits',
    url: 'https://github.com/wowo515151/crystal-developer/blob/main/dataviewer/solvers/README.md#first-party-coulomb-matrix-spectrum',
    checkedAt: '2026-12-09' }],
  licenseNotice: 'The original first-party Coulomb-spectrum contract, core, adapter, and worker are covered by the existing repository MIT License.',
  licenseUrl: '../../LICENSE',
  limits: [
    'Exactly four input fields: name, atomicNumbers, coordinatesBohr, and siteLabels; 2–24 sites, atomic numbers 1–18, coordinates within ±100 bohr, and pair separation at least 0.25 bohr.',
    'The sanitized canonical JSON payload is capped at 32,000 characters. The shared human-input parser separately caps raw JSON text at 64,000 characters before parsing; object-based script calls have no raw-text size, but retain the canonical payload and numerical bounds.',
    'Diagonal C_ii = 0.5*Z_i^2.4 is an empirical descriptor term; off-diagonal C_ij = Z_i*Z_j/r_ij uses caller coordinates in bohr. Sorted eigenvalues have descriptor units, not energy units.',
    'The descriptor does not infer charge, spin, isotopes, atom identity beyond explicit atomic numbers, bonds, chirality, unique identity, energy, forces, optimized geometry, or prediction accuracy. Distinct structures may share a spectrum; repeated eigenvalues are valid.',
    'The viewer shows the exact caller atomic numbers and coordinates converted to Å and centered for display only, bounded to ±106 Å. Widely separated atoms can render small; use zoom to inspect them. Full-range visibility is unverified. No bonds are encoded or asserted by the adapter.',
  ],
  run: runFirstPartyCoulombMatrixSpectrum,
}), Object.freeze({
  id: 'molstar-tmalign',
  name: 'Molstar TM-align · C-alpha traces',
  description: 'Align two caller-supplied ordered C-alpha coordinate traces with the pinned Molstar TM-align engine and display a colored CA-only overlay.',
  status: 'Browser adapter',
  browserExecution: 'Pinned Molstar 5.13.0 ES modules are staged as same-origin static assets and run in a disposable module Worker; the adapter does not fetch external services or install Molstar in the application lock.',
  outputEvidence: 'Reports the low-level engine fields TM-score A, TM-score B, aligned RMSD and aligned length. The PDB viewer shows the reference trace and upstream-transformed moving trace as two colored C-alpha-only chains.',
  inputExample: molstarTMAlignExample.input,
  curatedExamples: [molstarTMAlignExample],
  evidence: [
    { title: 'Molstar v5 superposition API', url: 'https://molstar.org/docs/v5/plugin/superposition/', checkedAt: '2026-12-12' },
    { title: 'Molstar 5.13.0 package metadata', url: 'https://registry.npmjs.org/molstar/5.13.0', checkedAt: '2026-12-12' },
  ],
  licenseNotice: 'Molstar 5.13.0 declares MIT. The exact original upstream LICENSE is staged with the selected modules and linked below; attribution is retained in the public runtime manifest.',
  licenseUrl: '../../assets/solvers/molstar-5.13.0/LICENSE',
  limits: [
    'Exactly two JSON fields: referenceCoordinatesAngstrom and movingCoordinatesAngstrom. Each is an ordered array of 3–64 finite C-alpha coordinate triples, within ±200 Å.',
    'No coordinate fetching, PDB parsing, sequence input, residue matching, atom assignment or chemistry reconstruction is performed. sequenceIdentity is omitted because no sequences are submitted.',
    'TM-score A/B and aligned length are the observed low-level Molstar TMAlign.compute fields. Low-level units are not separately documented; coordinates use the PDB Å convention and RMSD is labeled in those input units.',
    'The upstream bTransform is applied to every submitted moving point with upstream Vec3.transformMat4 in the observed moving-to-reference direction. No custom fit or fallback is used.',
    'The PDB view contains only generic CA trace points, chain A reference and chain B transformed moving. It does not contain full atoms, sequence identities, inferred bonds or experimental accuracy evidence.',
    'Two 46-point analytical controls passed the hosted runtime probe. This is not broad scientific validation. Packaged and published DataViewer Chrome qualification remains required before release.',
  ],
  run: runMolstarTMAlign,
})]);

// An explicitly provisioned host may opt in. The default registry stays unchanged.
const optionalWebgpuMdLJ=Object.freeze({
  id:webgpuMdLJAdapter.id,name:'WebGPU-MD · shifted Lennard-Jones',
  description:'Evaluate bounded supplied periodic coordinates using the fixed WebGPU-MD pair kernel.',
  status:'Opt-in provisioned WebGPU adapter',
  browserExecution:'Requires the fixed same-origin runtime and a compatible WebGPU adapter. No CPU fallback.',
  outputEvidence:'Reports shifted pair energy, per-particle forces, input identity, Float32 evaluated coordinates and runtime identity.',
  inputExample:{schema:1,sourceId:'authored-pair-1',units:'reduced-lj',model:'lj-cut-shifted',box:[12,12,12],
    particles:[{id:'left',type:0,position:[4,5,5]},{id:'right',type:0,position:[5.5,5,5]}],epsilon:1,sigma:1,cutoff:3},
  evidence:[{title:'Pinned WebGPU-MD source',url:'https://github.com/andeplane/webgpu-md/tree/f18e180488b6b8512ae8f858100e9d57248fe944',checkedAt:'2026-12-21'}],
  licenseNotice:'WebGPU-MD Apache-2.0 and Three MIT; original licenses accompany the provisioned runtime.',
  licenseUrl:'../../assets/solvers/webgpu-md-f18e180488b6/WEBGPU-MD-LICENSE.txt',
  limits:['One species, 2–32 particles, orthorhombic periodic reduced LJ units, shifted potential at cutoff.',
    'The runtime is optional and must be provisioned separately. No trajectory or physical calibration is implied.'],
  availability:checkWebgpuMdLJAvailability,run:webgpuMdLJAdapter.run,
});

const optionalGpuJsMatmul = Object.freeze({
  id: 'gpujs-webgpu-matmul', name: 'GPU.js · WebGPU matrix product',
  description: 'Multiply two bounded square matrices using a fixed WebGPU compute kernel.',
  status: 'Opt-in provisioned browser adapter',
  browserExecution: 'The hosted DataViewer build stages the pinned same-origin GPU.js bundle and emits the shared scheduler. WebGPU availability is required; no CPU or WebGL fallback.',
  outputEvidence: 'Returns row-major dimensionless matrix entries and observed dispatch, submission and readback counts.',
  inputExample: { a: [[1, 2], [3, 4]], b: [[5, 6], [7, 8]] },
  evidence: [{ title: 'GPU.js 2.24.1 WebGPU source', url: 'https://github.com/gpujs/gpu.js/tree/95c1d6922e8f14f1a9693193c9efe69cfd58dd48', checkedAt: '2026-12-22' }],
  licenseNotice: 'GPU.js is MIT. Provisioning must retain applicable component notices.',
  licenseUrl: 'https://github.com/gpujs/gpu.js/blob/95c1d6922e8f14f1a9693193c9efe69cfd58dd48/LICENSE',
  limits: ['Square matrices of size 2–8, finite entries within ±16; f32 compute.',
    'Explicit WebGPU only. No hardware or performance qualification is implied.'],
  run: async (...args) => (await import('./adapters/gpujs-matmul-host.mjs')).runGpuJsMatmul(...args),
});
const optionalCafesQh9GpuJsOrbital = Object.freeze({
  id:'cafes-qh9-rhf-mo-gpujs', name:'CAFES-QM9 · retained RHF molecular-orbital WebGPU projection',
  description:'Explicitly compare bounded full-grid CPU and GPU.js WebGPU projection for one or two retained CAFES-QM9 RHF spatial MOs.',
  status:'Explicit opt-in paired field measurement; CPU fallback is reported',
  browserExecution:'A user-started same-origin comparison measures the retained CPU evaluator and GPU.js route sequentially for one or two selected samples. It verifies deployment inventory, sample/grid identity, per-voxel numerical agreement and cleanup; CPU remains the ordinary default.',
  outputEvidence:'Returns exact sample/frame/shard/MO and phase-grid binding, source and deployed artifact hashes, both timings, full-grid numerical comparison, GPU device/submission/readback receipt and cleanup state.',
  inputExample:{sampleId:'qm9_000001:frame-000217',sourceIndex:1,indices:[0,1]},
  evidence:[{title:'CAFES-QM9 source dataset, version 1.0.0',url:'https://doi.org/10.5281/zenodo.23068308',checkedAt:'2026-12-23'},
    {title:'GPU.js 2.24.1 WebGPU source',url:'https://github.com/gpujs/gpu.js/tree/95c1d6922e8f14f1a9693193c9efe69cfd58dd48',checkedAt:'2026-12-22'}],
  licenseNotice:'CAFES-QM9 is CC BY 4.0; preserve its authors, DOI, license and local NOTICE. GPU.js is MIT with pinned bundle notices. No scientific accuracy or hardware speed qualification is implied.',
  licenseUrl:'../orbitals/CAFES-QM9-NOTICE.txt',
  limits:['At most two retained samples per explicit run; each full field grid is capped at 35,000 voxels and 256 basis functions.','CPU and GPU full-grid outputs are compared with a declared numerical screen; the screen is implementation evidence only, not scientific accuracy.','Timings include source-payload read and decode; browser HTTP cache state is uncontrolled, so timings are descriptive and not a controlled performance comparison.','SwiftShader and known software devices are labeled software; ambiguous adapters are unclassified. Neither can count as hardware gain.','CPU fallback is explicit and does not qualify a GPU measurement. CPU remains the ordinary default path.'],
  availability:async (...args)=>(await import('./adapters/cafes-qh9-orbital-gpujs-adapter.mjs')).cafesQh9OrbitalGpuJsAvailability(...args),
  run:async (...args)=>(await import('./adapters/cafes-qh9-orbital-gpujs-adapter.mjs')).runCafesQh9OrbitalGpuJs(...args)
});
const optionalGansuRHF = Object.freeze({
  id: 'gansu-lite-h2-rhf', name: 'GANSU Lite · H2 RHF/STO-3G',
  description: 'Run a bounded neutral singlet H2 restricted Hartree–Fock calculation with a fixed STO-3G basis.',
  status: 'Hosted qualification only; opt-in',
  browserExecution: 'The qualification host supplies the pinned worker, WASM and scheduler. The normal DataViewer build does not provision this runtime. JS fallback is rejected.',
  outputEvidence: 'Returns total energy in hartree for the supplied bond length. The worker reports the active WASM backend.',
  inputExample: { bondBohr: 1.4 },
  evidence: [{ title: 'GANSU Lite pinned browser build', url: 'https://github.com/Yasuaki-Ito/GANSU-Lite/tree/58237bc616e9795f393b3d5272805ecef6d377ad', checkedAt: '2026-12-22' }],
  licenseNotice: 'GANSU Lite is BSD-3-Clause. Provisioning must retain upstream license and applicable component notices.',
  licenseUrl: 'https://github.com/Yasuaki-Ito/GANSU-Lite/blob/58237bc616e9795f393b3d5272805ecef6d377ad/LICENSE',
  limits: ['Neutral singlet H2 only, 1–3 bohr, fixed STO-3G and RHF.',
    'Independent workers do not establish kernel threading, GPU compute, or speedup.',
    'No broader physical or method validation is implied.'],
  run: async (...args) => (await import('./adapters/gansu-rhf-host.mjs')).runGansuRHF(...args),
});

const optionalHighsLP = Object.freeze({
  id: 'highs-js-bounded-lp', name: 'HiGHS-JS · bounded continuous LP',
  description: 'Maximize a two-variable continuous linear model with bounded integer coefficients and upper-bound rows.',
  status: 'Opt-in provisioned browser adapter',
  browserExecution: 'Requires the pinned same-origin HiGHS-JS 1.16.1 loader and WASM. Two independent workers share a bounded scheduler.',
  outputEvidence: 'Reports the objective, two variable values and the bound model hash.',
  inputExample: { objective: [3, 2], rows: [{ coefficients: [1, 1], upper: 4 },
    { coefficients: [1, 0], upper: 2 }, { coefficients: [0, 1], upper: 3 }] },
  evidence: [{ title: 'HiGHS-JS 1.16.1 release',
    url: 'https://github.com/ERGO-Code/highs-js/releases/tag/v1.16.1', checkedAt: '2026-12-21' }],
  licenseNotice: 'HiGHS-JS 1.16.1 is MIT. Provision the reviewed release and retain its license.',
  licenseUrl: 'https://github.com/ERGO-Code/highs-js/blob/faf4c1d4d19187d4ea11c88d61d10c34720333a2/LICENSE',
  limits: ['Two nonnegative continuous variables, one to four upper-bound rows, integer coefficients within ±1000.',
    'Single-threaded WASM per worker. No MILP, general physical or economic qualification is implied.'],
  run: async (...args) => (await import('./adapters/highs-lp-host.mjs')).runHighsLP(...args),
});

const optionalHighsWasmMT = Object.freeze({
  id: 'highs-wasm-mt-lp', name: 'HiGHS WASM · bounded MT LP',
  description: 'Maximize a two-variable continuous linear model with bounded integer coefficients and upper-bound rows.',
  status: 'Opt-in hosted-only adapter',
  browserExecution: 'Requires the pinned self-hosted MT assets and cross-origin isolation. Requests two HiGHS threads.',
  outputEvidence: 'Reports the bounded optimum, model hash, observed shared memory and nested worker messages.',
  inputExample: { objective: [3, 2], rows: [{ coefficients: [1, 1], upper: 4 },
    { coefficients: [1, 0], upper: 2 }, { coefficients: [0, 1], upper: 3 }] },
  evidence: [{ title: 'highs-wasm 2.0.0 source',
    url: 'https://github.com/the-aiway/highs-wasm/tree/b76a69ac4e582d4ddff7e1be30548b34f62f905c', checkedAt: '2026-12-22' }],
  licenseNotice: 'Repository README states MIT. Package license field and root license/notice files are absent. Public provisioning remains unqualified.',
  limits: ['Two continuous nonnegative variables; one to four upper-bound rows.',
    'Explicit MT build and two requested threads. Worker activity does not establish parallel numerical overlap or speedup.'],
  run: async (...args) => (await import('./adapters/highs-wasm-mt-host.mjs')).runHighsWasmMT(...args),
});

const optionalOrtMatrix = Object.freeze({
  id: 'onnx-runtime-web-matrix', name: 'ONNX Runtime Web · bounded WASM MatMul',
  description: 'Evaluate an authored 2×2 identity MatMul on the browser WASM provider.',
  status: 'Opt-in provisioned browser adapter',
  browserExecution: 'Requires pinned same-origin ORT Web assets, cross-origin isolation and a dedicated worker.',
  outputEvidence: 'Reports exact matrix readback and observed nested-worker messages.',
  inputExample: { provider: 'wasm', matrix: [1, 2, 3, 4] },
  evidence: [{ title: 'ORT Web 1.31.1', url: 'https://github.com/microsoft/onnxruntime/tree/v1.31.1/js/web', checkedAt: '2026-12-21' }],
  licenseNotice: 'ONNX Runtime Web declares MIT. Review and retain applicable upstream third-party notices on distribution.',
  licenseUrl: 'https://github.com/microsoft/onnxruntime/blob/v1.31.1/LICENSE',
  limits: ['Fixed float32 2×2 MatMul with identity; integer inputs within ±16.',
    'WASM requests two threads; worker allocation does not prove kernel overlap or speed. WebGPU remains unqualified.'],
  run: async (...args) => (await import('./adapters/ort-matrix-host.mjs')).runOrtMatrix(...args),
});

export function getSolver(id, {enableWebgpuMdLJ=false, enableHighsLP=false, enableOrtMatrix=false, enableGansuRHF=false, enableGpuJsMatmul=false, enableHighsWasmMT=false, enableCafesGpuOrbital=false}={}) {
  if (WITHHELD_PUBLIC_SOLVERS.includes(id)) return null;
  return solverRegistry.find(entry => entry.id === id) ??
    [...(enableWebgpuMdLJ === true ? [optionalWebgpuMdLJ] : []), ...(enableHighsLP === true ? [optionalHighsLP] : []),
      ...(enableOrtMatrix === true ? [optionalOrtMatrix] : []), ...(enableHighsWasmMT === true ? [optionalHighsWasmMT] : []),
      ...(enableGansuRHF === true ? [optionalGansuRHF] : []),
      ...(enableGpuJsMatmul === true ? [optionalGpuJsMatmul] : []),
      ...(enableCafesGpuOrbital === true ? [optionalCafesQh9GpuJsOrbital] : [])].find(entry => entry.id === id) ?? null;
}

export function publicSolverList({enableWebgpuMdLJ=false, enableHighsLP=false, enableOrtMatrix=false, enableGansuRHF=false, enableGpuJsMatmul=false, enableHighsWasmMT=false, enableCafesGpuOrbital=false}={}) {
  const entries = [...solverRegistry, ...(enableWebgpuMdLJ === true ? [optionalWebgpuMdLJ] : []),
    ...(enableHighsLP === true ? [optionalHighsLP] : []), ...(enableOrtMatrix === true ? [optionalOrtMatrix] : []),
    ...(enableHighsWasmMT === true ? [optionalHighsWasmMT] : []),
    ...(enableGansuRHF === true ? [optionalGansuRHF] : []),
    ...(enableGpuJsMatmul === true ? [optionalGpuJsMatmul] : []),
    ...(enableCafesGpuOrbital === true ? [optionalCafesQh9GpuJsOrbital] : [])];
  return entries.filter(entry => !WITHHELD_PUBLIC_SOLVERS.includes(entry.id)).map(({ id, name, description, status, browserExecution, outputEvidence, evidence, limits, licenseNotice, licenseUrl, inputExample, curatedExamples }) => ({
    id, name, description, status, browserExecution, outputEvidence, limits, licenseNotice, licenseUrl,
    evidence: evidence.map(({ title, url, checkedAt }) => ({ title, url, checkedAt })),
    inputExample: structuredClone(inputExample),
    examples: (curatedExamples ?? []).map(({ id: exampleId, label, input }) => ({ id: exampleId, label, input: structuredClone(input) })),
  }));
}

export function getCuratedExample(solverId, exampleId) {
  const entry = getSolver(solverId);
  const example = entry?.curatedExamples?.find(item => item.id === exampleId);
  return example ? { id: example.id, label: example.label, input: structuredClone(example.input) } : null;
}
