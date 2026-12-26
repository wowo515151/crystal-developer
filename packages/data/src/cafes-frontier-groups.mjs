const TOLERANCE_HARTREE = 1e-8;
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};

/** Classify only complete closed-shell source-RHF occupations; retain every tied source index. */
export function classifyCafesFrontierGroups(rows) {
  const reasons = [];
  if (!Array.isArray(rows) || !rows.length) reasons.push('LEVELS_UNAVAILABLE');
  else if (rows.length > 256) reasons.push('LEVEL_COUNT_OUT_OF_BOUNDS');
  else {
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      if (!row || row.index !== index + 1 || !Number.isFinite(row.energyHartree) || !Number.isFinite(row.occupation)) {
        reasons.push('INVALID_OR_MISSING_SOURCE_LEVEL'); break;
      }
    }
    if (!reasons.length && rows.some(row => row.occupation === 1)) reasons.push('OPEN_SHELL_UNSUPPORTED');
    else if (!reasons.length && rows.some(row => row.occupation !== 0 && row.occupation !== 2))
      reasons.push('FRACTIONAL_OR_UNSUPPORTED_OCCUPATION');
  }
  const safeRows = reasons.length ? [] : rows;
  const occupied = safeRows.filter(row => row.occupation === 2);
  const empty = safeRows.filter(row => row.occupation === 0);
  if (!reasons.length && (!occupied.length || !empty.length)) reasons.push('OCCUPIED_OR_EMPTY_GROUP_UNAVAILABLE');
  if (!reasons.length) {
    const occupiedEnergy = occupied.reduce((value, row) => Math.max(value, row.energyHartree), -Infinity);
    const emptyEnergy = empty.reduce((value, row) => Math.min(value, row.energyHartree), Infinity);
    if (occupiedEnergy > emptyEnergy + TOLERANCE_HARTREE) reasons.push('OCCUPATION_ENERGY_ORDER_UNSUPPORTED');
    else if (Math.abs(emptyEnergy - occupiedEnergy) <= TOLERANCE_HARTREE) reasons.push('FRONTIER_GROUPS_OVERLAP');
    else return freeze({ status: 'available', energyUnits: 'Hartree', energyReference: null,
      tolerance: TOLERANCE_HARTREE, toleranceUnits: 'Hartree', spin: null,
      occupied: { energyHartree: occupiedEnergy, indices: occupied.filter(row => Math.abs(row.energyHartree - occupiedEnergy) <= TOLERANCE_HARTREE).map(row => row.index) },
      empty: { energyHartree: emptyEnergy, indices: empty.filter(row => Math.abs(row.energyHartree - emptyEnergy) <= TOLERANCE_HARTREE).map(row => row.index) },
      reasons: [] });
  }
  return freeze({ status: 'withheld', energyUnits: 'Hartree', energyReference: null,
    tolerance: TOLERANCE_HARTREE, toleranceUnits: 'Hartree', spin: null,
    occupied: null, empty: null, reasons });
}
