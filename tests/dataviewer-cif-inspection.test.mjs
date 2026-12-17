import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectCifFile } from '../dataviewer/cif-inspection.mjs';

const cif = `data_local
_cell_length_a 4
_cell_length_b 4
_cell_length_c 5
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
loop_
_atom_site.type_symbol
_atom_site.fract_x
_atom_site.fract_y
_atom_site.fract_z
_atom_site.occupancy
C 0 0 0 1
O 0.5 0.25 0 1
`;

test('local inspection retains unassessed provenance and exposes parsed cell and warnings', async () => {
  const result = await inspectCifFile(new File([cif], 'local.cif'));
  assert.deepEqual(result.provenance, { kind: 'user-provided', fileName: 'local.cif', rights: 'unassessed' });
  assert.deepEqual(result.structure.cell.lengths, [4, 4, 5]);
  assert.deepEqual(result.structure.sites.map(site => site.element), ['C', 'O']);
  assert.match(result.structure.warnings[0], /No explicit CIF symmetry/u);
});

test('inspection preserves parser rejection rather than inferring partial occupancy', async () => {
  await assert.rejects(inspectCifFile(new File([cif.replace('O 0.5 0.25 0 1', 'O 0.5 0.25 0 0.5')], 'local.mmcif')), /partial occupancy/u);
  await assert.rejects(inspectCifFile(new File([cif + 'data_other\n'], 'local.cif')), /multiple data blocks/u);
});

test('file boundary rejects unsupported, empty, oversized and malformed UTF-8 input', async () => {
  await assert.rejects(inspectCifFile(new File([cif], 'local.txt')), /\.cif or \.mmcif/u);
  await assert.rejects(inspectCifFile(new File([], 'empty.cif')), /nonempty/u);
  await assert.rejects(inspectCifFile(new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'large.cif')), /2 MiB/u);
  await assert.rejects(inspectCifFile(new File([new Uint8Array([0xff])], 'invalid.cif')), /UTF-8/u);
});
