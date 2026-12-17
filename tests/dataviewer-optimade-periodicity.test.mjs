import test from 'node:test';
import assert from 'node:assert/strict';
import { createOptimadeClient, optimadeProviders } from '../dataviewer/clients/optimade.mjs';
import { inspectOptimadeGeometry } from '../dataviewer/crystal/record-geometry.mjs';
import { parseCIF, parseXYZ, expandPeriodicStructure, toXYZ } from '../dataviewer/crystal/lattice.mjs';

const provider = optimadeProviders['optimade-mp'];
const cell = [[4, 0, 0], [1, 5, 0], [0, 1, 6]];
const positions = [[2.25, 6.75, 3], [3.25, 11.75, 3]];
function payload(dimensions) {
  const attributes = {
    chemical_formula_reduced: 'Si', nsites: 2, lattice_vectors: cell,
    cartesian_site_positions: positions, species_at_sites: ['Si', 'Si'],
    species: [{ name: 'Si', chemical_symbols: ['Si'], concentration: [1] }],
  };
  if (dimensions !== undefined) attributes.dimension_types = dimensions;
  return { data: { id: 'axis-record', attributes } };
}
async function load(dimensions) {
  return createOptimadeClient(provider).load('axis-record', { fetchImpl: async url => {
    assert.equal(new URL(url).pathname, '/v1/structures/axis-record');
    return new Response(JSON.stringify(payload(dimensions)), { headers: { 'content-type': 'application/json' } });
  } });
}
const close = (actual, expected) => actual.forEach((value, axis) => assert.ok(Math.abs(value - expected[axis]) < 1e-9, `${value} != ${expected[axis]}`));

test('declared skew lattice axes retain nonperiodic positions and repeat only periodic axes', async () => {
  const record = await load([1, 0, 1]);
  const original = structuredClone(record);
  const info = inspectOptimadeGeometry(record);
  assert.equal(info.count, 2);
  assert.deepEqual(info.structure.dimensionTypes, [1, 0, 1]);
  close(info.structure.sites[0].fractional, [0.25, 1.25, 0.5]);
  close(info.structure.sites[1].fractional, [0.25, 2.25, 0.5]);
  assert.match(info.warnings.join(' '), /declared periodic lattice axes/u);
  const expanded = expandPeriodicStructure(info.structure, { nx: 2, ny: 1, nz: 3 });
  assert.equal(expanded.sourceSiteCount, 2);
  assert.equal(expanded.renderedAtomCount, 12);
  assert.deepEqual(expanded.cell.vectors, [[8, 0, 0], [1, 5, 0], [0, 3, 18]]);
  close(expanded.sites[0].cartesian, positions[0]);
  close(expanded.sites[1].cartesian, positions[1]);
  assert.throws(() => expandPeriodicStructure(info.structure, { ny: 2 }), /Only declared periodic lattice axes/u);
  const displayed = toXYZ(expanded).trimEnd().split('\n').slice(2).map(row => row.split(' ').slice(1).map(Number));
  close(displayed[0], positions[0]);
  close(displayed[1], positions[1]);
  assert.deepEqual(record, original);
  assert.equal(record.id, 'axis-record');
  assert.equal(record.source, provider.id);
  assert.equal(record.license, provider.license);
  assert.equal(record.metadata.coordinateUnits, 'angstrom');
  assert.deepEqual(record.metadata.latticeVectors, cell);
  assert.equal(new URL(record.sourceUrl).pathname, '/v1/structures/axis-record');
  assert.match(record.metadata.description, /not the original provider JSON/u);
});

test('bulk remains periodic; zero, absent, null and malformed flags retain raw geometry without expansion', async () => {
  const bulk = await load([1, 1, 1]);
  const info = inspectOptimadeGeometry(bulk);
  assert.equal(info.count, 1);
  assert.equal(expandPeriodicStructure(info.structure, { ny: 2 }).renderedAtomCount, 2);
  for (const dimensions of [[0, 0, 0], undefined, null, [1, 2, 1], [1, 0], 'unknown']) {
    const record = await load(dimensions);
    const original = structuredClone(record);
    const unavailable = inspectOptimadeGeometry(record);
    assert.equal(unavailable.structure, undefined);
    assert.match(unavailable.error, /original Cartesian XYZ/u);
    assert.deepEqual(record, original);
    assert.equal(record.data.split('\n')[0], '2');
  }
  assert.match(inspectOptimadeGeometry(await load([0, 0, 0])).error, /no periodic lattice axes/u);
});

test('bounds and separate legacy/CIF contracts remain intact', async () => {
  const record = await load([1, 0, 1]);
  const info = inspectOptimadeGeometry(record);
  assert.throws(() => expandPeriodicStructure(info.structure, { nx: 9 }), /integer from 1 to 8/u);
  assert.throws(() => expandPeriodicStructure({ ...info.structure,
    sites: Array.from({ length: 25000 }, (_, index) => ({ element: 'Si', fractional: [index / 25000, 1.25, 0] })),
  }, { nx: 2 }), /exceeding/u);
  assert.throws(() => parseXYZ('1\nlarge\nSi 1e100 1e100 1e100\n', {
    latticeVectors: cell, dimensionTypes: [1, 0, 1],
  }), /safe geometry range/u);
  assert.throws(() => parseXYZ(record.data, { latticeVectors: cell, dimensionTypes: [1, null, 1] }), /three explicit/u);
  const sparse = [1, , 1];
  assert.throws(() => parseXYZ(record.data, { latticeVectors: cell, dimensionTypes: sparse }), /three explicit/u);
  assert.match(inspectOptimadeGeometry({ ...record, metadata: { ...record.metadata, dimensionTypes: sparse } }).error, /unknown or malformed/u);
  assert.equal(inspectOptimadeGeometry({ ...record, metadata: { ...record.metadata, sourceFormat: 'legacy XYZ' } }), null);
  assert.equal(parseXYZ(record.data, { latticeVectors: cell }).sites.length, 1);
  const cif = `data_test
_cell_length_a 4
_cell_length_b 5
_cell_length_c 6
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
loop_
_atom_site.type_symbol
_atom_site.fract_x
_atom_site.fract_y
_atom_site.fract_z
Si 0 0 0
`;
  const parsed = parseCIF(cif);
  assert.equal(parsed.sites.length, 1);
  assert.equal(expandPeriodicStructure(parsed, { nx: 2, ny: 2 }).renderedAtomCount, 4);
});

test('supercell expansion preserves distinct source sites after fractional rescaling', () => {
  const vectors = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const xyz = '3\nsource-cell boundary control\nSi 0 0 0\nSi 0.00000015 0 0\nSi 1 0 0\n';
  for (const dimensionTypes of [[1, 0, 1], [1, 1, 1]]) {
    const parsed = parseXYZ(xyz, { latticeVectors: vectors, dimensionTypes });
    assert.equal(parsed.sites.length, 2);
    const expanded = expandPeriodicStructure(parsed, { nx: 8 });
    assert.equal(expanded.sourceSiteCount, 2);
    assert.equal(expanded.renderedAtomCount, 16);
    for (let i = 0; i < 8; i++) {
      assert.equal(expanded.sites[2 * i].cartesian[0], i);
      assert.ok(Math.abs(expanded.sites[2 * i + 1].cartesian[0] - i - 1.5e-7) < 1e-14);
    }
  }
});
