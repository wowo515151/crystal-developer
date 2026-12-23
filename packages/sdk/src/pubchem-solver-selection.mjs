import { getSolver } from '../../../dataviewer/solvers/registry.mjs';
import { preparePubChemMMFF94Input } from '../../chains/src/pubchem-mmff94-selection.ts';

/** Prepare an explicit MMFF94 request from retained provider evidence. Never runs a solver. */
export function preparePubChemMMFF94Selection(raw, cid) {
  return preparePubChemMMFF94Input(raw, cid, !!getSolver('openchemlib-mmff94'));
}
