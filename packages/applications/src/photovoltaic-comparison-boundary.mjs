/** Shared interpretation of the PV comparison and source-only views. */
export const photovoltaicComparisonBoundary = Object.freeze({
  measuredModule: Object.freeze({ status: 'not-comparable', basis: 'Intrinsic modeled SLME and measured module efficiency have different boundaries. No module-efficiency gain is derived.' }),
  areaCost: Object.freeze({ status: 'conditional-active-layer-only', basis: 'An accepted-film cost evaluation and supported density and thickness are required. This excludes complete cell and module cost.' }),
  modeledWatt: Object.freeze({ status: 'unavailable', reason: 'EXACT_SLME_POWER_DENOMINATOR_NOT_BOUND', basis: 'The comparison adapter does not bind the exact power denominator from the same SLME integration and spectrum.' }),
});
