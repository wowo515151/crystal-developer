import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { isPublicProfileVerification } from './public-profile-verification-identity.mjs';

export const MONACO_RELEASE_WORKFLOWS = Object.freeze([
  '.github/workflows/release.yml',
  '.github/workflows/r0-release.yml',
  '.github/workflows/dataviewer-pages.yml'
]);
export const MONACO_VENDOR_PATH = 'node_modules/monaco-editor/esm/vs/base/browser/dompurify/dompurify.js';
export const MONACO_SANITIZER_PATH = 'node_modules/monaco-editor/esm/vs/base/browser/domSanitize.js';
export const DOMPURIFY_VERSION = '3.5.1';
export const DOMPURIFY_LOCK = Object.freeze({
  resolved: 'https://registry.npmjs.org/dompurify/-/dompurify-3.5.1.tgz',
  integrity: 'sha512-9fRTM0QJhaSDzR2y4Ym59AW3J3wvNIsQrFQmDilCsExEA/Daks2t5UXh75tE38PB7v8S2/3+JP1UT89Zo9YvEg==',
  license: '(MPL-2.0 OR Apache-2.0)',
  sourceCommit: '64db587148c15e3c7be227f360e0c6d2f139e536',
  esmBytes: 89068,
  esmSHA256: '28fc777156fb3fcd565e6cd6521743b8928191517ea795c8a86913bfd1c8b8d7'
});
export const DOMPURIFY_DERIVED_WRAPPER = [
  '// Derived replacement for Monaco Editor 0.58.0 vendor DOMPurify 3.4.17.',
  '// Resolves to the locked official DOMPurify 3.5.1 ESM; retain its license in release notices.',
  "export { default } from 'dompurify';",
  ''
].join('\n');
const sourceRepo = 'wowo515151/crystal-developer';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function isMonacoReleaseWorkflow(env) {
  if (isPublicProfileVerification(env)) return true;
  const ref = env.GITHUB_WORKFLOW_REF;
  if (typeof ref !== 'string') return false;
  return MONACO_RELEASE_WORKFLOWS.some(workflow => ref.startsWith(`${sourceRepo}/${workflow}@`));
}

export function assertMonacoReleaseEnvironment(env, checkoutSha) {
  assert.ok(isMonacoReleaseWorkflow(env), 'workflow is not an allowlisted Pages release');
  assert.equal(env.GITHUB_ACTIONS, 'true');
  assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(env.RUNNER_OS, 'Linux');
  assert.equal(env.HOSTED_EXECUTION_AUTHORIZED, 'true');
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(env.GITHUB_REPOSITORY, sourceRepo);
  assert.match(env.GITHUB_DEFAULT_BRANCH ?? '', /^[A-Za-z0-9._/-]{1,100}$/);
  assert.equal(env.GITHUB_REF, `refs/heads/${env.GITHUB_DEFAULT_BRANCH}`);
  const allowedRefs = MONACO_RELEASE_WORKFLOWS.map(workflow =>
    `${sourceRepo}/${workflow}@refs/heads/${env.GITHUB_DEFAULT_BRANCH}`);
  assert.ok(allowedRefs.includes(env.GITHUB_WORKFLOW_REF) || isPublicProfileVerification(env), 'exact workflow file and default branch required');
  assert.match(env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/);
  assert.equal(checkoutSha, env.GITHUB_SHA, 'checkout and workflow project SHA differ');
  return true;
}

