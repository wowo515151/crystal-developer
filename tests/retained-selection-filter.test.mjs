import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { syncRetainedSelectionActions } from '../apps/web/owned-workbench/retained-selection-controls.mjs';

test('filter keeps exact selected source actions enabled and disables them when the choice disappears', () => {
  const source = readFileSync(new URL('../apps/web/owned-workbench/retained-plane-view.mjs', import.meta.url), 'utf8');
  const filter = source.match(/function filterStructures\(\) \{([\s\S]*?)\n  \}\n  function projectChanged/);
  assert.ok(filter, 'retained structure filter implementation is present');
  assert.match(filter[1], /const previousSelection = el\('structure'\)\.value/);
  assert.match(filter[1], /matches\.some\(item => item\.structureId === previousSelection\)\) select\.value = previousSelection/);
  assert.match(filter[1], /describeElectronicSource\(\)/);
  assert.match(filter[1], /clear\(\)/, 'filter changes invalidate the prior inspection result');

  const action = () => ({ disabled: true, calls: 0, click() { if (!this.disabled) this.calls++; } });
  const inspectCell = action(), inspectEligibility = action();
  const exact = { structureId: 'jarvis:fixture:JVASP-5:structure' };
  assert.equal(syncRetainedSelectionActions({ structureId: exact.structureId, choices: [exact],
    inspectCell, inspectEligibility }), exact);
  assert.equal(inspectCell.disabled, false);
  assert.equal(inspectEligibility.disabled, false);
  inspectCell.click(); inspectEligibility.click();
  assert.equal(inspectCell.calls, 1);
  assert.equal(inspectEligibility.calls, 1);

  assert.equal(syncRetainedSelectionActions({ structureId: exact.structureId, choices: [exact],
    inspectCell, inspectEligibility }), exact, 'a matching filter retains both actions');
  assert.equal(syncRetainedSelectionActions({ structureId: '', choices: [], inspectCell, inspectEligibility }), null);
  assert.equal(inspectCell.disabled, true);
  assert.equal(inspectEligibility.disabled, true);
  inspectCell.click(); inspectEligibility.click();
  assert.equal(inspectCell.calls, 1, 'cleared structure cannot trigger cell inspection');
  assert.equal(inspectEligibility.calls, 1, 'cleared structure cannot trigger eligibility inspection');

  assert.equal(syncRetainedSelectionActions({ structureId: exact.structureId,
    choices: [{ structureId: 'jarvis:fixture:JVASP-104:structure' }], inspectCell, inspectEligibility }), null,
  'a stale source ID cannot target a different record');
  assert.equal(inspectCell.disabled, true);
  assert.equal(inspectEligibility.disabled, true);
});
