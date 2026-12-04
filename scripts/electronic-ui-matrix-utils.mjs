import assert from 'node:assert/strict';

const ELEMENTS = ['', 'H','He','Li','Be','B','C','N','O','F','Ne','Na','Mg','Al','Si','P','S','Cl','Ar','K','Ca','Sc','Ti','V','Cr','Mn','Fe','Co','Ni','Cu','Zn','Ga','Ge','As','Se','Br','Kr','Rb','Sr','Y','Zr','Nb','Mo','Tc','Ru','Rh','Pd','Ag','Cd','In','Sn','Sb','Te','I','Xe','Cs','Ba','La','Ce','Pr','Nd','Pm','Sm','Eu','Gd','Tb','Dy','Ho','Er','Tm','Yb','Lu','Hf','Ta','W','Re','Os','Ir','Pt','Au','Hg','Tl','Pb','Bi','Po','At','Rn','Fr','Ra','Ac','Th','Pa','U','Np','Pu','Am','Cm','Bk','Cf','Es','Fm','Md','No','Lr','Rf','Db','Sg','Bh','Hs','Mt','Ds','Rg','Cn','Nh','Fl','Mc','Lv','Ts','Og'];

export function parseMatrixCube(text, label = 'field') {
  const lines = String(text || '').replace(/\r\n?/gu, '\n').split('\n');
  assert.ok(lines.length > 7, `${label} must have a CUBE header and scalar values`);
  const atomRow = lines[2].trim().split(/\s+/u).map(Number);
  const signedAtomCount = atomRow[0];
  assert.ok(Number.isSafeInteger(signedAtomCount) && Math.abs(signedAtomCount) > 0, `${label} atom count is invalid`);
  const dimensions = [], axes = [];
  let coordinateUnits = null;
  for (let axisIndex = 0; axisIndex < 3; axisIndex++) {
    const row = lines[3 + axisIndex].trim().split(/\s+/u).map(Number);
    const count = row[0];
    assert.ok(Number.isSafeInteger(count) && count !== 0 && row.slice(1, 4).every(Number.isFinite), `${label} grid axis ${axisIndex} is invalid`);
    const rowUnits = count < 0 ? 'angstrom' : 'bohr';
    if (coordinateUnits !== null) assert.equal(rowUnits, coordinateUnits, `${label} mixes grid coordinate units`);
    coordinateUnits = rowUnits; dimensions.push(Math.abs(count)); axes.push(row.slice(1, 4));
  }
  const atomCount = Math.abs(signedAtomCount);
  const atomRows = lines.slice(6, 6 + atomCount).map((line, index) => {
    const row = line.trim().split(/\s+/u).map(Number);
    const atomicNumber = Math.abs(row[0]);
    assert.ok(Number.isSafeInteger(atomicNumber) && ELEMENTS[atomicNumber] && row.length >= 5 && Number.isFinite(row[1])
      && row.slice(2, 5).every(Number.isFinite), `${label} atom ${index + 1} is invalid or has no elemental label`);
    return { element: ELEMENTS[atomicNumber], position: row.slice(2, 5) };
  });
  let valueStart = 6 + atomCount, componentCount = 1;
  if (signedAtomCount < 0) {
    const ids = lines[valueStart]?.trim().split(/\s+/u).map(Number);
    assert.ok(ids && Number.isSafeInteger(ids[0]) && ids[0] > 0 && ids[0] <= 64 && ids.length >= ids[0] + 1, `${label} data-set index block is invalid`);
    componentCount = ids[0]; valueStart++;
  }
  const expectedValues = dimensions.reduce((product, count) => product * count, 1) * componentCount;
  assert.ok(expectedValues <= 5_000_000, `${label} exceeds the bounded scalar-grid parsing limit`);
  const tokens = lines.slice(valueStart).join(' ').trim().split(/\s+/u).filter(Boolean);
  assert.equal(tokens.length, expectedValues, `${label} value count differs from its grid dimensions`);
  const values = tokens.map(Number);
  assert.ok(values.every(Number.isFinite), `${label} contains nonfinite scalar samples`);
  let min = Infinity, max = -Infinity;
  for (const value of values) { min = Math.min(min, value); max = Math.max(max, value); }
  const scale = coordinateUnits === 'bohr' ? 0.529177210903 : 1;
  return { atomCount, atoms: atomRows.map(atom => ({ element: atom.element, position: atom.position.map(value => value * scale) })), dimensions, componentCount, coordinateUnits, origin: atomRow.slice(1, 4).map(value => value * scale),
    axes: axes.map(axis => axis.map(value => value * scale)), values, min, max };
}

export function assertMatrixCubeAtoms(cube, geometryText, label, tolerance = 2e-5) {
  const lines = String(geometryText || '').replace(/\r\n?/gu, '\n').trimEnd().split('\n');
  const count = Number(lines[0]);
  assert.ok(Number.isSafeInteger(count) && count > 0, `${label} XYZ atom count is invalid`);
  assert.equal(count, cube.atoms.length, `${label} CUBE frame count differs from XYZ geometry`);
  let maxCoordinateDelta = 0;
  for (let index = 0; index < count; index++) {
    const row = lines[index + 2].trim().split(/\s+/u);
    const atom = cube.atoms[index];
    assert.equal(row[0], atom.element, `${label} atom ${index + 1} element/order differs between CUBE and XYZ`);
    const coordinates = row.slice(1, 4).map(Number);
    const deltas = coordinates.map((value, axis) => Math.abs(value - atom.position[axis]));
    maxCoordinateDelta = Math.max(maxCoordinateDelta, ...deltas);
    assert.ok(coordinates.length === 3 && coordinates.every((value, axis) => Number.isFinite(value)
      && deltas[axis] <= tolerance), `${label} atom ${index + 1} coordinates differ between CUBE and XYZ`);
  }
  return { atomCount: count, maxCoordinateDelta };
}

export function assertMatrixCubeGeometry(source, other, label, tolerance = 2e-5) {
  assert.deepEqual(other.dimensions, source.dimensions, `${label} grid dimensions differ`);
  assert.equal(other.componentCount, source.componentCount, `${label} data-component count differs`);
  const deltas = [
    ...source.origin.map((value, index) => Math.abs(value - other.origin[index])),
    ...source.axes.flatMap((axis, index) => axis.map((value, component) => Math.abs(value - other.axes[index][component]))),
  ];
  const maxDelta = Math.max(...deltas);
  assert.ok(Number.isFinite(maxDelta) && maxDelta <= tolerance, `${label} affine grid geometry differs by ${maxDelta}`);
  return maxDelta;
}

export function assertMatrixCubeDisplayValues(source, displayed, mode, relativeTolerance = 2e-6) {
  assert.equal(displayed.values.length, source.values.length, `${mode} displayed grid value count differs from source`);
  let maxAbsoluteDelta = 0, maxRelativeDelta = 0;
  for (let index = 0; index < source.values.length; index++) {
    const expected = mode === 'probability' ? source.values[index] ** 2 : source.values[index];
    const delta = Math.abs(displayed.values[index] - expected);
    maxAbsoluteDelta = Math.max(maxAbsoluteDelta, delta);
    maxRelativeDelta = Math.max(maxRelativeDelta, delta / Math.max(1, Math.abs(expected)));
  }
  assert.ok(maxRelativeDelta <= relativeTolerance, `${mode} displayed data do not match the source transformation (relative error ${maxRelativeDelta})`);
  return { scalarValueCount: source.values.length, maxAbsoluteDelta, maxRelativeDelta };
}
