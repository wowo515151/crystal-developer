import { moleculeToShellsNuclei } from '@webgpuq/chemistry/atoms.ts';
import { computeMolecularIntegrals } from '@webgpuq/chemistry/cg-molecular.ts';
import { runRHFSCF } from '@webgpuq/chemistry/hf-scf.ts';
import { parseRequest } from './input.mjs';
import { normalizeHFResult } from './result-contract.mjs';

export function runCpuH2(request) {
  const input = parseRequest(request);
  const { shells, nuclei, nElectrons } = moleculeToShellsNuclei(input.atoms, 'sto-3g');
  if (nElectrons !== 2 || shells.length !== 2 || nuclei.length !== 2) throw new Error('internal H2 atom/basis count mismatch');
  const integrals = computeMolecularIntegrals(shells, nuclei, { skipOAO: true });
  const result = runRHFSCF(integrals, nElectrons, {
    maxIter: 200,
    energyTol: 1e-10,
    densityTol: 1e-8,
    useDF: false
  });
  const normalized = normalizeHFResult(result, integrals.Vnn);
  return {
    status: normalized.converged ? 'ok' : 'not_converged',
    method: 'RHF',
    basis: 'STO-3G',
    charge: 0,
    multiplicity: 1,
    distanceAngstrom: input.distanceAngstrom,
    ...normalized,
    coordinatesAngstrom: input.atoms.map(atom => ({ symbol: atom.symbol, pos: atom.pos }))
  };
}
