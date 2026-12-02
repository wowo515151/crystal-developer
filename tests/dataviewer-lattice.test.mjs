import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cartesianToFractional, cellFromParameters, expandPeriodicStructure,
  fractionalToCartesian, parseCIF, parseXYZ, toXYZ, validateCell, wrapFractional,
} from '../dataviewer/crystal/lattice.mjs';

const close = (actual, expected, epsilon = 1e-8) => assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} differs from ${expected}`);

test('general nonorthogonal cell vectors, metrics, volume, and coordinate transforms agree', () => {
  const cell = cellFromParameters({ a: 4, b: 5, c: 6, alpha: 75, beta: 82, gamma: 68 });
  close(cell.lengths[0], 4); close(cell.lengths[1], 5); close(cell.lengths[2], 6);
  close(cell.angles[0], 75); close(cell.angles[1], 82); close(cell.angles[2], 68);
  close(cell.volume, 4 * 5 * 6 * Math.sqrt(1 + 2 * Math.cos(75 * Math.PI / 180) * Math.cos(82 * Math.PI / 180) * Math.cos(68 * Math.PI / 180) - Math.cos(75 * Math.PI / 180) ** 2 - Math.cos(82 * Math.PI / 180) ** 2 - Math.cos(68 * Math.PI / 180) ** 2));
  const fractional = [0.23, 0.61, 0.92];
  const cartesian = fractionalToCartesian(cell, fractional);
  cartesianToFractional(cell, cartesian).forEach((value, index) => close(value, fractional[index]));
  assert.deepEqual(wrapFractional([-0.25, 1, 2.4]), [0.75, 0, 0.3999999999999999]);
  assert.throws(() => validateCell([[1, 0, 0], [2, 0, 0], [0, 0, 1]]), /nonzero-volume/u);
});

test('CIF subset reads case-insensitive tags, uncertainty values, comments, quoted operations, and removes symmetry duplicates', () => {
  const cif = `data_skew\n_CELL_LENGTH_A 4.0(2)\n_cell_length_b 4\n_cell_length_c 5\n_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 60\n# tags and quoted tokens\nloop_\n_atom_site.label_atom_id\n_atom_site.type_symbol\n_atom_site.fract_x\n_atom_site.fract_y\n_atom_site.fract_z\n_atom_site.occupancy\n'C1' C 0.0 0.0 0.0 1\n'O1' O 0.5 0.5 0.0 1\nloop_\n_space_group_symop.id\n_space_group_symop.operation_xyz\n1 'x,y,z'\n2 '-x,-y,z'\n# end`;
  const parsed = parseCIF(cif.replace('O 0.5 0.5 0.0', 'O 0.3 0.2 0.0'));
  assert.equal(parsed.sites.length, 3);
  assert.equal(parsed.asymmetricSiteCount, 2);
  close(parsed.cell.vectors[1][0], 2);
  assert.equal(parsed.warnings.length, 0);
  assert.deepEqual(parsed.sites.map(site => site.element).sort(), ['C', 'O', 'O']);
  assert.ok(parsed.sites.some(site => site.element === 'O' && site.fractional[0] === 0.7));
});

test('CIF applies rational translations safely', () => {
  const prefix = `_cell_length_a 3\n_cell_length_b 3\n_cell_length_c 4\n_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 90\nloop_\n_atom_site.type_symbol\n_atom_site.fract_x\n_atom_site.fract_y\n_atom_site.fract_z\n`;
  const withTranslation = parseCIF(`${prefix}C 0 0 0\nloop_\n_symmetry_equiv.pos_as_xyz\n'x,y,z'\n'x+1/2,y,z'\n`);
  assert.deepEqual(withTranslation.sites.map(site => site.fractional[0]).sort(), [0, 0.5]);
});

test('CIF explicitly rejects partial occupancies and unsupported expression syntax', () => {
  const prefix = `_cell_length_a 3\n_cell_length_b 3\n_cell_length_c 4\n_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 90\nloop_\n_atom_site.type_symbol\n_atom_site.fract_x\n_atom_site.fract_y\n_atom_site.fract_z\n_atom_site.occupancy\n`;
  assert.throws(() => parseCIF(`${prefix}C 0 0 0 0.5\n`), /partial occupancy/u);
  const unsafe = `_cell_length_a 3\n_cell_length_b 3\n_cell_length_c 4\n_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 90\nloop_\n_atom_site.type_symbol\n_atom_site.fract_x\n_atom_site.fract_y\n_atom_site.fract_z\nC 0 0 0\nloop_\n_space_group_symop.operation_xyz\n'globalThis.process.exit() ,y,z'\n`;
  assert.throws(() => parseCIF(unsafe), /Unsupported CIF symmetry expression/u);
});

