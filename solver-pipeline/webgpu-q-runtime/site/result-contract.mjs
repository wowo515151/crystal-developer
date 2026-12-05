export const INVERSE_BOHR_ANGSTROM = 0.529177210903;
export const ANGSTROM_TO_BOHR = 1 / INVERSE_BOHR_ANGSTROM;
export const ELECTRONIC_ENERGY_PROVENANCE = 'upstream-derived-as-total-minus-Vnn';

function finite(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${label} must be finite`);
  return value;
}

export function expectedNuclearRepulsionEh(distanceAngstrom) {
  const distance = finite(distanceAngstrom, 'distanceAngstrom');
  if (distance <= 0) throw new RangeError('distanceAngstrom must be positive');
  return 1 / (distance * ANGSTROM_TO_BOHR);
}

export function normalizeHFResult(result, nuclearRepulsionEh) {
  if (!result || typeof result !== 'object') throw new TypeError('HFResult must be an object');
  if (typeof result.converged !== 'boolean') throw new TypeError('HFResult.converged must be boolean');
  if (!Number.isInteger(result.iter) || result.iter < 1) throw new TypeError('HFResult.iter must be a positive integer');
  return {
    energyEhTotal: finite(result.energy, 'HFResult.energy'),
    electronicEnergyEh: finite(result.electronicEnergy, 'HFResult.electronicEnergy'),
    electronicEnergyProvenance: ELECTRONIC_ENERGY_PROVENANCE,
    nuclearRepulsionEh: finite(nuclearRepulsionEh, 'nuclearRepulsionEh'),
    converged: result.converged,
    iterations: result.iter
  };
}
