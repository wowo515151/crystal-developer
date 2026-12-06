import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  DOMPURIFY_DERIVED_WRAPPER, DOMPURIFY_LOCK, MONACO_RELEASE_WORKFLOWS, MONACO_VENDOR_PATH,
  assertDerivedMonacoBundle, assertMonacoLicenseNotice, assertMonacoReleaseEnvironment,
  isMonacoReleaseWorkflow, monacoDerivationNotice, validateMonacoPatchEvidence
} from './monaco-dompurify-release.mjs';

const sha = 'a'.repeat(64);
function env(workflow = MONACO_RELEASE_WORKFLOWS[0]) {
  return {
    GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Linux',
    HOSTED_EXECUTION_AUTHORIZED: 'true', GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REPOSITORY: 'wowo515151/crystal-developer', GITHUB_DEFAULT_BRANCH: 'main',
    GITHUB_REF: 'refs/heads/main', GITHUB_SHA: 'b'.repeat(40),
    GITHUB_RUN_ID: '47640000001', GITHUB_RUN_ATTEMPT: '2',
    GITHUB_WORKFLOW_REF: `wowo515151/crystal-developer/${workflow}@refs/heads/main`
  };
}
function patchFixture(environment = env()) {
  const wrapper = DOMPURIFY_DERIVED_WRAPPER;
  const lock = { packages: {
    'node_modules/monaco-editor': { version: '0.58.0', integrity: 'sha512-monaco' },
    'node_modules/dompurify': { version: '3.5.1', resolved: DOMPURIFY_LOCK.resolved,
      integrity: DOMPURIFY_LOCK.integrity, license: DOMPURIFY_LOCK.license }
  } };
  const report = {
    kind: 'monaco-dompurify-derived-patch', state: 'patched-hosted-install-not-yet-browser-verified',
    source: { repository: environment.GITHUB_REPOSITORY, checkoutCommit: environment.GITHUB_SHA,
      workflowRunId: environment.GITHUB_RUN_ID, workflowRunAttempt: environment.GITHUB_RUN_ATTEMPT,
      event: 'workflow_dispatch', workflowRef: environment.GITHUB_WORKFLOW_REF,
      defaultBranch: environment.GITHUB_DEFAULT_BRANCH, runner: 'github-hosted ubuntu-24.04' },
    monaco: { version: '0.58.0', registryIntegrity: 'sha512-monaco', vendorPath: MONACO_VENDOR_PATH,
      importEdge: 'node_modules/monaco-editor/esm/vs/base/browser/domSanitize.js',
      originalVendor: { version: '3.4.17', sha256: sha },
      derivedVendor: { bytes: Buffer.byteLength(wrapper), defaultExportReexport: true, sha256: 'f'.repeat(64) } },
    dompurify: { version: '3.5.1', resolved: DOMPURIFY_LOCK.resolved, integrity: DOMPURIFY_LOCK.integrity,
      license: DOMPURIFY_LOCK.license, packageRoot: 'node_modules/dompurify',
      sourceCommit: DOMPURIFY_LOCK.sourceCommit,
      officialEsm: { path: 'node_modules/dompurify/dist/purify.es.mjs', bytes: DOMPURIFY_LOCK.esmBytes, sha256: DOMPURIFY_LOCK.esmSHA256,
        officialReleaseAssetSHA256: DOMPURIFY_LOCK.esmSHA256 },
      retainedLicenseFiles: [{ name: 'LICENSE', sha256: sha }] }
  };
  return { environment, lock, report, wrapper: Buffer.from(wrapper) };
}
function bundleFixture(provenance) {
  return { kind: 'production-release-module-inventory', chunks: [{ lane: 'main', file: 'assets/editor.js',
    codeSHA256: sha, writtenFiles: [{ path: 'assets/editor.js', sha256: sha, bytes: 400 }], modules: [
      { path: provenance.derivation.modulePath, packageLocation: 'node_modules/monaco-editor' },
      { path: `${provenance.replacement.packageRoot}/dist/purify.es.mjs`, packageLocation: provenance.replacement.packageRoot, packageName: 'dompurify' }
    ] }] };
}

