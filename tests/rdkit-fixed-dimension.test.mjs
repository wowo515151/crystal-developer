import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRDKitDescriptorInput } from '../dataviewer/solvers/adapters/rdkit-descriptors-contract.mjs';

// Authored CTfile columns 1–2 initials, 3–10 program, 11–20 date/time,
// 21–22 dimensional code. CTfile Formats, Header Block for V2000 Molfile.
// https://www.wincept.eu/toxlab/pdf/ctfile.pdf#page=74
const fixed = dimension => 'AB' + 'Example '.slice(0, 8) + '1201261234' + dimension;
const mol = header => ['authored', header, 'fixed-column test',
  '  1' + '  0' + '  0'.repeat(8) + '999 V2000',
  '    0.0000    0.0000    1.0000 H    ' + '  0'.repeat(11), 'M  END'].join('\n');

test('fixed V2000 dimensional code may directly follow date/time', () => {
  assert.equal(fixed('3D').slice(20, 22), '3D');
  const text = mol(fixed('3D'));
  const parsed = validateRDKitDescriptorInput({ molBlock: text });
  assert.equal(parsed.molBlock, text);
  assert.deepEqual(parsed.atoms[0].coordinates, [0, 0, 1]);
  assert.throws(() => validateRDKitDescriptorInput({ molBlock: mol(fixed('2D')) }), /explicit 3D/);
  assert.throws(() => validateRDKitDescriptorInput({ molBlock: mol(fixed('2D') + ' 3D') }), /explicit 3D/);
  assert.throws(() => validateRDKitDescriptorInput({ molBlock: mol(fixed('9D') + ' 3D') }), /explicit 3D/);
  assert.throws(() => validateRDKitDescriptorInput({ molBlock: mol(fixed('XX') + ' 3D') }), /explicit 3D/);
  assert.throws(() => validateRDKitDescriptorInput({ molBlock: mol(fixed('  ')) }), /explicit 3D/);
  assert.throws(() => validateRDKitDescriptorInput({ molBlock: mol('prefix3D') }), /explicit 3D/);
  assert.throws(() => validateRDKitDescriptorInput({ molBlock: text.replace('1.0000', 'NaN   ') }), /coordinate/);
});
test('existing authored whitespace-delimited marker remains compatible', () => {
  assert.equal(validateRDKitDescriptorInput({ molBlock: mol('CrystalDeveloper 3D') }).atomCount, 1);
  assert.throws(() => validateRDKitDescriptorInput({ molBlock: mol('CrystalDeveloper 2D') }), /explicit 3D/);
});
