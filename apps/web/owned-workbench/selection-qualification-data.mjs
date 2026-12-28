export const fixtureSelection = Object.freeze({
  spin: 'down', bandIndex: 1, kIndex: 2, siteId: 'second', orbital: 'px'
});

export function createSelectionFixtureSlice() {
  const slice = {
    schema: 'mp-projected-band-slice@1', materialId: 'mp-fixture', taskId: 'demo',
    structureSHA256: '6'.repeat(64), methodSHA256: '7'.repeat(64), sourceSHA256: '8'.repeat(64),
    rightsSHA256: '9'.repeat(64), sampling: 'line', spin: 'collinear', energyUnit: 'eV', energyZero: 'fixture-zero',
    coordinateConvention: 'fractional-reciprocal-includes-2pi', siteIds: ['first', 'second'], orbitals: ['s', 'px'],
    kpoints: [[0, 0, 0], [0.5, 0, 0], [0, 0, 0]],
    bands: { '1': [[1, 2, 1], [4, 5, 4]], '-1': [[6, 7, 6], [9, 10, 9]] },
    sourceIndices: { bands: [20, 21], kpoints: [70, 71, 95], sites: [2, 7], orbitals: [0, 3] },
    projections: {}
  };
  for (const spin of ['1', '-1'])
    slice.projections[spin] = slice.bands[spin].map(row => row.map(energy => [[0.1, 0.2], [0.3, energy / 20]]));
  return slice;
}

export function createSelectionFixtureReceipt(slice, exportSHA256) {
  return { expected: { materialId: slice.materialId, taskId: slice.taskId, structureSHA256: slice.structureSHA256,
    exportSHA256 }, selection: { ...fixtureSelection } };
}
