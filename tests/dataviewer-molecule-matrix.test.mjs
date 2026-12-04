import test from 'node:test';
import assert from 'node:assert/strict';
import { CRYSTAL_CASES, MOLECULE_CASES, sameFormula, sameMolecularFrameComposition, sameReducedComposition } from '../scripts/molecule-matrix-cases.mjs';
import { inheritBoundSearchFormula, recordFormula } from '../dataviewer/metadata.mjs';

test('non-ZnO molecule matrix is finite, identity-bound and spans the requested shape families', () => {
  assert.equal(MOLECULE_CASES.length, 10);
  assert.equal(new Set(MOLECULE_CASES.map(item => item.query.toLowerCase())).size, 10);
  assert.equal(new Set(MOLECULE_CASES.map(item => item.cid)).size, 10);
  assert.ok(MOLECULE_CASES.every(item => /^\d{1,10}$/u.test(item.cid) && item.formula && item.representation === '3d-or-labeled-2d'));
  for (const group of ['simple-hydrocarbon', 'simple-inorganic', 'organic-open-chain', 'organic-carbonyl', 'aromatic', 'aromatic-complex', 'stereochemical-cyclic']) {
    assert.ok(MOLECULE_CASES.some(item => item.group === group), `missing molecule family ${group}`);
  }
  const glucose = MOLECULE_CASES.find(item => item.query === 'D-glucose');
  assert.match(glucose.stereochemistryNote, /no independent stereochemical validation/u);
  assert.ok(MOLECULE_CASES.every(item => item.cid !== '962'), 'ZnO must not enter the non-ZnO matrix');
});

test('crystal cases cover distinct non-ZnO compositions without asserting carbon allotrope', () => {
  assert.equal(CRYSTAL_CASES.length, 4);
  assert.ok(CRYSTAL_CASES.every(item => item.representation === 'periodic-cell-required'));
  assert.deepEqual(CRYSTAL_CASES.map(item => item.formula), ['NaCl', 'Si', 'TiO2', 'C']);
  assert.match(CRYSTAL_CASES.at(-1).description, /allotrope not asserted/u);
});

test('formula matcher ignores element ordering and display subscripts but preserves stoichiometry', () => {
  assert.equal(sameFormula('NaCl', 'ClNa'), true);
  assert.equal(sameFormula('C₆H₁₂O₆', 'C6H12O6'), true);
  assert.equal(sameFormula('C6H6', 'CH'), false);
  assert.equal(sameFormula('O2Ti', 'TiO2'), true);
  assert.equal(sameFormula('C6H6garbage', 'C6H6'), false);
});

test('crystal composition matcher allows whole-cell multiples but rejects wrong ratios', () => {
  assert.equal(sameReducedComposition('Na4Cl4', 'NaCl'), true);
  assert.equal(sameReducedComposition('O2Zn2', 'ZnO'), true);
  assert.equal(sameReducedComposition('Ti4O8', 'TiO2'), true);
  assert.equal(sameReducedComposition('Na2Cl3', 'NaCl'), false);
  assert.equal(sameReducedComposition('C6H5', 'CH'), false);
});

test('exported element counts distinguish equal-atom-count wrong molecules and permit only implicit 2D hydrogen omission', () => {
  assert.equal(sameMolecularFrameComposition({ H: 2, O: 1 }, 'CO2'), false, 'a wrong three-atom composition cannot pass by total count alone');
  assert.equal(sameMolecularFrameComposition({ C: 1, H: 2, O: 1 }, 'CH2O'), true);
  assert.equal(sameMolecularFrameComposition({ C: 1, O: 1 }, 'CH2O', { allowImplicitHydrogens: true }), true);
  assert.equal(sameMolecularFrameComposition({ C: 1, O: 1 }, 'CH2O'), false, 'implicit hydrogens are only tolerated for explicitly labeled 2D depictions');
  assert.equal(sameMolecularFrameComposition({ C: 1, O: 1, N: 1 }, 'CH2O', { allowImplicitHydrogens: true }), false);
  assert.equal(sameReducedComposition('Na4Cl4', 'NaCl'), true, 'periodic-cell multiples retain their actual element frame while matching reduced composition');
});

test('record formula display recognizes normalized provider keys', () => {
  for (const key of ['formula', 'chemicalFormula', 'molecularFormula', 'reducedFormula', 'chemicalFormulaReduced']) {
    assert.equal(recordFormula({ [key]: '  C6H6  ' }), 'C6H6');
  }
  assert.equal(recordFormula({ formula: '', chemicalFormula: 'OZn' }), 'OZn');
  assert.equal(recordFormula({ formula: null, chemicalFormula: 12 }), '');
});

test('formula inheritance is limited to the exact source and record and preserves loaded authority', () => {
  const summary = { id: '241', source: 'pubchem', metadata: { formula: 'C6H6', title: 'Benzene', volume: { datasetId: 'must-not-copy' } } };
  const missing = { id: '241', source: 'pubchem', metadata: { geometryType: 'PubChem3D computed conformer', coordinateUnits: 'angstrom' } };
  const inherited = inheritBoundSearchFormula(missing, summary);
  assert.equal(recordFormula(inherited.metadata), 'C6H6');
  assert.equal(inherited.metadata.geometryType, missing.metadata.geometryType);
  assert.equal('volume' in inherited.metadata, false, 'non-formula search metadata must not be copied');
  assert.equal(missing.metadata.formula, undefined, 'original loaded record is not mutated');

  const authoritative = { ...missing, metadata: { ...missing.metadata, chemicalFormula: 'C6H6' } };
  assert.equal(inheritBoundSearchFormula(authoritative, { ...summary, metadata: { formula: 'C6H5' } }), authoritative);
  assert.equal(inheritBoundSearchFormula(missing, { ...summary, id: '242' }), missing);
  assert.equal(inheritBoundSearchFormula(missing, { ...summary, source: 'rcsb-pdb' }), missing);
});