test('only exact default-branch Pages workflow identities qualify', () => {
  for (const workflow of MONACO_RELEASE_WORKFLOWS) {
    const value = env(workflow);
    assert.equal(isMonacoReleaseWorkflow(value), true);
    assert.equal(assertMonacoReleaseEnvironment(value, value.GITHUB_SHA), true);
  }
  const wrongWorkflow = env('.github/workflows/reference-browser.yml');
  assert.equal(isMonacoReleaseWorkflow(wrongWorkflow), false);
  assert.throws(() => assertMonacoReleaseEnvironment(wrongWorkflow, wrongWorkflow.GITHUB_SHA));
  const nonManual = env(); nonManual.GITHUB_EVENT_NAME = 'push';
  assert.throws(() => assertMonacoReleaseEnvironment(nonManual, nonManual.GITHUB_SHA));
  const movedCheckout = env();
  assert.throws(() => assertMonacoReleaseEnvironment(movedCheckout, 'c'.repeat(40)));
});

test('patch report must bind source, shim bytes, scoped package lock and official ESM pin', () => {
  const fixture = patchFixture();
  fixture.report.monaco.derivedVendor.sha256 = createHash('sha256').update(fixture.wrapper).digest('hex');
  const provenance = validateMonacoPatchEvidence({ report: fixture.report, env: fixture.environment,
    lock: fixture.lock, patchedBytes: fixture.wrapper });
  assert.equal(provenance.replacement.version, '3.5.1');
  assert.equal(provenance.project.workflowRunId, fixture.environment.GITHUB_RUN_ID);
  assert.equal(provenance.project.workflowRunAttempt, fixture.environment.GITHUB_RUN_ATTEMPT);
  assert.equal(provenance.derivation.originalVendorVersion, '3.4.17');
  fixture.report.source.workflowRef = env('.github/workflows/reference-browser.yml').GITHUB_WORKFLOW_REF;
  assert.throws(() => validateMonacoPatchEvidence({ report: fixture.report, env: fixture.environment,
    lock: fixture.lock, patchedBytes: fixture.wrapper }));
  fixture.report.source.workflowRef = fixture.environment.GITHUB_WORKFLOW_REF;
  fixture.report.source.workflowRunId = '47640000002';
  assert.throws(() => validateMonacoPatchEvidence({ report: fixture.report, env: fixture.environment,
    lock: fixture.lock, patchedBytes: fixture.wrapper }), error => error?.code === 'ERR_ASSERTION');
});

test('final module inventory binds the fixed package and only the derived Monaco vendor path', () => {
  const fixture = patchFixture();
  fixture.report.monaco.derivedVendor.sha256 = createHash('sha256').update(fixture.wrapper).digest('hex');
  const provenance = validateMonacoPatchEvidence({ report: fixture.report, env: fixture.environment,
    lock: fixture.lock, patchedBytes: fixture.wrapper });
  const inventory = bundleFixture(provenance);
  const proof = assertDerivedMonacoBundle(inventory, provenance);
  assert.equal(proof.replacement.version, '3.5.1');
  inventory.chunks[0].modules.push({ path: 'node_modules/monaco-editor/esm/vs/base/browser/dompurify/original.js',
    packageLocation: 'node_modules/monaco-editor' });
  assert.throws(() => assertDerivedMonacoBundle(inventory, provenance));
});

test('published derivation notice links retained Monaco and DOMPurify license texts', () => {
  const fixture = patchFixture();
  fixture.report.monaco.derivedVendor.sha256 = createHash('sha256').update(fixture.wrapper).digest('hex');
  const provenance = validateMonacoPatchEvidence({ report: fixture.report, env: fixture.environment,
    lock: fixture.lock, patchedBytes: fixture.wrapper });
  const license = { path: 'third-party/licenses/component/license.txt', bytes: 200, sha256: sha };
  const components = [
    { name: 'dompurify', version: '3.5.1', packageLocation: 'node_modules/dompurify', role: 'observed-browser-bundle',
      declaredLicense: DOMPURIFY_LOCK.license, licenseTextStatus: 'retained', licenses: [license] },
    { name: 'monaco-editor', version: '0.58.0', packageLocation: 'node_modules/monaco-editor', role: 'observed-browser-bundle',
      declaredLicense: 'MIT', licenseTextStatus: 'retained', licenses: [license] }
  ];
  const proof = assertDerivedMonacoBundle(bundleFixture(provenance), provenance);
  const licensed = assertMonacoLicenseNotice(components, provenance);
  const notice = monacoDerivationNotice(provenance, proof, licensed);
  assert.equal(notice.version, '0.58.0+dompurify.3.5.1');
  assert.equal(notice.replacement.retainedLicenseTexts[0].path, license.path);
  assert.equal(notice.parent.retainedLicenseTexts[0].path, license.path);
});
