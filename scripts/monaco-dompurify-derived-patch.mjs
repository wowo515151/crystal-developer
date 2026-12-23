import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assertNoRootExtensions, validateLock, validateManifest } from './bootstrap-policy.mjs';
import { DOMPURIFY_DERIVED_WRAPPER, MONACO_RELEASE_WORKFLOWS } from './monaco-dompurify-release.mjs';
import { isPublicProfileVerification } from './public-profile-verification-identity.mjs';

const sourceRepo = 'wowo515151/crystal-developer';
const approvedWorkflows = ['.github/workflows/monaco-dompurify-derived-patch.yml', ...MONACO_RELEASE_WORKFLOWS];
const monaco = {
  name: 'monaco-editor', version: '0.58.0',
  resolved: 'https://registry.npmjs.org/monaco-editor/-/monaco-editor-0.58.0.tgz',
  integrity: 'sha512-Lj5hlfT4zdM5GSG9VxTHslWnwibGBvO6d9Mq/+9zmb1CkTZnib4+uAZUKl1zg+tMHRgY2OGax6hHKZNBtldR1g=='
};
const purify = {
  name: 'dompurify', version: '3.5.1', license: '(MPL-2.0 OR Apache-2.0)',
  integrity: 'sha512-9fRTM0QJhaSDzR2y4Ym59AW3J3wvNIsQrFQmDilCsExEA/Daks2t5UXh75tE38PB7v8S2/3+JP1UT89Zo9YvEg==',
  resolved: 'https://registry.npmjs.org/dompurify/-/dompurify-3.5.1.tgz',
  gitHead: '64db587148c15e3c7be227f360e0c6d2f139e536',
  esm: 'dist/purify.es.mjs',
  esmSHA256: '28fc777156fb3fcd565e6cd6521743b8928191517ea795c8a86913bfd1c8b8d7'
};
const monacoTarget = 'node_modules/monaco-editor/esm/vs/base/browser/dompurify/dompurify.js';
const monacoSanitizer = 'node_modules/monaco-editor/esm/vs/base/browser/domSanitize.js';
const output = 'dompurify-derived-patch-evidence/report.json';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const json = filename => {
  const stat = lstatSync(filename);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 2 * 1024 * 1024, 'bounded ordinary JSON file required');
  return JSON.parse(readFileSync(filename, 'utf8'));
};
function ordinaryFile(filename, maxBytes) {
  const stat = lstatSync(filename);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1, 'target must be an ordinary unlinked file');
  assert.ok(stat.size > 0 && stat.size <= maxBytes, 'file size outside reviewed bounds');
  return readFileSync(filename);
}
function assertOrdinaryPath(root, filename, expectFile = false) {
  const relative = path.relative(root, filename);
  assert.ok(relative && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), 'path must be confined');
  let current = root;
  for (const [index, part] of relative.split(path.sep).entries()) {
    current = path.join(current, part);
    const stat = lstatSync(current);
    assert.ok(!stat.isSymbolicLink(), 'symlink in reviewed installed tree');
    const final = index === relative.split(path.sep).length - 1;
    if (final && expectFile) assert.ok(stat.isFile(), 'expected ordinary file');
    else assert.ok(stat.isDirectory(), 'expected ordinary directory');
  }
}
function assertHosted() {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(process.env.RUNNER_OS, 'Linux');
  assert.equal(process.env.HOSTED_EXECUTION_AUTHORIZED, 'true');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(process.env.GITHUB_REPOSITORY, sourceRepo);
  assert.ok(process.env.GITHUB_DEFAULT_BRANCH && process.env.GITHUB_REF === `refs/heads/${process.env.GITHUB_DEFAULT_BRANCH}`,
    'exact default branch required');
  const approvedWorkflowRefs = approvedWorkflows.map(workflow =>
    `${sourceRepo}/${workflow}@refs/heads/${process.env.GITHUB_DEFAULT_BRANCH}`);
  assert.ok(approvedWorkflowRefs.includes(process.env.GITHUB_WORKFLOW_REF) || isPublicProfileVerification(process.env),
    'only the exact standalone or approved Pages release workflow refs may patch the installed tree');
  assert.ok(/^[0-9a-f]{40}$/i.test(process.env.GITHUB_SHA ?? ''), 'exact checkout commit required');
  const checkout = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', timeout: 15_000 });
  assert.equal(checkout.status, 0);
  assert.equal(checkout.stdout.trim(), process.env.GITHUB_SHA, 'checkout SHA differs from the workflow project SHA');
  assert.match(process.env.GITHUB_RUN_ID ?? '', /^[1-9][0-9]{0,18}$/, 'workflow run ID required');
  assert.match(process.env.GITHUB_RUN_ATTEMPT ?? '', /^[1-9][0-9]{0,8}$/, 'workflow run attempt required');
  assert.equal(process.version, 'v24.22.3');
  assertNoRootExtensions(process.cwd());
}
function expectedPackage(lock, location, expected) {
  const entry = lock.packages[location];
  assert.ok(entry, 'pinned package lock entry missing: ' + location);
  assert.equal(entry.version, expected.version);
  assert.equal(entry.resolved, expected.resolved);
  assert.equal(entry.integrity, expected.integrity);
  if (expected.license) assert.equal(entry.license, expected.license);
  return entry;
}
function findPackageRoot(fromDirectory, packageName) {
  let current = path.resolve(fromDirectory);
  const root = path.resolve(process.cwd());
  while (current.startsWith(root + path.sep) || current === root) {
    const candidate = path.join(current, 'node_modules', packageName);
    if (existsSync(candidate)) {
      const stat = lstatSync(candidate);
      assert.ok(stat.isDirectory() && !stat.isSymbolicLink(), 'resolved package directory must be ordinary');
      return candidate;
    }
    if (current === root) break;
    current = path.dirname(current);
  }
  throw new Error('LOCKED_PACKAGE_NOT_FOUND');
}
function licenseInventory(packageRoot) {
  const result = [];
  for (const name of ['LICENSE', 'LICENSE-MPL', 'LICENSE-APACHE', 'NOTICE']) {
    const filename = path.join(packageRoot, name);
    if (!existsSync(filename)) continue;
    const bytes = ordinaryFile(filename, 1024 * 1024);
    result.push({ name, bytes: bytes.length, sha256: sha256(bytes) });
  }
  assert.ok(result.length > 0, 'DOMPurify license text missing from installed package');
  return result;
}
function main() {
  assertHosted();
  assert.ok(!existsSync(output), 'evidence output must start absent');
  const manifest = validateManifest(json('package.json'));
  assert.deepEqual(manifest.overrides, { 'monaco-editor': { dompurify: '3.5.1' } },
    'only the reviewed exact Monaco DOMPurify security override is allowed');
  const lock = json('package-lock.json');
  validateLock(lock, manifest);

  const monacoEntry = expectedPackage(lock, 'node_modules/monaco-editor', monaco);
  assert.equal(monacoEntry.license, 'MIT');

  const targetPath = path.resolve(monacoTarget);
  const sourcePath = path.resolve(monacoSanitizer);
  const monacoRoot = path.resolve('node_modules/monaco-editor');
  assert.ok(targetPath.startsWith(monacoRoot + path.sep) && sourcePath.startsWith(monacoRoot + path.sep),
    'Monaco module paths must remain inside the pinned package');
  assertOrdinaryPath(path.resolve('node_modules'), monacoRoot);
  assertOrdinaryPath(monacoRoot, targetPath, true);
  assertOrdinaryPath(monacoRoot, sourcePath, true);
  const before = ordinaryFile(targetPath, 2 * 1024 * 1024);
  const beforeText = before.toString('utf8');
  assert.match(beforeText, /DOMPurify 3\.4\.17/, 'unexpected original vendor version');
  const sanitizerText = ordinaryFile(sourcePath, 2 * 1024 * 1024).toString('utf8');
  assert.match(sanitizerText, /(?:from|import)\s*['"]\.\/dompurify\/dompurify\.js['"]|\.\/dompurify\/dompurify\.js/,
    'pinned Monaco sanitizer no longer imports the reviewed vendor module');

  const packageRoot = findPackageRoot(path.dirname(targetPath), 'dompurify');
  assertOrdinaryPath(path.resolve('node_modules'), packageRoot);
  const packageMetadataPath = path.join(packageRoot, 'package.json');
  const metadata = json(packageMetadataPath);
  assert.equal(metadata.name, purify.name);
  assert.equal(metadata.version, purify.version);
  assert.equal(metadata.license, purify.license);
  assert.equal(metadata.module, './dist/purify.es.mjs');
  assert.equal(metadata.exports?.['.']?.import?.default, './dist/purify.es.mjs');
  const relativePackage = path.relative(process.cwd(), packageRoot).split(path.sep).join('/');
  assert.ok(relativePackage.startsWith('node_modules/'));
  expectedPackage(lock, relativePackage, purify);
  const esmPath = path.join(packageRoot, purify.esm);
  assertOrdinaryPath(packageRoot, esmPath, true);
  const esmBytes = ordinaryFile(esmPath, 4 * 1024 * 1024);
  assert.equal(sha256(esmBytes), purify.esmSHA256, 'fixed ESM bytes differ from the official release asset hash');
  const esmText = esmBytes.toString('utf8');
  assert.ok(/export\s+default\s+/m.test(esmText) || /export\s*\{[^}]*\bas\s+default\b[^}]*\}/m.test(esmText),
    'official ESM must retain default export surface');
  const licenses = licenseInventory(packageRoot);

  // The registry integrity in package-lock.json binds this installed package to
  // the reviewed official tarball; record, but never return, its source bytes.
  const old = { path: monacoTarget, version: '3.4.17', bytes: before.length, sha256: sha256(before) };
  writeFileSync(targetPath, DOMPURIFY_DERIVED_WRAPPER, { flag: 'w' });
  const after = ordinaryFile(targetPath, 4096);
  assert.equal(after.toString('utf8'), DOMPURIFY_DERIVED_WRAPPER, 'derived module wrapper changed during write');

  mkdirSync(path.dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify({
    schema: 1,
    kind: 'monaco-dompurify-derived-patch',
    state: 'patched-hosted-install-not-yet-browser-verified',
    source: {
      repository: process.env.GITHUB_REPOSITORY,
      checkoutCommit: process.env.GITHUB_SHA,
      workflowRunId: process.env.GITHUB_RUN_ID,
      workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
      event: process.env.GITHUB_EVENT_NAME,
      workflowRef: process.env.GITHUB_WORKFLOW_REF,
      defaultBranch: process.env.GITHUB_DEFAULT_BRANCH,
      runner: 'github-hosted ubuntu-24.04',
      node: process.version
    },
    monaco: {
      version: monaco.version,
      registryIntegrity: monaco.integrity,
      vendorPath: monacoTarget,
      importEdge: monacoSanitizer,
      originalVendor: old,
      derivedVendor: { bytes: after.length, sha256: sha256(after), defaultExportReexport: true }
    },
    dompurify: {
      version: purify.version,
      resolved: purify.resolved,
      integrity: purify.integrity,
      sourceCommit: purify.gitHead,
      license: purify.license,
      packageRoot: relativePackage,
      officialEsm: { path: `${relativePackage}/${purify.esm}`, bytes: esmBytes.length, sha256: sha256(esmBytes), defaultExportObserved: true,
        officialReleaseAssetSHA256: purify.esmSHA256 },
      retainedLicenseFiles: licenses,
      lifecycleScripts: Object.keys(metadata.scripts ?? {}).filter(name => ['preinstall', 'install', 'postinstall', 'prepare'].includes(name)),
      acquisitionHooks: 'npm ci uses ignore-scripts=true; package prepare lifecycle is not run'
    },
    limitations: [
      'This step changes only the installed Monaco module used by the ESM build; it does not publish the package or site.',
      'The npm dependency graph and built-browser bytes still require independent reviewed checks.',
      'Release must retain Monaco MIT and DOMPurify license notices and identify the application bundle as a derived Monaco 0.58.0 build with DOMPurify 3.5.1.'
    ]
  }, null, 2) + '\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); }
  catch (error) {
    // Keep CI diagnostics categorical. The runner report must not contain raw
    // upstream source, package content, environment values, or exception text.
    console.error(error?.message === 'LOCKED_PACKAGE_NOT_FOUND' ? 'DOMPURIFY_PATCH_FAILED: LOCKED_PACKAGE_NOT_FOUND' : 'DOMPURIFY_PATCH_FAILED: POLICY_OR_PIN_CHECK');
    process.exitCode = 1;
  }
}
