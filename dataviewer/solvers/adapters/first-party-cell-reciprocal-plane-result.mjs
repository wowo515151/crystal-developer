export function buildFirstPartyCellReciprocalPlaneResult(input, geometryResult) {
  const sites = geometryResult.geometry.fractionalSites;
  const corners = geometryResult.geometry.cellCornersAngstrom;
  const endpoints = geometryResult.geometry.normalIndicator.endpointsAngstrom;
  const nodeLabels = [
    ...corners.map((_, index) => `C${index}`),
    ...sites.map((_, index) => `P${index}`),
    'Nminus', 'Nplus',
  ];
  const normalStart = corners.length + sites.length;
  const edges = [
    ...geometryResult.geometry.cellEdges.map(edge => [...edge]),
    [normalStart, normalStart + 1],
  ];
  const provenance = {
    basisConvention: 'Column basis A=[a b c] in Angstrom.',
    reciprocalConvention: 'g=A^-T h; no 2pi factor.',
    millerH: input.millerIndices[0],
    millerK: input.millerIndices[1],
    millerL: input.millerIndices[2],
    planeFamilyEquationFractional: geometryResult.planeFamilyEquationFractional,
    fractionalSiteCount: sites.length,
    normalIndicatorMeaning: 'Direction-only; displayed length is visual scaling, not a measured distance or plane surface.',
  };
  sites.forEach((site, index) => { provenance[`fractionalSiteLabel${index}`] = site.label; });
  return {
    summary: `Primitive Miller indices (${input.millerIndices.join(', ')}); ${geometryResult.planeFamilyEquationFractional}; reciprocal convention A^-T with no 2pi factor.`,
    metrics: [
      { label: 'Cell volume', value: geometryResult.cellVolumeAngstrom3, units: 'Å³' },
      { label: 'Reciprocal-vector magnitude |g|', value: geometryResult.reciprocalMagnitudeAngstromInv, units: 'Å⁻¹' },
      { label: 'Plane spacing d(hkl)', value: geometryResult.dSpacingAngstrom, units: 'Å' },
      { label: 'Cell condition estimate', value: geometryResult.cellConditionInfinity, units: 'dimensionless' },
    ],
    network: {
      label: 'Mathematical cell geometry and generic points',
      nodeCoordinatesAngstrom: [...corners, ...sites.map(site => site.cartesianCoordinatesAngstrom), ...endpoints],
      nodeLabels,
      edges,
      nodeValues: null,
      nodeValueMeaning: '',
      edgeMeaning: 'Unit-cell boundaries and one direction-only reciprocal-normal indicator; none are chemical bonds.',
      coordinatesMeaning: 'Cell corners and caller-defined generic fractional points are shown in Angstroms. The normal segment is centered direction-only display geometry, not a measured distance.',
    },
    provenance,
  };
}
