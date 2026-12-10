import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { RDKitDescriptorLimits, validateRDKitDescriptorInput } from '../dataviewer/solvers/adapters/rdkit-descriptors-contract.mjs';

const fixtureBytes = readFileSync(new URL('./fixtures/rdkit-descriptors-reference.json', import.meta.url));
const fixture = JSON.parse(fixtureBytes.toString('utf8'));

test('hand-authored V2000 fixtures have exact bounded counts, coordinates, and independent conventional-weight sums', () => {
  assert.deepEqual(fixture.inputProtocol.exactFields, ['molBlock']);
  assert.deepEqual(fixture.cases.map(item => item.id), ['rdkit-water-v2000', 'rdkit-methane-v2000', 'rdkit-ethene-v2000']);
  assert.equal(fixture.formattingCorrection.kind, 'V2000 fixed-column serialization correction only');
  assert.equal(fixture.tolerances.averageMolecularWeightDaAbsolute, 0.001);
  assert.equal(fixture.tolerances.relative, 0);
  const sums = {
    H2O: 2 * fixture.conventionalAtomicWeightsDa.H + fixture.conventionalAtomicWeightsDa.O,
    CH4: fixture.conventionalAtomicWeightsDa.C + 4 * fixture.conventionalAtomicWeightsDa.H,
    C2H4: 2 * fixture.conventionalAtomicWeightsDa.C + 4 * fixture.conventionalAtomicWeightsDa.H,
  };
  for (const item of fixture.cases) {
    const parsed = validateRDKitDescriptorInput(item.input);
    assert.equal(parsed.atomCount, item.atomCount, `${item.id}: atoms`);
    assert.equal(parsed.bondCount, item.bondCount, `${item.id}: bonds`);
    assert.equal(item.expectedAverageMolecularWeightDa, sums[item.formula], `${item.id}: independent hand sum`);
    assert.equal(parsed.molBlock, item.input.molBlock, `${item.id}: exact submitted block retained`);
    const recordLines = item.input.molBlock.split('\n');
    assert.equal(recordLines[3].length, 39, `${item.id}: eleven fixed counts fields and six-column version`);
    assert.ok(recordLines.slice(4, 4 + item.atomCount).every(line => line.length === 69), `${item.id}: canonical 69-column atom records`);
  }
  const methane = validateRDKitDescriptorInput(fixture.cases[1].input);
  assert.ok(methane.atoms.some(atom => atom.coordinates[2] !== 0), 'methane fixture supplies nonplanar coordinates');
  for (const item of fixture.cases) {
    const parsed = validateRDKitDescriptorInput(item.input);
    assert.equal(parsed.molBlock, item.input.molBlock, `${item.id}: fixed-field parser preserves exact coordinate block`);
    assert.equal(parsed.atoms.length, item.atomCount, `${item.id}: fixed-field atom records`);
    assert.equal(parsed.bonds.length, item.bondCount, `${item.id}: fixed-field bond records`);
  }
});

test('the canonical one-atom zero-bond V2000 minimum is accepted', () => {
  const counts = `${'  1'}${'  0'}${'  0'.repeat(8)}999 V2000`;
  const atom = `${'    0.0000'.repeat(3)} H    ${'  0'.repeat(11)}`;
  const molBlock = ['monatomic', 'CrystalDeveloper 3D', 'One-atom zero-bond grammar case', counts, atom, 'M  END'].join('\n');
  assert.equal(molBlock.split('\n').length, 6);
  assert.equal(counts.length, 39);
  assert.equal(atom.length, 69);
  const parsed = validateRDKitDescriptorInput({ molBlock });
  assert.equal(parsed.atomCount, 1);
  assert.equal(parsed.bondCount, 0);
  assert.deepEqual(parsed.bonds, []);
  assert.equal(parsed.atoms[0].element, 'H');
  assert.equal(parsed.molBlock, molBlock);
});

