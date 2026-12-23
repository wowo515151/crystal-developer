import { pubchemMmff94Profile } from '../../../dataviewer/solvers/pubchem-profiles.mjs';
import { WITHHELD_PUBLIC_SOLVERS } from '../../../dataviewer/solvers/public-runtime-availability.mjs';
import { preparePubChemMMFF94Input } from '../../chains/src/pubchem-mmff94-selection.ts';

/** Prepare an explicit MMFF94 request from retained provider evidence. Never runs a solver. */
export function preparePubChemMMFF94Selection(raw, cid) {
  // Match the registry's withholding decision without loading unrelated adapters.
  // This is profile eligibility only. The explicit worker verifies installed assets.
  const eligible = pubchemMmff94Profile.id === 'openchemlib-mmff94' &&
    !WITHHELD_PUBLIC_SOLVERS.includes(pubchemMmff94Profile.id);
  return preparePubChemMMFF94Input(raw, cid, eligible);
}
