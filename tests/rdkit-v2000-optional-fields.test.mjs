import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateRDKitDescriptorInput } from '../dataviewer/solvers/adapters/rdkit-descriptors-contract.mjs';

// Authored reduced V2000 records. No upstream response or scientific solver is used.
const zero = '  0', blank = '   ';
const counts = optional => '  3  2' + optional.repeat(8) + '999 V2000';
const atom = (symbol, xyz, optional) => xyz.map(x => x.padStart(10)).join('')
  + ' ' + symbol.padEnd(3) + '  ' + optional.repeat(11);
const make = (optional = zero, full = true) => [
  'Authored water format fixture', 'CrystalDeveloper 3D', 'Reduced neutral graph',
  counts(optional),
  atom('O', ['0.0000', '0.0000', '0.0000'], optional),
  atom('H', ['0.9000', '0.0000', '0.0000'], optional),
  atom('H', ['0.0000', '0.9000', '0.1000'], optional),
  '  1  2  1' + optional + (full ? optional.repeat(3) : ''),
  '  1  3  1' + optional + (full ? optional.repeat(3) : ''),
  'M  END'
];
const parse = lines => validateRDKitDescriptorInput({ molBlock: lines.join('\n') });
const changed = (lines, index, value) => lines.map((line, i) => i === index ? value(line) : line);

test('standard seven-field bonds and blank optional numeric fields preserve the reduced graph', () => {
  const expected = { atoms: [
    { element: 'O', coordinates: [0, 0, 0] },
    { element: 'H', coordinates: [0.9, 0, 0] },
    { element: 'H', coordinates: [0, 0.9, 0.1] }
  ], bonds: [{ first: 1, second: 2, order: 1 }, { first: 1, second: 3, order: 1 }] };
  for (const lines of [make(zero, false), make(zero), make(blank)]) {
    const parsed = parse(lines);
    assert.deepEqual(parsed.atoms, expected.atoms);
    assert.deepEqual(parsed.bonds, expected.bonds);
    assert.equal(parsed.molBlock, lines.join('\n'));
  }
});

test('optional fields cannot hide isotope charge stereo mapping topology or reaction data', () => {
  const lines = make(blank);
  const invalid = [
    changed(lines, 3, line => line.slice(0, 12) + '  1' + line.slice(15)),
    changed(lines, 4, line => line.slice(0, 34) + ' 1' + line.slice(36)),
    changed(lines, 4, line => line.slice(0, 36) + '  3' + line.slice(39)),
    changed(lines, 4, line => line.slice(0, 63) + '  1' + line.slice(66)),
    changed(lines, 7, line => line.slice(0, 9) + '  1' + line.slice(12)),
    changed(lines, 7, line => line.slice(0, 15) + '  1' + line.slice(18)),
    changed(lines, 7, line => line + ' '),
    [...lines.slice(0, -1), 'M  CHG  1   1   1', 'M  END']
  ];
  for (const value of invalid) assert.throws(() => parse(value));
});

test('3D, fixed coordinates, element bounds and bond identity remain required', () => {
  const lines = make(blank);
  for (const value of [
    changed(lines, 1, () => 'CrystalDeveloper 2D'),
    changed(lines, 4, line => '       NaN' + line.slice(10)),
    changed(lines, 4, line => line.slice(0, 31) + 'R# ' + line.slice(34)),
    changed(lines, 7, line => '  0' + line.slice(3)),
    changed(lines, 8, () => lines[7]),
    changed(lines, 7, line => line.slice(0, 6) + '  4' + line.slice(9))
  ]) assert.throws(() => parse(value));
});
