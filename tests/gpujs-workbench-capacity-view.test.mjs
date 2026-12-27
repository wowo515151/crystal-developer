import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gpuJsWorkbenchCapacityView } from '../apps/web/owned-workbench/gpujs-workbench-view.mjs';

test('workbench reports held capacity and blocks a replacement until actual retirement', () => {
  const held = gpuJsWorkbenchCapacityView({ running: 1, queued: 1, closed: false,
    capacity: 1, available: 0, held: 1, stopRequested: 1 }, 1);
  assert.equal(held.runDisabled, true);
  assert.match(held.text, /Degraded capacity: 0 of 1 slots usable/);
  assert.match(held.text, /1 slot held after stop request/);
  assert.match(held.text, /1 queued/);

  const retired = gpuJsWorkbenchCapacityView({ running: 0, queued: 0, closed: false,
    capacity: 1, available: 1, held: 0, stopRequested: 0 }, 0);
  assert.equal(retired.runDisabled, false);
  assert.equal(retired.text, 'Capacity: 1 of 1 slots usable.');
});
