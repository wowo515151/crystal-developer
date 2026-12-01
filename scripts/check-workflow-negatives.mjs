import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions, validateLock, validateManifest } from './bootstrap-policy.mjs';
import { assertReleaseBinding, assertPublisherArtifact } from './release-binding.mjs';
import { releaseFixture, rebuildFixture, publisherFixture, releaseNegativeCases, publisherNegativeCases } from '../tests/workflow-negatives/release-fixtures.mjs';
assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'CD-021', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY, sourceRef: process.env.GITHUB_REF,
  sourceCommit: process.env.GITHUB_SHA, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  checks: [], intendedBoundaries: ['actual workflow-readiness preinstall lock validation', 'native root extension guard', 'trusted release/artifact binding before publisher/deployment use'],
  limitations: ['Release/artifact adversarial bytes are explicit synthetic fixtures, not a live GitHub event-policy test.', 'Actual unsafe-ref workflow dispatch/skipped jobs and no deployment change require a separate authenticated GitHub receipt.', 'No dependency hooks run in this check; the accepted actual hosted strict-hook fixture is referenced by immutable evidence.'] };
const save = () => { mkdirSync('workflow-negative-evidence', { recursive: true }); const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024); writeFileSync('workflow-negative-evidence/report.json', text); };
const check = (name, boundary, action) => { const details = action(); report.checks.push({ name, boundary, state: 'passed', ...(details ?? {}) }); save(); };
const read = name => JSON.parse(readFileSync(name, 'utf8'));
const scratch = path.resolve('.workflow-negative-fixtures-' + randomUUID()); mkdirSync(scratch);
function directory(name) { const result = path.join(scratch, name); mkdirSync(result); return result; }
function denied(action, pattern) { assert.throws(action, pattern); }
try {
  save();
  const manifest = validateManifest(read('package.json')), lock = read('package-lock.json'); validateLock(lock, manifest);
  check('current-release-binding-positive-control', 'trusted-data-only-binding', () => { const value = releaseFixture(); assertReleaseBinding(value, value.expected); const artifact = publisherFixture(); assertPublisherArtifact(artifact.metadata, artifact.expected); });
  for (const [name, mutate, resign, error] of releaseNegativeCases) check(name, 'shared-release-binding-validator', () => {
    const fixture = releaseFixture(); mutate(fixture); if (resign) rebuildFixture(fixture); denied(() => assertReleaseBinding(fixture, fixture.expected), error);
  });
  for (const [name, mutate, error] of publisherNegativeCases) check(name, 'shared-publisher-artifact-validator', () => {
    const fixture = publisherFixture(); mutate(fixture.metadata); denied(() => assertPublisherArtifact(fixture.metadata, fixture.expected), error);
  });
  check('lock-manifest-mismatch-real-preinstall-entrypoint', 'workflow-readiness-before-npm-ci', () => {
    const cwd = directory('lock-mismatch'), changed = structuredClone(lock), name = Object.keys(manifest.dependencies)[0];
    changed.packages[''].dependencies[name] = '0.0.0';
    writeFileSync(path.join(cwd, 'package.json'), JSON.stringify(manifest)); writeFileSync(path.join(cwd, 'package-lock.json'), JSON.stringify(changed));
    const result = spawnSync(process.execPath, [path.resolve('scripts/workflow-readiness.mjs'), 'preinstall'], { cwd, encoding: 'utf8', timeout: 30000 });
    assert.notEqual(result.status, 0); assert.match(result.stderr, /lock root differs from package manifest/);
    assert.ok(!existsSync(path.join(cwd, 'node_modules')), 'preflight installed dependencies unexpectedly');
    return { exitCode: result.status, nodeModulesAbsent: true, npmCiInvoked: false, diagnostic: 'lock root differs from package manifest' };
  });
  check('locked-direct-version-mismatch', 'same-validateLock-preinstall-function', () => { const changed = structuredClone(lock), name = Object.keys(manifest.dependencies)[0]; changed.packages['node_modules/' + name].version = '0.0.0'; denied(() => validateLock(changed, manifest), /locked direct version differs/); });
  check('root-extension-absence-positive-control', 'native-root-extension-guard', () => assertNoRootExtensions(directory('empty'), {}));
  for (const filename of ['.npm-extension.mjs', '.npm-extension.cjs', '.npm-extension.js']) check('extension-file-denied-' + filename.slice(1), 'native-root-extension-guard-before-npm', () => {
    const cwd = directory(filename.slice(1)); writeFileSync(path.join(cwd, filename), 'throw new Error("must remain inert")'); denied(() => assertNoRootExtensions(cwd, {}), /extension/i);
  });
  for (const key of ['NPM_CONFIG_EXTENSION_FILE', 'npm_config_extension_file']) check('extension-env-denied-' + key, 'native-root-extension-guard-before-npm', () => denied(() => assertNoRootExtensions(directory(key), { [key]: 'untrusted.mjs' }), /extension/i));
  check('extension-project-config-denied', 'native-root-extension-guard-before-npm', () => { const cwd = directory('npmrc'); writeFileSync(path.join(cwd, '.npmrc'), 'extension-file=untrusted.mjs\n'); denied(() => assertNoRootExtensions(cwd, {}), /extension/i); });
  check('accepted-hosted-unreviewed-hook-denial-reference', 'actual-pinned-npm-strict-allow-scripts-evidence', () => {
    const bytes = readFileSync('docs/verification/acquisition-20261130.json'), receipt = JSON.parse(bytes);
    assert.equal(receipt.state, 'succeeded'); assert.equal(receipt.runId, 46531216114); assert.equal(receipt.artifactId, 15432291577);
    assert.equal(receipt.sourceCommit, '9ea57b8b8a55777caa6ebd7f5f8cff891652fce1'); assert.equal(receipt.archiveSHA256, 'b1433e34732f49bc184f5faa550867cca88f369309ba0ea00fb451d7c26e64fd');
    assert.equal(receipt.tools.npm, manifest.engines.npm); assert.equal(receipt.strictHookFixture.denied, true); assert.equal(receipt.strictHookFixture.markerAbsent, true);
    const attempt = receipt.attempts.find(value => value.label === 'fixture-strict-denial'); assert.ok(attempt); assert.match(attempt.diagnosticTail, /ESTRICTALLOWSCRIPTS/);
    return { evidence: { path: 'docs/verification/acquisition-20261130.json', sha256: sha(bytes), runId: String(receipt.runId), sourceCommit: receipt.sourceCommit, artifactId: String(receipt.artifactId), archiveSHA256: receipt.archiveSHA256, markerAbsent: true, reusedAcceptedEvidence: true,
      note: 'Historical unsupported ignore-extension warnings are not security enforcement evidence; the actual strict-hook rejection and native extension guard are separate.' } };
  });
  report.unsafeRef = { state: 'pending-live-authenticated-dispatch', required: 'Unique non-default branch at exact accepted trusted commit; dispatch gated release; all build/deploy/verify jobs skipped; no new deployment.' };
  report.state = 'passed-local-boundaries-awaiting-live-unsafe-ref'; save();
} catch (error) { report.state = 'failed'; report.error = { name: error.name, message: error.message, stack: String(error.stack).slice(0, 16000) }; save(); throw error; }