test('the shared human/script input contract rejects schema, V3000, SDF, atom, bond, and property mutations', () => {
  const good = fixture.cases[0].input.molBlock;
  const lines = good.trimEnd().split('\n');
  const withLine = (index, transform) => { const copy = [...lines]; copy[index] = transform(copy[index]); return `${copy.join('\n')}\n`; };
  const atomTokens = lines[4].trim().split(/\s+/u);
  const bondTokens = lines[7].trim().split(/\s+/u);
  const rejected = [
    ['unknown JSON key', { molBlock: good, smiles: 'O' }],
    ['SMILES text', { molBlock: 'O' }],
    ['missing MOL block', {}],
    ['array input', [fixture.cases[0].input]],
    ['2D marker', { molBlock: good.replace('CrystalDeveloper 3D', 'CrystalDeveloper 2D') }],
    ['V3000', { molBlock: good.replace('V2000', 'V3000') }],
    ['trailing SDF record', { molBlock: `${good}$$$$\n` }],
    ['unterminated block', { molBlock: good.replace('M  END\n', '') }],
    ['nonfinite coordinate', { molBlock: withLine(4, line => line.replace('0.0000', 'NaN')) }],
    ['over-width F10.4 coordinate', { molBlock: withLine(4, line => `000000.00001${line.slice(10)}`) }],
    ['coordinate outside bound', { molBlock: withLine(4, line => line.replace('0.0000', '30.0000')) }],
    ['unknown/query element', { molBlock: withLine(4, line => line.replace(/\bO\b/u, 'R#')) }],
    ['charge/isotope/stereo field', { molBlock: withLine(4, () => [...atomTokens.slice(0, 4), '1', ...atomTokens.slice(5)].join(' ')) }],
    ['unsupported bond order', { molBlock: withLine(7, () => [...bondTokens.slice(0, 2), '4', '0'].join(' ')) }],
    ['hexadecimal bond index', { molBlock: withLine(7, line => `0x1${line.slice(3)}`) }],
    ['exponent bond index', { molBlock: withLine(7, line => `1e0${line.slice(3)}`) }],
    ['bond stereo', { molBlock: withLine(7, () => [...bondTokens.slice(0, 3), '1'].join(' ')) }],
    ['duplicate bond', { molBlock: withLine(8, () => lines[7].trim()) }],
    ['too few atoms for declared count', { molBlock: withLine(3, line => `  4${line.slice(3)}`) }],
    ['remote or untrusted reference', { molBlock: `${good}https://example.invalid/mol\n` }],
    ['oversized UTF-8 bytes', { molBlock: 'x'.repeat(RDKitDescriptorLimits.molBlockUTF8BytesMax + 1) }],
    ['bare carriage return', { molBlock: good.replace('water\n', 'water\rheader\n') }],
  ];
  for (const [label, input] of rejected) assert.throws(() => validateRDKitDescriptorInput(input), undefined, label);
  const accessor = Object.defineProperty({}, 'molBlock', { enumerable: true, get() { throw new Error('must not invoke input accessors'); } });
  assert.throws(() => validateRDKitDescriptorInput(accessor), /own JSON string value/u);
  const inherited = Object.assign(Object.create({ molBlock: good }), {});
  assert.throws(() => validateRDKitDescriptorInput(inherited), /plain JSON object/u);
  const symbolInput = { molBlock: good, [Symbol('extra')]: 1 };
  assert.throws(() => validateRDKitDescriptorInput(symbolInput), /exactly one field/u);
});

test('the normalized result retains the caller MOL block without round-tripping or coordinate edits', () => {
  const input = fixture.cases[1].input;
  const result = validateSolverResult({
    summary: 'Bounded supplied-structure descriptor.',
    metrics: [
      { label: 'Supplied V2000 atom records (explicit atoms)', value: 5, units: 'atoms' },
      { label: 'Parsed bonds', value: 4, units: 'bonds' },
      { label: 'RDKit average molecular-weight descriptor', value: 16.043, units: 'Da' },
    ],
    structure: { format: 'mol', data: input.molBlock, label: 'Caller-supplied 3D V2000 geometry (unchanged)', units: 'angstrom' },
    provenance: { engine: 'RDKit.js', version: '2026.9.3', license: 'BSD-3-Clause', descriptor: 'amw' },
  });
  assert.deepEqual(result.metrics.map(item => item.value), [5, 4, 16.043]);
  assert.equal(result.structure.data, input.molBlock);
  assert.equal(result.structure.format, 'mol');
  assert.throws(() => validateSolverResult({ ...result, metrics: result.metrics.map((item, index) => index === 2 ? { ...item, value: Infinity } : item) }), /finite numeric value/u);
});
