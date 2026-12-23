import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { finishChainBWorkbench } from './chain-b-workbench-cleanup.mjs';

// Fixed first-party containment controls. No provider, browser or solver is started.
const parent = process.env.RUNNER_TEMP;
assert.ok(parent);
const state = () => ({ browserExitObserved:false, groupSignal:null, serverClosed:false, tempRemoved:false });
const primary = Error('BUILD_MANIFEST');
const temp = mkdtempSync(join(parent, 'genuine-chain-b-')), cleanup = state();
await assert.rejects(async () => {
  try { throw primary; }
  finally { await finishChainBWorkbench({temp, runnerTemp:parent, cleanup, serverStarted:false}, primary); }
}, error => error === primary);
assert.equal(cleanup.tempRemoved, true); assert.equal(existsSync(temp), false);
const outer = mkdtempSync(join(parent, 'chain-b-cleanup-control-'));
const nested = mkdtempSync(join(outer, 'genuine-chain-b-')), failed = state();
try {
  await assert.rejects(async () => {
    try { throw primary; }
    finally { await finishChainBWorkbench({temp:nested, runnerTemp:parent, cleanup:failed, serverStarted:false}, primary); }
  }, error => error === primary);
  assert.equal(failed.failed, true); assert.equal(existsSync(nested), true);
  await assert.rejects(() => finishChainBWorkbench({temp:nested, runnerTemp:parent, cleanup:state(), serverStarted:false}),
    /TEMP_CONTAINMENT/);
} finally {
  await finishChainBWorkbench({temp:nested, runnerTemp:outer, cleanup:state(), serverStarted:false});
  rmdirSync(outer);
}
