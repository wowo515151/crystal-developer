export const photovoltaicComparisonBoundary: Readonly<{
  measuredModule: Readonly<{ status: 'not-comparable'; basis: string }>;
  areaCost: Readonly<{ status: 'conditional-active-layer-only'; basis: string }>;
  modeledWatt: Readonly<{ status: 'unavailable'; reason: 'EXACT_SLME_POWER_DENOMINATOR_NOT_BOUND'; basis: string }>;
}>;
