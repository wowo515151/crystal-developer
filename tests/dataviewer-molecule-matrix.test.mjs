import test from 'node:test';
import assert from 'node:assert/strict';
import { CRYSTAL_CASES, MOLECULE_CASES, sameFormula, sameReducedComposition } from '../scripts/molecule-matrix-cases.mjs';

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
