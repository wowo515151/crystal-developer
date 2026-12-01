import { createHash } from 'node:crypto';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const encode = value => Buffer.from(JSON.stringify(value));
/** Explicit synthetic metadata fixtures; no fetched artifact or live GitHub policy claim. */
export function releaseFixture() {
  const source = { repository: 'fixture-owner/fixture-repo', ref: 'refs/heads/main', commit: 'a'.repeat(40), workflowRunId: '1234', workflowRunAttempt: '2' };
  const toolchain = { node: 'v24.22.3', npm: '11.19.1', vite: '8.4.0', typescript: '5.9.3', monaco: '0.58.0', quickjs: '0.32.0', quickjsVariant: '0.32.0' };
  const release = { schema: 1, releaseId: 'synthetic-release', source, base: '/fixture-repo/', inputs: { lockSHA256: 'b'.repeat(64) }, toolchain,
    compiler: { typescript: toolchain.typescript, monaco: toolchain.monaco }, runtime: { quickjs: toolchain.quickjs, variant: '@jitl/quickjs-wasmfile-release-sync@' + toolchain.quickjsVariant } };
  const releaseBytes = encode(release), inventory = { schema: 1, releaseId: release.releaseId, source, excluded: ['asset-inventory.json'], files: [{ path: 'release.json', bytes: releaseBytes.length, sha256: sha(releaseBytes) }] };
  const inventoryBytes = encode(inventory);
  const expected = { repository: source.repository, ref: source.ref, commit: source.commit, runId: source.workflowRunId, attempt: source.workflowRunAttempt,
    base: release.base, releaseId: release.releaseId, lockSHA256: release.inputs.lockSHA256, releaseSHA256: sha(releaseBytes), inventorySHA256: sha(inventoryBytes), toolchain };
  return { release, inventory, releaseBytes, inventoryBytes, expected };
}
/** Re-sign only synthetic bytes to isolate inner identity checks from the outer digest check. */
export function rebuildFixture(fixture) {
  fixture.releaseBytes = encode(fixture.release);
  fixture.expected.releaseSHA256 = sha(fixture.releaseBytes);
  const releaseFile = fixture.inventory.files.find(file => file.path === 'release.json');
  if (releaseFile) { releaseFile.sha256 = fixture.expected.releaseSHA256; releaseFile.bytes = fixture.releaseBytes.length; }
  fixture.inventoryBytes = encode(fixture.inventory); fixture.expected.inventorySHA256 = sha(fixture.inventoryBytes); return fixture;
}
export function publisherFixture() {
  const fixture = releaseFixture(), expected = { ...fixture.expected, artifactId: '9876', artifactSHA256: 'c'.repeat(64), workflowPath: '.github/workflows/release.yml' };
  const metadata = { artifactId: expected.artifactId, artifactSHA256: expected.artifactSHA256, source: { ...fixture.release.source }, workflowPath: expected.workflowPath,
    event: 'workflow_dispatch', status: 'completed', conclusion: 'success', expired: false, archiveBytes: 12345 };
  return { metadata, expected };
}
export const releaseNegativeCases = [
  ['wrong-release-digest', fixture => { fixture.releaseBytes = Buffer.from('{}'); }, false, /release digest/],
  ['wrong-inventory-digest', fixture => { fixture.inventoryBytes = Buffer.from('{}'); }, false, /inventory digest/],
  ['wrong-repository', fixture => { fixture.release.source.repository = 'other-owner/fixture-repo'; }, true, /repository/],
  ['wrong-source-commit', fixture => { fixture.release.source.commit = 'd'.repeat(40); }, true, /commit/],
  ['wrong-build-run', fixture => { fixture.release.source.workflowRunId = '1235'; }, true, /run/],
  ['wrong-build-attempt', fixture => { fixture.release.source.workflowRunAttempt = '3'; }, true, /attempt/],
  ['wrong-source-ref', fixture => { fixture.release.source.ref = 'refs/heads/unsafe'; }, true, /ref/],
  ['wrong-deployed-version', fixture => { fixture.release.releaseId = 'old-release'; }, true, /identity/],
  ['wrong-base', fixture => { fixture.release.base = '/'; }, true, /base/],
  ['different-lock', fixture => { fixture.release.inputs.lockSHA256 = 'e'.repeat(64); }, true, /lock/],
  ['wrong-toolchain-version', fixture => { fixture.release.toolchain = { ...fixture.release.toolchain, typescript: '7.0.2' }; }, true, /toolchain/],
  ['wrong-public-compiler-version', fixture => { fixture.release.compiler.typescript = '7.0.2'; }, true, /compiler/],
  ['wrong-runtime-variant', fixture => { fixture.release.runtime.variant = 'unreviewed-variant'; }, true, /variant/],
  ['wrong-inventory-source', fixture => { fixture.inventory.source = { ...fixture.inventory.source, commit: 'd'.repeat(40) }; }, true, /commit/],
  ['duplicate-inventory-path', fixture => { fixture.inventory.files.push({ ...fixture.inventory.files[0] }); }, true, /duplicate/],
  ['unsafe-publisher-path', fixture => { fixture.inventory.files.push({ path: '../workflow.yml', bytes: 1, sha256: 'f'.repeat(64) }); }, true, /unsafe/],
  ['dependency-tree-in-artifact', fixture => { fixture.inventory.files.push({ path: 'node_modules/pkg/index.js', bytes: 1, sha256: 'f'.repeat(64) }); }, true, /unsafe/],
  ['extra-inventory-exclusion', fixture => { fixture.inventory.excluded.push('index.html'); }, true, /exclusion/],
];
export const publisherNegativeCases = [
  ['wrong-artifact-id', value => { value.artifactId = '9877'; }, /artifact id/],
  ['wrong-artifact-digest', value => { value.artifactSHA256 = 'd'.repeat(64); }, /artifact digest/],
  ['wrong-artifact-run', value => { value.source.workflowRunId = '1235'; }, /run/],
  ['wrong-artifact-repository', value => { value.source.repository = 'fork/fixture-repo'; }, /repository/],
  ['unsafe-artifact-ref', value => { value.source.ref = 'refs/heads/unsafe'; }, /ref/],
  ['wrong-artifact-workflow', value => { value.workflowPath = '.github/workflows/untrusted.yml'; }, /workflow/],
  ['pull-request-artifact', value => { value.event = 'pull_request'; }, /event/],
  ['failed-artifact-run', value => { value.conclusion = 'failure'; }, /unsuccessful/],
  ['incomplete-artifact-run', value => { value.status = 'in_progress'; }, /incomplete/],
  ['expired-artifact', value => { value.expired = true; }, /expired/],
];