export function validateMonacoPatchEvidence({ report, env, lock, patchedBytes }) {
  assert.equal(report?.kind, 'monaco-dompurify-derived-patch');
  assert.equal(report?.state, 'patched-hosted-install-not-yet-browser-verified');
  assert.equal(report.source?.repository, sourceRepo);
  assert.equal(report.source?.checkoutCommit, env.GITHUB_SHA);
  assert.match(env.GITHUB_RUN_ID ?? '', /^[1-9][0-9]{0,18}$/);
  assert.match(env.GITHUB_RUN_ATTEMPT ?? '', /^[1-9][0-9]{0,8}$/);
  assert.equal(report.source?.workflowRunId, env.GITHUB_RUN_ID);
  assert.equal(report.source?.workflowRunAttempt, env.GITHUB_RUN_ATTEMPT);
  assert.equal(report.source?.event, 'workflow_dispatch');
  assert.equal(report.source?.workflowRef, env.GITHUB_WORKFLOW_REF);
  assert.equal(report.source?.defaultBranch, env.GITHUB_DEFAULT_BRANCH);
  assert.equal(report.source?.runner, 'github-hosted ubuntu-24.04');
  assert.equal(report.monaco?.version, '0.58.0');
  assert.equal(lock.packages['node_modules/monaco-editor']?.version, '0.58.0');
  assert.equal(report.monaco?.registryIntegrity, lock.packages['node_modules/monaco-editor']?.integrity);
  assert.equal(report.monaco?.vendorPath, MONACO_VENDOR_PATH);
  assert.equal(report.monaco?.importEdge, MONACO_SANITIZER_PATH);
  assert.equal(report.monaco?.originalVendor?.version, '3.4.17');
  assert.match(report.monaco?.originalVendor?.sha256 ?? '', /^[a-f0-9]{64}$/);
  assert.equal(report.monaco?.derivedVendor?.defaultExportReexport, true);
  assert.equal(report.monaco?.derivedVendor?.bytes, patchedBytes.length);
  assert.equal(sha256(patchedBytes), report.monaco.derivedVendor.sha256);
  assert.equal(patchedBytes.toString('utf8'), DOMPURIFY_DERIVED_WRAPPER);

  const purify = report.dompurify;
  assert.equal(purify?.version, DOMPURIFY_VERSION);
  assert.equal(purify?.resolved, DOMPURIFY_LOCK.resolved);
  assert.equal(purify?.integrity, DOMPURIFY_LOCK.integrity);
  assert.equal(purify?.license, DOMPURIFY_LOCK.license);
  assert.equal(purify?.sourceCommit, DOMPURIFY_LOCK.sourceCommit);
  assert.equal(purify?.officialEsm?.bytes, DOMPURIFY_LOCK.esmBytes);
  assert.equal(purify?.officialEsm?.sha256, DOMPURIFY_LOCK.esmSHA256);
  assert.equal(purify?.officialEsm?.officialReleaseAssetSHA256, DOMPURIFY_LOCK.esmSHA256);
  assert.ok(typeof purify.packageRoot === 'string' && /^node_modules\/(?:[^/]+\/)*dompurify$/.test(purify.packageRoot));
  assert.ok(!purify.packageRoot.split('/').some(part => part === '.' || part === '..'));
  assert.equal(purify.officialEsm.path, `${purify.packageRoot}/dist/purify.es.mjs`);
  const lockEntry = lock.packages[purify.packageRoot];
  assert.ok(lockEntry, 'locked DOMPurify package path missing');
  assert.equal(lockEntry.version, DOMPURIFY_VERSION);
  assert.equal(lockEntry.resolved, DOMPURIFY_LOCK.resolved);
  assert.equal(lockEntry.integrity, DOMPURIFY_LOCK.integrity);
  assert.equal(lockEntry.license, DOMPURIFY_LOCK.license);
  assert.ok(Array.isArray(purify.retainedLicenseFiles) && purify.retainedLicenseFiles.length > 0);
  for (const item of purify.retainedLicenseFiles) assert.match(item.sha256, /^[a-f0-9]{64}$/);

  return {
    state: 'derived-monaco-input-verified',
    project: { repository: sourceRepo, commit: env.GITHUB_SHA, workflowRunId: env.GITHUB_RUN_ID,
      workflowRunAttempt: env.GITHUB_RUN_ATTEMPT, workflowRef: env.GITHUB_WORKFLOW_REF },
    parent: { name: 'monaco-editor', version: '0.58.0', registryIntegrity: report.monaco.registryIntegrity },
    replacement: { name: 'dompurify', version: DOMPURIFY_VERSION, packageRoot: purify.packageRoot,
      resolved: purify.resolved, integrity: purify.integrity, license: purify.license,
      officialEsm: purify.officialEsm.path, officialEsmSHA256: DOMPURIFY_LOCK.esmSHA256,
      retainedLicenseFiles: purify.retainedLicenseFiles },
    derivation: { modulePath: MONACO_VENDOR_PATH, importEdge: MONACO_SANITIZER_PATH,
      originalVendorVersion: '3.4.17', originalVendorSHA256: report.monaco.originalVendor.sha256,
      derivedShimSHA256: report.monaco.derivedVendor.sha256,
      method: 'Exact checked-in build step replaced the pinned Monaco vendor module with its default re-export to locked official DOMPurify 3.5.1 before bundling.' }
  };
}

