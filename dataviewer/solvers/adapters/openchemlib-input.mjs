import { validateEnsembleCount } from './openchemlib-ensemble-core.mjs';

/** Shared validation for the maintained SMILES adapter and its native host. */
export function validateOpenChemLibRequest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Input must be a JSON object.');
  const smiles = typeof input.smiles === 'string' ? input.smiles.trim() : '';
  if (!smiles || smiles.length > 4000 || /[\r\n\0]/u.test(smiles)) throw new TypeError('Enter one SMILES string (maximum 4000 characters).');
  const maxIterations = input.maxIterations ?? 1000;
  if (!Number.isInteger(maxIterations) || maxIterations < 50 || maxIterations > 4000)
    throw new RangeError('maxIterations must be an integer from 50 to 4000.');
  const conformerCount = validateEnsembleCount(input.conformerCount);
  if (conformerCount > 1 && maxIterations > 1000)
    throw new RangeError('For conformer ensembles, maxIterations must be at most 1000 per candidate.');
  const forceFieldTable = input.forceFieldTable === undefined ? 'MMFF94' : input.forceFieldTable;
  if (!['MMFF94', 'MMFF94s', 'MMFF94s+'].includes(forceFieldTable))
    throw new TypeError('forceFieldTable must be "MMFF94", "MMFF94s", or "MMFF94s+"; omit it to use MMFF94.');
  return { smiles, maxIterations, conformerCount, forceFieldTable };
}
