import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyCafesFrontierGroups as classify } from '../packages/data/src/cafes-frontier-groups.mjs';
import { listNativeCafesOrbitalLevels } from '../apps/headless/src/native-cafes-catalogue.mjs';
import { dispatchCafesCatalogueAgent } from '../packages/sdk/src/cafes-catalogue-agent.mjs';

test('frontier groups retain every source index tied within the declared Hartree tolerance', () => {
  const result = classify([
    { index: 1, energyHartree: -3, occupation: 2 },
    { index: 2, energyHartree: -1, occupation: 2 },
    { index: 3, energyHartree: -1 + 5e-9, occupation: 2 },
    { index: 4, energyHartree: 0.5, occupation: 0 },
    { index: 5, energyHartree: 0.5 + 5e-9, occupation: 0 },
    { index: 6, energyHartree: 1, occupation: 0 }
  ]);
  assert.equal(result.status, 'available');
  assert.deepEqual(result.occupied.indices, [2, 3]);
  assert.deepEqual(result.empty.indices, [4, 5]);
  assert.equal(result.toleranceUnits, 'Hartree');
  assert.equal(result.energyReference, null);
  assert.equal(result.spin, null);
});

test('missing, fractional, open-ended, crossed and malformed source evidence withholds groups', () => {
  for (const rows of [
    [{ index: 1, energyHartree: null, occupation: 2 }, { index: 2, energyHartree: 1, occupation: 0 }],
    [{ index: 1, energyHartree: -1, occupation: 1 }, { index: 2, energyHartree: 1, occupation: 0 }],
    [{ index: 1, energyHartree: -1, occupation: 2 }],
    [{ index: 1, energyHartree: 1, occupation: 2 }, { index: 2, energyHartree: 0, occupation: 0 }],
    [{ index: 1, energyHartree: 0, occupation: 2 }, { index: 1, energyHartree: 1, occupation: 0 }],
    [{ index: 1, energyHartree: 0, occupation: 2 }, { index: 3, energyHartree: 1, occupation: 0 }],
    [, { index: 2, energyHartree: 1, occupation: 0 }],
    { length: 2 }
  ]) {
    const result = classify(rows);
    assert.equal(result.status, 'withheld');
    assert.equal(result.occupied, null);
    assert.equal(result.empty, null);
    assert.ok(result.reasons.length);
  }
  const openShell = classify([{ index: 1, energyHartree: -1, occupation: 1 },
    { index: 2, energyHartree: 1, occupation: 0 }]);
  assert.ok(openShell.reasons.includes('OPEN_SHELL_UNSUPPORTED'));
});

test('tied occupied and empty boundary does not receive unique labels', () => {
  const result = classify([{ index: 1, energyHartree: -0.25, occupation: 2 },
    { index: 2, energyHartree: -0.25 + 5e-9, occupation: 0 }]);
  assert.equal(result.status, 'withheld');
  assert.ok(result.reasons.includes('FRONTIER_GROUPS_OVERLAP'));
});

test('retained molecules and catalogue agent expose identical source-bound frontier groups', async () => {
  for (const sampleId of ['qm9_000001:frame-000217', 'qm9_000003:frame-000322', 'qm9_000230:frame-000209']) {
    const table = await listNativeCafesOrbitalLevels(sampleId);
    const reply = JSON.parse(await dispatchCafesCatalogueAgent(JSON.stringify({ protocolVersion: 1,
      requestId: 'frontier', method: 'cafes.catalogue.levels', arguments: [sampleId] })));
    assert.equal(table.frontierGroups.status, 'available');
    assert.ok(table.frontierGroups.occupied.indices.length >= 1);
    assert.ok(table.frontierGroups.empty.indices.length >= 1);
    for (const index of [...table.frontierGroups.occupied.indices, ...table.frontierGroups.empty.indices])
      assert.equal(table.rows[index - 1].index, index);
    assert.equal(reply.ok, true);
    assert.deepEqual(reply.value.frontierGroups, table.frontierGroups);
  }
});