export function assertDerivedMonacoBundle(moduleInventory, provenance) {
  assert.equal(moduleInventory?.kind, 'production-release-module-inventory');
  const chunks = moduleInventory.chunks ?? [];
  const moduleEntries = chunks.flatMap(chunk => (chunk.modules ?? []).map(module => ({ chunk, module })));
  const embeddedVendorEntries = moduleEntries.filter(({ module }) =>
    module.path?.startsWith('node_modules/monaco-editor/esm/vs/base/browser/dompurify/'));
  const shimEntries = moduleEntries.filter(({ module }) => module.path === provenance.derivation.modulePath &&
    module.packageLocation === 'node_modules/monaco-editor');
  const replacementPath = `${provenance.replacement.packageRoot}/dist/purify.es.mjs`;
  const replacementEntries = moduleEntries.filter(({ module }) => module.path === replacementPath &&
    module.packageLocation === provenance.replacement.packageRoot && module.packageName === 'dompurify');
  assert.ok(shimEntries.some(entry => entry.chunk.lane === 'main'), 'derived Monaco shim absent from main browser bundle');
  assert.ok(embeddedVendorEntries.length > 0 && embeddedVendorEntries.every(({ module }) =>
    module.path === provenance.derivation.modulePath), 'unexpected original Monaco sanitizer module in browser bundle');
  assert.ok(replacementEntries.some(entry => entry.chunk.lane === 'main'), 'fixed DOMPurify ESM absent from main browser bundle');
  const compact = entries => entries.map(({ chunk }) => ({ lane: chunk.lane, file: chunk.file,
    codeSHA256: chunk.codeSHA256, writtenFiles: chunk.writtenFiles })).filter((value, index, all) =>
    all.findIndex(item => item.lane === value.lane && item.file === value.file) === index);
  return { shim: { path: provenance.derivation.modulePath, sha256: provenance.derivation.derivedShimSHA256, chunks: compact(shimEntries) },
    replacement: { path: replacementPath, packageLocation: provenance.replacement.packageRoot,
      version: provenance.replacement.version, chunks: compact(replacementEntries) },
    originalVendor: { version: provenance.derivation.originalVendorVersion, sha256: provenance.derivation.originalVendorSHA256,
      status: 'replaced-before-bundling' } };
}

export function assertMonacoLicenseNotice(components, provenance) {
  const component = components.find(item => item.name === 'dompurify' && item.version === DOMPURIFY_VERSION &&
    item.packageLocation === provenance.replacement.packageRoot);
  const monaco = components.find(item => item.name === 'monaco-editor' && item.version === provenance.parent.version &&
    item.packageLocation === 'node_modules/monaco-editor');
  assert.ok(component, 'fixed DOMPurify component missing from component inventory');
  assert.equal(component.role, 'observed-browser-bundle');
  assert.equal(component.declaredLicense, DOMPURIFY_LOCK.license);
  assert.equal(component.licenseTextStatus, 'retained');
  assert.ok(component.licenses.length > 0, 'fixed DOMPurify license text was not copied into dist');
  for (const license of component.licenses) {
    assert.ok(license.path.startsWith('third-party/licenses/'));
    assert.match(license.sha256, /^[a-f0-9]{64}$/);
  }
  assert.ok(monaco, 'Monaco component missing from component inventory');
  assert.equal(monaco.role, 'observed-browser-bundle');
  assert.equal(monaco.declaredLicense, 'MIT');
  assert.equal(monaco.licenseTextStatus, 'retained');
  assert.ok(monaco.licenses.length > 0, 'Monaco license text was not copied into dist');
  for (const license of monaco.licenses) {
    assert.ok(license.path.startsWith('third-party/licenses/'));
    assert.match(license.sha256, /^[a-f0-9]{64}$/);
  }
  return { dompurify: component, monaco };
}

export function monacoDerivationNotice(provenance, bundle, licenseComponents) {
  return {
    name: 'Monaco Editor with derived DOMPurify sanitizer',
    version: '0.58.0+dompurify.3.5.1',
    state: 'derived-browser-bundle',
    license: 'Monaco Editor MIT; replacement DOMPurify declares (MPL-2.0 OR Apache-2.0); both packages\' retained license texts are linked below.',
    parent: { ...provenance.parent, declaredLicense: licenseComponents.monaco.declaredLicense,
      retainedLicenseTexts: licenseComponents.monaco.licenses },
    originalVendor: { version: provenance.derivation.originalVendorVersion,
      sha256: provenance.derivation.originalVendorSHA256, status: bundle.originalVendor.status },
    derivedShim: { path: provenance.derivation.modulePath, sha256: provenance.derivation.derivedShimSHA256,
      emittedChunks: bundle.shim.chunks },
    replacement: { ...provenance.replacement, emittedChunks: bundle.replacement.chunks,
      retainedLicenseTexts: licenseComponents.dompurify.licenses },
    method: provenance.derivation.method
  };
}
