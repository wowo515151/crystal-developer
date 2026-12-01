import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { staticInventory } from './hosted-browser.mjs';
import { assertR1ReleaseEvidence } from './assert-r1-release.mjs';
assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
const sha = value => createHash('sha256').update(value).digest('hex');
const read = name => JSON.parse(readFileSync(name, 'utf8'));
const sorted = files => [...files].sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
const report = read('release-evidence/report.json');
try {
  const release = read('dist/release.json'), inventory = read('dist/asset-inventory.json'), browser = read('vertical-evidence/report.json');
  const source = release.source;
  assert.equal(source.repository, process.env.GITHUB_REPOSITORY); assert.equal(source.commit, process.env.GITHUB_SHA);
  assert.equal(source.workflowRunId, process.env.GITHUB_RUN_ID); assert.equal(source.workflowRunAttempt, process.env.GITHUB_RUN_ATTEMPT);
  assert.equal(release.base, '/crystal-developer/'); assert.equal(inventory.releaseId, release.releaseId);
  assert.deepEqual(inventory.excluded, ['asset-inventory.json']);
  const actual = staticInventory('dist');
  assert.deepEqual(sorted(actual.filter(item => item.path !== 'asset-inventory.json')), sorted(inventory.files));
  assert.equal(sha(readFileSync('dist/release.json')), report.releaseSHA256);
  assert.equal(sha(readFileSync('dist/asset-inventory.json')), report.inventorySHA256);
  for (const reference of [release.inputs, release.sbom]) {
    const file = path.resolve('dist', reference.path); assert.ok(file.startsWith(path.resolve('dist') + path.sep));
    assert.equal(sha(readFileSync(file)), reference.sha256);
  }
  for (const file of ['help/index.html', 'third-party/notices.json', 'LICENSE.txt']) assert.ok(existsSync(path.join('dist', file)));
  assert.equal(browser.state, 'passed'); assert.equal(browser.artifactMode, 'existing-dist-without-rebuild');
  assert.equal(browser.sourceCommit, source.commit); assert.equal(browser.sourceRepository, source.repository);
  assert.equal(browser.workflowRunId, source.workflowRunId); assert.equal(browser.workflowRunAttempt, source.workflowRunAttempt);
  assert.deepEqual(browser.assets, actual, 'tested inventory differs from packaged artifact');
  assert.deepEqual(browser.typeErrors, []);
  for (const field of ['consoleErrors', 'pageErrors', 'requestFailures', 'externalRequests']) assert.deepEqual(browser[field], []);
  if (release.capabilityScope?.nativeBuild?.r1Enabled === true) {
    report.r1ProductionEvidence = assertR1ReleaseEvidence({ release, inventory,
      inputs: read('dist/' + release.inputs.path), evidence: read('headless-evidence/report.json'),
      releaseSHA256: report.releaseSHA256, inventorySHA256: report.inventorySHA256 });
    report.checks.push({ name: 'exact-production-r1-headless-equivalence-modules-and-cleanup', state: 'passed' });
  }
  const measurements = {};
  for (const mode of ['monaco', 'standalone', 'headless']) {
    const observation = browser.modes[mode]; assert.equal(observation.tutorial.result.state, 'succeeded');
    assert.equal(observation.nativeLog.result.state, 'succeeded');
    assert.equal(observation.recovery.result.state, 'succeeded');
    measurements[mode] = { ...observation.firstUse, stopAcknowledgementMs: observation.cancelled.stopAcknowledgementMs,
      stopUntilEditorReadyMs: observation.cancelled.stopElapsedMs };
    const target = mode === 'monaco' ? 6 * 1024 * 1024 : 3 * 1024 * 1024;
    measurements[mode].targetBytes = target; measurements[mode].withinTarget = observation.firstUse.compressedCodeBytes <= target;
  }
  const unmet = Object.entries(measurements).filter(([, value]) => !value.withinTarget).map(([mode]) => mode);
  if (!release.budget.shell.withinTarget) unmet.push('shell');
  report.measuredFirstUse = measurements; report.unmetInitialByteTargets = unmet;
  if (unmet.length) {
    assert.ok(existsSync('docs/decisions/r0-loading-budget.json'), 'Measured byte target exceeded; investigate imports and record a reviewed budget/architecture decision before release');
    const decision = read('docs/decisions/r0-loading-budget.json');
    assert.match(decision.observedSourceCommit, /^[a-f0-9]{40}$/); assert.match(String(decision.observedRunId), /^[1-9][0-9]*$/);
    assert.equal(decision.lockSHA256, release.inputs.lockSHA256);
    assert.equal(decision.codeInventorySHA256, sha(JSON.stringify(sorted(actual.filter(item => /\.(?:js|css|html|wasm|ttf|woff2?)$/.test(item.path))))));
    assert.ok(typeof decision.reason === 'string' && decision.reason.length > 40);
    assert.ok(unmet.every(mode => Number.isSafeInteger(decision.acceptedMeasurements?.[mode]) &&
      decision.acceptedMeasurements[mode] >= (mode === 'shell' ? release.budget.shell.gzipBytes : measurements[mode].compressedCodeBytes)));
    report.loadingBudgetDecision = decision;
  }
  report.checks.push({ name: 'existing-artifact-browser-and-inventory-identity', state: 'passed' },
    { name: 'observed-first-use-bytes-and-explicit-budget-review', state: 'passed' });
  report.state = 'verified-existing-artifact'; report.verifiedAt = new Date().toISOString();
  writeFileSync('release-evidence/report.json', JSON.stringify(report, null, 2) + '\n');
  if (process.env.GITHUB_OUTPUT) {
    const outputs = { release_id: release.releaseId, release_sha256: report.releaseSHA256,
      inventory_sha256: report.inventorySHA256, lock_sha256: release.inputs.lockSHA256 };
    assert.match(outputs.release_id, /^[A-Za-z0-9_.-]{1,160}$/);
    for (const key of ['release_sha256', 'inventory_sha256', 'lock_sha256']) assert.match(outputs[key], /^[a-f0-9]{64}$/);
    appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(outputs).map(([key, value]) => key + '=' + value).join('\n') + '\n');
  }
  console.log(JSON.stringify({ state: report.state, releaseId: release.releaseId, measuredFirstUse: measurements, files: actual.length }));
} catch (error) {
  report.state = 'failed'; report.error = { message: error.message, stack: String(error.stack).slice(0, 16000) };
  writeFileSync('release-evidence/report.json', JSON.stringify(report, null, 2) + '\n'); throw error;
}
