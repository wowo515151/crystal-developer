// Static binding check only; no browser, solver or dependency imports.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verifyPhaseBinding } from './verify-hosted-phase-binding.mjs';

assert.equal(process.argv.length, 2);
const driver = readFileSync('scripts/check-sdk-r1-browser.mjs', 'utf8');
const workflow = readFileSync('.github/workflows/sdk-r1-browser.yml', 'utf8');
const verify = (d, w) => verifyPhaseBinding(d, w, 'SDK_R1_BROWSER', 'scripts/check-sdk-r1-browser.mjs');
const proof = verify(driver, workflow);
for (const [d, w] of [
  [driver.replace("let phase = 'BOOTSTRAP'", "let phase = 'BUILD'"), workflow],
  [driver, workflow.replace('SDK_R1_BROWSER_PHASE_PROBE_FAILED', 'SDK_R1_BROWSER_PHASE_OTHER_FAILED')],
  [driver, workflow.replace('steps.exercise.outputs.identities', 'steps.exercise.outputs.other')],
]) assert.throws(() => verify(d, w));
console.log(JSON.stringify(proof));