test('bounded supercell expansion preserves skew vectors, wraps boundary-equivalent sites, and emits valid XYZ', () => {
  const cell = cellFromParameters({ a: 3, b: 4, c: 5, alpha: 90, beta: 90, gamma: 60 });
  const structure = { cell, sites: [
    { element: 'Si', fractional: [0, 0, 0] },
    { element: 'Si', fractional: [1, -1, 2] },
    { element: 'O', fractional: [0.25, 0.5, 0.75] },
  ] };
  const expanded = expandPeriodicStructure(structure, { nx: 2, ny: 3, nz: 1 });
  assert.deepEqual(expanded.repeat, [2, 3, 1]);
  assert.equal(expanded.sourceSiteCount, 2);
  assert.equal(expanded.renderedAtomCount, 12);
  close(expanded.cell.lengths[0], 6); close(expanded.cell.lengths[1], 12); close(expanded.cell.lengths[2], 5);
  assert.deepEqual(expanded.sites[0].cartesian, [0, 0, 0]);
  const xyz = toXYZ(expanded, { comment: 'test\ncomment' });
  assert.equal(Number(xyz.split('\n')[0]), 12);
  assert.match(xyz, /^12\ntest comment\n/u);
  const restored = parseXYZ(xyz, { latticeVectors: expanded.cell.vectors });
  assert.equal(restored.sites.length, 12);
  assert.throws(() => expandPeriodicStructure(structure, { nx: 9 }), /integer from 1 to 8/u);
  assert.throws(() => expandPeriodicStructure({ ...structure, sites: Array.from({ length: 25000 }, (_, index) => ({ element: 'Si', fractional: [index / 25000, 0, 0] })) }, { nx: 2 }), /exceeding/u);
});

test('XYZ is not treated as periodic unless explicit finite angstrom vectors are provided', () => {
  assert.throws(() => parseXYZ('1\nno cell\nC 0 0 0\n'), /no crystallographic cell/u);
  const xyz = parseXYZ('2\ncoordinates may need wrapping\nC 4 0 0\nC 0 0 0\n', { latticeVectors: [[4, 0, 0], [1, 3, 0], [0, 0, 5]] });
  assert.equal(xyz.sites.length, 1);
  assert.deepEqual(xyz.sites[0].fractional, [0, 0, 0]);
});

test('ordinary underscore CIF tags, multiline metadata and hexagonal x-y rotations work together', () => {
  const cif = `data_hex\n_chemical_name_common\n;An inert description\nloop_ and script-looking metadata are just text.\n;\n_cell_length_a 3\n_cell_length_b 3\n_cell_length_c 5\n_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 120\nloop_\n_atom_site_type_symbol\n_atom_site_fract_x\n_atom_site_fract_y\n_atom_site_fract_z\nFe3+ .2 .3 .1\nloop_\n_space_group_symop_operation_xyz\n'x,y,z'\n'-y,x-y,z'\n'-x+y,-x,z'\n`;
  const structure = parseCIF(cif);
  assert.equal(structure.sites.length, 3);
  assert.ok(structure.sites.every(site => site.element === 'Fe'));
  assert.equal(expandPeriodicStructure(structure, { nx: 2, ny: 1, nz: 3 }).renderedAtomCount, 18);
});

test('CIF does not invent full occupancy, symmetry or combine separate structures', () => {
  const cif = `data_one\n_cell_length_a 4\n_cell_length_b 4\n_cell_length_c 4\n_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 90\nloop_\n_atom_site_type_symbol\n_atom_site_fract_x\n_atom_site_fract_y\n_atom_site_fract_z\n_atom_site_occupancy\nC 0 0 0 1\n`;
  assert.throws(() => parseCIF(cif.replace('C 0 0 0 1', 'C 0 0 0 ?')), /unknown occupancy/u);
  assert.throws(() => parseCIF(cif + '_space_group_IT_number 227\n'), /requires explicit symmetry/u);
  assert.throws(() => parseCIF(cif + 'data_two\n_cell_length_a 9\n'), /multiple data blocks/u);
  assert.throws(() => parseCIF(cif + "loop_\n_space_group_symop_operation_xyz\n'x,x,z'\n"), /determinant/u);
  assert.throws(() => parseCIF(cif + "loop_\n_space_group_symop_operation_xyz\n'x+y,y,z'\n"), /cell metric/u);
  assert.throws(() => expandPeriodicStructure({ cell: validateCell([[1,0,0],[0,1,0],[0,0,1]]), sites:[{element:'C',fractional:[0,0,0],occupancy:.5}] }), /fully occupied/u);
});
