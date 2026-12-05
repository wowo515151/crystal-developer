// A solver appears here only after its browser execution and output claims have
// been reviewed against public source evidence. Survey candidates are not yet
// runnable adapters and must not be represented as such.
import { runOpenChemLibMMFF94 } from './adapters/openchemlib-adapter.mjs';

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
