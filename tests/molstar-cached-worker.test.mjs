import assert from 'node:assert/strict';
import test from 'node:test';
import { calculate, input, pairs, transform } from './molstar-cached-view-fixtures.mjs';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { selectMolstarTraceView } from '../dataviewer/solvers/adapters/molstar-view-contract.mjs';

function atomRows(pdb, chain) { return pdb.split('\n').filter(line => line.startsWith('ATOM') && line[21] === chain); }
function residueIndices(rows) { return rows.map(line => Number(line.slice(22, 26).trim()) - 1); }
function xyz(row) { return [30, 38, 46].map(start => Number(row.slice(start, start + 8))); }
function previousDefaultPdb(reference, movingAligned) {
  const line = (serial, chain, residue, point) => `ATOM  ${String(serial).padStart(5, ' ')}  CA  UNK ${chain}${String(residue).padStart(4, ' ')}    ${point.map(value => value.toFixed(3).padStart(8, ' ')).join('')}  1.00  0.00           C\n`;
  const rows = ['REMARK 950 CA-ONLY ALIGNMENT DISPLAY; CHAIN A=REFERENCE; CHAIN B=TRANSFORMED MOVING.\n',
    'REMARK 950 GENERIC C-ALPHA TRACE POINTS; RESIDUE NAMES ARE UNK; NO SEQUENCE OR FULL-ATOM STRUCTURE.\n'];
  let serial = 1;
  for (let i = 0; i < reference.length; i += 1) rows.push(line(serial++, 'A', i + 1, reference[i]));
  rows.push('TER\n');
  for (let i = 0; i < movingAligned.length; i += 1) rows.push(line(serial++, 'B', i + 1, movingAligned[i]));
  rows.push('TER\nEND\n');
  return rows.join('');
}

test('candidate worker shapes all cached views from one fake upstream result and preserves the default PDB', async () => {
  const { count, result } = await calculate();
  assert.equal(count.calls, 1);
  assert.equal(count.transforms, 46);
  assert.equal(result.metrics[0].value, 0.5);
  assert.equal(result.metrics[2].units, 'Å (input coordinate convention)');
  assert.equal(result.summary, 'Molstar TM-align aligned the submitted C-alpha coordinate traces. The display overlays the complete reference trace and transformed moving trace; it contains generic CA-only points, not sequence alignment or a full-atom structure.');
  assert.equal(result.structure.data, result.molstarTraceViews.views[0].structure.data);
  assert.equal(result.structure.data, previousDefaultPdb(input.referenceCoordinatesAngstrom,
    input.movingCoordinatesAngstrom.map(([x, y, z]) => [x + 5, y, z])));
  assert.equal(result.structure.label, 'CA-only overlay · chain A reference · chain B transformed moving');
  assert.match(result.structure.data, /^REMARK 950 CA-ONLY ALIGNMENT DISPLAY; CHAIN A=REFERENCE; CHAIN B=TRANSFORMED MOVING\./u);
  assert.match(result.structure.data, /GENERIC C-ALPHA TRACE POINTS; RESIDUE NAMES ARE UNK; NO SEQUENCE OR FULL-ATOM STRUCTURE/u);
  assert.deepEqual(result.molstarTraceViews.transformBToA, transform);
  assert.deepEqual(result.molstarTraceViews.alignmentPairs, pairs);
  assert.deepEqual(result.molstarTraceViews.referencePointIndices, Array.from({ length: 46 }, (_, index) => index));
  assert.deepEqual(result.molstarTraceViews.movingPointIndices, Array.from({ length: 46 }, (_, index) => index));
  assert.equal(atomRows(result.molstarTraceViews.views[1].structure.data, 'A').length, 46);
  assert.deepEqual(atomRows(result.molstarTraceViews.views[2].structure.data, 'B').map(xyz), input.movingCoordinatesAngstrom);
  const matched = result.molstarTraceViews.views[3].structure.data;
  assert.deepEqual(residueIndices(atomRows(matched, 'A')), [0, 2]);
  assert.deepEqual(residueIndices(atomRows(matched, 'B')), [45, 0]);
  assert.deepEqual(atomRows(matched, 'B').map(xyz), pairs.map(([, movingIndex]) => {
    const [x, y, z] = input.movingCoordinatesAngstrom[movingIndex]; return [Number((x + 5).toFixed(3)), y, z];
  }));
  assert.match(matched, /RESIDUE NUMBER IS ORIGINAL ZERO-BASED SOURCE POINT INDEX PLUS ONE/u);
  assert.match(matched, /NO SEQUENCE OR FULL-ATOM STRUCTURE/u);
});

test('cached selection changes only selected structure metadata and never recomputes', async () => {
  const { count, result } = await calculate();
  const selected = selectMolstarTraceView(result, 'original-moving');
  assert.equal(count.calls, 1);
  assert.equal(selected.structure.data, result.molstarTraceViews.views[2].structure.data);
  assert.equal(selected.molstarTraceViews.selectedViewKey, 'original-moving');
  assert.deepEqual(selected.metrics, result.metrics);
  assert.equal(validateSolverResult(selected).structure.data, selected.structure.data);
  assert.equal(result.molstarTraceViews.selectedViewKey, 'aligned-overlay');
  assert.throws(() => selectMolstarTraceView(result, 'other'), /Unknown Molstar/u);
});

test('contract rejects malformed cached views, pairs, transforms and oversized payloads', async () => {
  const { result } = await calculate();
  const invalid = structuredClone(result);
  invalid.molstarTraceViews.alignmentPairs[0][0] = 0;
  invalid.molstarTraceViews.alignmentPairs[1][0] = 0;
  assert.throws(() => validateSolverResult(invalid), /unique in-range source indices/u);
  const badTransform = structuredClone(result); badTransform.molstarTraceViews.transformBToA[0] = Infinity;
  assert.throws(() => validateSolverResult(badTransform), /16 finite values/u);
  const emptyReference = structuredClone(result); emptyReference.molstarTraceViews.views[1].structure.data = '';
  assert.throws(() => validateSolverResult(emptyReference), /atom count does not match cached source points/u);
  const arbitraryReference = structuredClone(result); arbitraryReference.molstarTraceViews.views[1].structure.data = 'not a PDB';
  assert.throws(() => validateSolverResult(arbitraryReference), /unsupported PDB record/u);
  const badCoordinate = structuredClone(result); badCoordinate.molstarTraceViews.referenceCoordinatesAngstrom[0][0] += 1;
  assert.throws(() => validateSolverResult(badCoordinate), /source index and coordinates/u);
  const badSourceIndex = structuredClone(result); badSourceIndex.molstarTraceViews.views[3].structure.data = badSourceIndex.molstarTraceViews.views[3].structure.data.replace('A   1', 'A   2');
  assert.throws(() => validateSolverResult(badSourceIndex), /source index and coordinates/u);
  const badMainFormat = structuredClone(result); badMainFormat.structure.format = 'xyz';
  assert.throws(() => validateSolverResult(badMainFormat), /current result structure must match its selected cached view/u);
  const badMainUnits = structuredClone(result); badMainUnits.structure.units = 'nm';
  assert.throws(() => validateSolverResult(badMainUnits), /current result structure must match its selected cached view/u);
  const giant = structuredClone(result); giant.molstarTraceViews.views[1].structure.data = 'x'.repeat(80_001);
  assert.throws(() => validateSolverResult(giant), /bounded PDB/u);
});
