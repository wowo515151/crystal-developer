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
// Check the maintained browser fixture as text. Never evaluate the study or worker here.
const read = name => readFileSync(name, 'utf8');
const page = read('apps/web/sdk-r1-browser/main.ts');
const registry = JSON.parse(read('packages/contracts/registry.json'));
const manifest = JSON.parse(read('packages/contracts/generated/manifest.json'));
const baseline = manifest.registrySnapshot;
assert.equal(registry.protocolVersion, baseline.protocolVersion);
const profiles = JSON.parse(read('apps/headless/src/sdk-profiles.json'));
const native = read('apps/headless/src/r1-native.ts');
const worker = read('apps/headless/src/r1-runtime.worker.ts');

function verifyStudy(browser, runner, enabled) {
  assert.ok(browser.length <= 65536);
  const phases = [...browser.matchAll(/^\s*probePhase = '([A-Z_]+)';/gm)].map(match => match[1]);
  const required = ['ENVIRONMENT', 'SETUP', 'POSITIVE', 'STOP', 'RECOVERY'];
  assert.deepEqual(phases, required, 'browser lifecycle');
  const routes = [...runner.matchAll(/^\s*case '([A-Z_]+)': phase = '([A-Z_]+)'; break;/gm)];
  assert.deepEqual(routes.map(match => match.slice(1)), required.map(name => [name, name]), 'browser failure routing');
  assert.ok(browser.includes('return { passed: false, phase: probePhase }'));
  assert.ok(runner.includes('const result = await page.evaluate(async () => window.sdkR1Probe.run());'));
  assert.ok(runner.includes('assert.equal(result.workers, 3); assert.equal(result.terminated, 3);'));
  assert.ok(browser.includes("check(stopped.state === 'cancelled' && stopped.runtime?.stats.hardStop && stopped.runtime.stats.workerTerminated);"));
  assert.ok(browser.includes('check(stopped.artifacts.length === 0);'));
  assert.ok(browser.includes("check(await positive('run:browser-r1-recovered') === first && terminated === workers);"));
  assert.ok(browser.includes('new Worker(new URL(\'../../headless/src/r1-runtime.worker.ts\', import.meta.url)'));
  assert.ok(worker.includes('startRuntimeWorker(r1Contracts);'));

  // One catalogue open, one search, two temperatures with two calls apiece, one output.
  const methods = [...browser.matchAll(/await ctx\.([A-Za-z]+\.[A-Za-z]+)\(/g)].map(match => match[1]);
  assert.deepEqual(methods, ['catalog.open', 'materials.search', 'properties.select', 'results.page', 'output.json']);
  assert.ok(browser.includes('for (const temperatureK of [500, 600])'));
  assert.ok(browser.includes('check(result.runtime.bridge?.issued === 7 && result.artifacts.length === 1);'));
  for (const name of methods) {
    assert.ok(enabled.includes(name), name + ' missing from R1');
    const records = registry.methods.filter(row => row.name === name);
    assert.equal(records.length, 1, name);
    const contract = records[0], frozen = baseline.methods.find(row => row.name === name);
    assert.deepEqual([contract.surface, contract.parameterStyle, contract.contractStatus, contract.execution],
      ['sdk', 'tuple', 'defined', 'async'], name);
    for (const field of ['surface', 'parameterStyle', 'execution', 'contractStatus', 'requestSchema', 'responseSchema']) {
      assert.equal(contract[field], frozen[field], name + ' ' + field);
    }
    const validator = contract.requestSchema.split(':').at(-1);
    assert.ok(native.includes("add('" + name + "', validators.validate" + validator + ","), name + ' native validator');
  }
  return { browserPhases: phases.length, studyMethods: methods.length, expectedWorkerCount: 3 };
}

const study = verifyStudy(page, driver, profiles.r1);
for (const [browser, runner, enabled] of [
  [page.replace("probePhase = 'RECOVERY'", "probePhase = 'STOP'"), driver, profiles.r1],
  [page, driver.replace("case 'STOP':", "case 'SETUP':"), profiles.r1],
  [page, driver.replace('result.terminated, 3', 'result.terminated, 2'), profiles.r1],
  [page.replace('stopped.artifacts.length === 0', 'stopped.artifacts.length <= 1'), driver, profiles.r1],
  [page.replace('=== first && terminated', '!== first && terminated'), driver, profiles.r1],
  [page, driver, profiles.r1.filter(name => name !== 'properties.select')],
]) assert.throws(() => verifyStudy(browser, runner, enabled));
console.log(JSON.stringify({ ...proof, ...study }));
