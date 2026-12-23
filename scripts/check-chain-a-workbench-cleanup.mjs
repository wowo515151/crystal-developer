import assert from 'node:assert/strict';
import { mkdtempSync, rmdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { finishChainAWorkbench } from './chain-a-workbench-cleanup.mjs';

// Fixed first-party resource controls. No browser, provider, solver or network is started.
const parent = process.env.RUNNER_TEMP;
assert.ok(parent);
const state = () => ({ browserExitObserved: false, groupSignal: null, serverClosed: false, tempRemoved: false });
const temp = mkdtempSync(join(parent, 'chain-a-genuine-')), cleanup = state();
const primary = Error('BUILD_MANIFEST');
await assert.rejects(async () => {
  try { throw primary; }
  finally { await finishChainAWorkbench({ temp, runnerTemp: parent, cleanup, serverStarted: false }, primary); }
}, error => error === primary);
assert.equal(cleanup.tempRemoved, true); assert.equal(existsSync(temp), false);
const outer = mkdtempSync(join(parent, 'chain-a-cleanup-control-'));
const nested = mkdtempSync(join(outer, 'chain-a-genuine-')), failed = state();
try {
  await assert.rejects(async () => {
    try { throw primary; }
    finally { await finishChainAWorkbench({ temp: nested, runnerTemp: parent, cleanup: failed, serverStarted: false }, primary); }
  }, error => error === primary);
  assert.equal(failed.failed, true); assert.equal(existsSync(nested), true);
  await assert.rejects(() => finishChainAWorkbench({ temp: nested, runnerTemp: parent, cleanup: state(), serverStarted: false }),
    /TEMP_CONTAINMENT/);
} finally {
  await finishChainAWorkbench({ temp: nested, runnerTemp: outer, cleanup: state(), serverStarted: false });
  rmdirSync(outer);
}
