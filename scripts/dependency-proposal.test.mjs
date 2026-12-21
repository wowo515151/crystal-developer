import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assertPublisherFiles, assertManifestsUnchanged, assertProposalEnvelope, validateDirectMetadata, changesBetween } from './dependency-proposal.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const identity = { sourceRepository: 'owner/project', sourceCommit: 'a'.repeat(40), sourceRef: 'refs/heads/main', workflowRunId: '123', workflowRunAttempt: '1' };

test('publisher rejects extra paths, duplicate names and a different canonical manifest or source identity', () => {
  assertPublisherFiles(['proposal.json', 'package-lock.json']);
  for (const names of [['package-lock.json'], ['package-lock.json', 'proposal.json', 'package.json'], ['package-lock.json', 'proposal.json', '.github/workflows/publish.yml'], ['package-lock.json', 'proposal.json', '../escape'], ['package-lock.json', 'proposal.json', 'proposal.json']]) {
    assert.throws(() => assertPublisherFiles(names), /allowlisted/);
  }
  const manifestHashes = { 'package.json': 'b'.repeat(64) };
  const candidate = '{"lockfileVersion":3}';
  const proposal = { ...identity, sourceManifestHashes: manifestHashes, candidateLockSHA256: hash(candidate) };
  const files = { 'package-lock.json': candidate, 'proposal.json': JSON.stringify(proposal) };
  assertProposalEnvelope(files, { identity, manifestHashes });
  assert.throws(() => assertManifestsUnchanged(manifestHashes, { 'package.json': 'c'.repeat(64) }), /manifests differ/);
  assert.throws(() => assertProposalEnvelope(files, { identity, manifestHashes: { 'package.json': 'c'.repeat(64) } }), /manifests differ/);
  assert.throws(() => assertProposalEnvelope(files, { identity: { ...identity, sourceCommit: 'd'.repeat(40) }, manifestHashes }), /identity differs/);
  assert.throws(() => assertProposalEnvelope(files, { identity: {}, manifestHashes }), /trusted source identity required/);
  assert.throws(() => assertProposalEnvelope({ ...files, 'package-lock.json': candidate + ' ' }, { identity, manifestHashes }), /lock hash differs/);
});

test('direct update metadata must be exact official-registry data with canonical integrity', () => {
  const metadata = { name: 'typescript', version: '7.0.2', license: 'Apache-2.0', dist: { tarball: 'https://registry.npmjs.org/typescript/-/typescript-7.0.2.tgz', integrity: 'sha512-' + Buffer.alloc(64, 1).toString('base64') } };
  const result = validateDirectMetadata('typescript', metadata);
  assert.equal(result.availableVersion, '7.0.2');
  assert.equal(result.license, 'Apache-2.0');
  assert.ok(!Object.hasOwn(result, 'commands'), 'metadata must not return executable commands');
  assert.throws(() => validateDirectMetadata('monaco-editor', metadata), /different package identity/);
  assert.throws(() => validateDirectMetadata('typescript', { ...metadata, version: 'latest' }), /exact version/);
  for (const tarball of ['http://registry.npmjs.org/tool.tgz', 'https://registry.npmjs.org.evil.example/tool.tgz', 'https://user:password@registry.npmjs.org/tool.tgz']) {
    assert.throws(() => validateDirectMetadata('typescript', { ...metadata, dist: { ...metadata.dist, tarball } }));
  }
  assert.throws(() => validateDirectMetadata('typescript', { ...metadata, dist: { ...metadata.dist, integrity: 'sha512-QUJDRA==' } }), /canonical SHA-512/);
});

test('no-op is honest and changed license or hook identity remains visible', () => {
  const before = { packages: { '': {}, 'node_modules/example': { version: '1.0.0', license: 'MIT', hasInstallScript: false } } };
  assert.deepEqual(changesBetween(before, structuredClone(before)), []);
  const after = structuredClone(before);
  after.packages['node_modules/example'].hasInstallScript = true;
  after.packages['node_modules/example'].license = 'UNKNOWN';
  const changes = changesBetween(before, after);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].proposed.hasInstallScript, true);
  assert.equal(changes[0].proposed.license, 'UNKNOWN');
});

test('dependency graph and root metadata changes cannot be reported as no-op', () => {
  const before = { packages: { '': { dependencies: { a: '1', b: '2' } },
    'node_modules/a': { version: '1.0.0', peerDependencies: { b: '2' }, engines: { node: '>=18' } } } };
  const after = structuredClone(before);
  after.packages[''].dependencies = { b: '2', a: '1' };
  assert.deepEqual(changesBetween(before, after), []);
  after.packages[''].dependencies.a = '2';
  after.packages['node_modules/a'].peerDependencies.b = '3';
  after.packages['node_modules/a'].engines.node = '>=20';
  assert.deepEqual(changesBetween(before, after).map(({ location, changedFields }) => ({ location, changedFields })), [
    { location: '', changedFields: ['dependencies'] },
    { location: 'node_modules/a', changedFields: ['engines', 'peerDependencies'] }
  ]);
});

test('proposal workflow has manual trusted read-only authority and exactly two inert artifact paths', () => {
  const workflow = readFileSync(new URL('../.github/workflows/dependency-proposal.yml', import.meta.url), 'utf8');
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /github\.event_name == 'workflow_dispatch'/);
  assert.match(workflow, /github\.ref == format\('refs\/heads\/\{0\}', github\.event\.repository\.default_branch\)/);
  assert.match(workflow, /vars\.HOSTED_EXECUTION_AUTHORIZED == 'true'/);
  assert.match(workflow, /contents: read/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /package-manager-cache: false/);
  assert.match(workflow, /NPM_CONFIG_IGNORE_SCRIPTS: 'true'/);
  assert.match(workflow, /dependency-proposal-evidence\/package-lock.json\s+dependency-proposal-evidence\/proposal.json/);
  assert.doesNotMatch(workflow, /(?:contents|pages|id-token|actions|pull-requests): write|self-hosted|secrets\.|--ignore-extension|NPM_CONFIG_IGNORE_EXTENSION|pull_request_target|workflow_run:/);
  for (const [, pin] of workflow.matchAll(/uses: [^\s]+@([^\s]+)/g)) assert.match(pin, /^[a-f0-9]{40}$/);
});
