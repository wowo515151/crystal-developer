// A solver appears here only after its browser execution and output claims have
// been reviewed against public source evidence. Survey candidates are not yet
// runnable adapters and must not be represented as such.
import { runOpenChemLibMMFF94 } from './adapters/openchemlib-adapter.mjs';
import { runQftRHFSTO3G } from './adapters/qft-rhf-sto3g-adapter.mjs';

export const solverRegistry = Object.freeze([Object.freeze({
  id: 'openchemlib-mmff94',
  name: 'OpenChemLib MMFF94 minimizer',
  description: 'Parse one SMILES string, add explicit hydrogens, generate a starting geometry, and minimize it with the molecular mechanics MMFF94 force field in a dedicated browser worker.',
  status: 'Browser adapter',
  browserExecution: 'The OpenChemLib JavaScript package is loaded as a pinned same-origin module and runs in a disposable browser worker.',
  outputEvidence: 'Reports initial and minimized MMFF94 total energy, minimizer return code, atom count, and the minimized coordinates as XYZ.',
  inputExample: { smiles: 'CCO', maxIterations: 1000 },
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
    'One starting conformer is minimized; no ensemble ranking or global-minimum search is performed.',
    'Only SMILES input is accepted by this first adapter. Unparameterized chemistry is reported as an error without substituting another method.',
    'The energy zero is force-field dependent; use it for comparisons only under matching modeling conditions.',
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
})]);

export function getSolver(id) {
  return solverRegistry.find(entry => entry.id === id) ?? null;
}

export function publicSolverList() {
  return solverRegistry.map(({ id, name, description, status, browserExecution, outputEvidence, evidence, limits, licenseNotice, licenseUrl, inputExample }) => ({
    id, name, description, status, browserExecution, outputEvidence, limits, licenseNotice, licenseUrl,
    evidence: evidence.map(({ title, url, checkedAt }) => ({ title, url, checkedAt })),
    inputExample,
  }));
}
