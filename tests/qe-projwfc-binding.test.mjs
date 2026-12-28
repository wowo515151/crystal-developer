import assert from 'node:assert/strict';
import { inspectQuantumEspressoProjwfc, pinQeProjwfcSelection } from '../packages/sdk/src/quantum-espresso-projwfc.mjs';
import test from 'node:test';

// Synthetic scalar metadata only. No QE execution.
const source = `Program PROJWFC
state # 1: atom 1 (P ), wfc 1 (l=0 m=1)
state # 5: atom 1 (P ), wfc 2 (l=1 m=0)
state # 9: atom 1 (P ), wfc 3 (l=1 m=1)
k = 0.0000 0.0000 0.0000
==== e(   1) = -2.5000 eV ====
psi = 0.8*[# 5]+
      0.2*[# 1]
|psi|^2 = 0.997
`;
const binding = Object.freeze({ siteOrder: ['site-1'], cellRows: [[4, 0, 0], [0, 4, 0], [0, 0, 4]], cellUnit: 'angstrom',
  positionMode: 'fractional', positions: [[0, 0, 0]], parentInputSHA256: 'a'.repeat(64), pseudopotentialSHA256: 'b'.repeat(64) });
const chosen = { spin: 'scalar', kIndex: 0, bandNumber: 1, stateNumber: 5 };

test('repeated k-point readback stays bound to the caller’s original sites and band', async () => {
  // A repeated coordinate does not make its two band occurrences interchangeable.
  const repeated = source + source.slice(source.indexOf('k = ')).replace('-2.5000', '1.7500');
  const mutableCell = structuredClone(binding);
  const mutablePick = { ...await pinQeProjwfcSelection(repeated, mutableCell, chosen) };
  const reviewing = inspectQuantumEspressoProjwfc({ sourceText: repeated, binding: mutableCell, selection: mutablePick });
  mutablePick.kIndex = 1;
  const inspected = await reviewing;
  assert.equal(inspected.occurrence.energyEV, -2.5);
  assert.equal(inspected.occurrence.state.siteId, 'site-1');
  assert.equal(inspected.occurrence.kIndex, 0);
  const checkingNext = inspectQuantumEspressoProjwfc({ sourceText: repeated, binding: mutableCell, selection: mutablePick });
  mutableCell.siteOrder[0] = 'swapped';
  mutableCell.cellRows[0][0] = 7;
  mutableCell.positions[0][2] = 0.5;
  const nextOccurrence = await checkingNext;
  assert.equal(nextOccurrence.occurrence.energyEV, 1.75);
  assert.deepEqual(nextOccurrence.siteOrder, binding.siteOrder);
  assert.deepEqual(nextOccurrence.cell.rows, binding.cellRows);
  assert.deepEqual(nextOccurrence.positions.ordered, binding.positions);
  assert.equal(nextOccurrence.bindingSHA256, mutablePick.bindingSHA256);
  assert.deepEqual(inspected.cell.rows, binding.cellRows);
  assert.deepEqual(inspected.positions.ordered, binding.positions);
  assert.equal(inspected.bindingSHA256, mutablePick.bindingSHA256);
  mutableCell.siteOrder[0] = 'changed-after-return';
  assert.deepEqual(inspected.siteOrder, binding.siteOrder);
});

test('invalid binding values cannot collapse to the same JSON digest', async () => {
  const invalid = structuredClone(binding);
  invalid.positions[0][1] = Infinity;
  await assert.rejects(pinQeProjwfcSelection(source, invalid, chosen), { code: 'SERIALIZATION_INVALID' });
  const pick = { ...chosen, get kIndex() { assert.fail('getter executed'); } };
  await assert.rejects(pinQeProjwfcSelection(source, binding, pick), { code: 'SERIALIZATION_INVALID' });
});

test('a binding changed while pinning cannot validate the new site order', async () => {
  const mutableCell = structuredClone(binding);
  const pendingPin = pinQeProjwfcSelection(source, mutableCell, chosen);
  mutableCell.siteOrder[0] = 'swapped';
  const selection = await pendingPin;
  await assert.rejects(inspectQuantumEspressoProjwfc({ sourceText: source, binding: mutableCell, selection }), {code:'STALE_SELECTION'});
});
