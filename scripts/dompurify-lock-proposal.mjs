import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNoRootExtensions, snapshotManifests, validateLock, validateManifest } from './bootstrap-policy.mjs';

const repository = 'wowo515151/crystal-developer';
const expectedOverride = { 'monaco-editor': { dompurify: '3.5.1' } };
const fixed = {
  name: 'dompurify', version: '3.5.1', license: '(MPL-2.0 OR Apache-2.0)',
  resolved: 'https://registry.npmjs.org/dompurify/-/dompurify-3.5.1.tgz',
  integrity: 'sha512-9fRTM0QJhaSDzR2y4Ym59AW3J3wvNIsQrFQmDilCsExEA/Daks2t5UXh75tE38PB7v8S2/3+JP1UT89Zo9YvEg==',
  gitHead: '64db587148c15e3c7be227f360e0c6d2f139e536',
  esmSHA256: '28fc777156fb3fcd565e6cd6521743b8928191517ea795c8a86913bfd1c8b8d7'
};
const work = '.runtime/dompurify-lock-work';
const output = 'dompurify-lock-proposal-evidence';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const json = filename => JSON.parse(readFileSync(filename, 'utf8'));

function hostedGuard() {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(process.env.RUNNER_OS, 'Linux');
  assert.equal(process.env.HOSTED_EXECUTION_AUTHORIZED, 'true');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(process.env.GITHUB_REPOSITORY, repository);
  assert.ok(process.env.GITHUB_DEFAULT_BRANCH && process.env.GITHUB_REF === `refs/heads/${process.env.GITHUB_DEFAULT_BRANCH}`,
    'exact default branch required');
  assert.equal(process.env.GITHUB_WORKFLOW_REF,
    `${repository}/.github/workflows/dompurify-lock-proposal.yml@refs/heads/${process.env.GITHUB_DEFAULT_BRANCH}`,
    'only this approved default-branch workflow ref may create a proposal');
  assert.ok(/^[0-9a-f]{40}$/i.test(process.env.GITHUB_SHA ?? ''), 'exact source commit required');
  const checkout = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', timeout: 15_000 });
  assert.equal(checkout.status, 0);
  assert.equal(checkout.stdout.trim(), process.env.GITHUB_SHA, 'checkout SHA differs from the workflow project SHA');
  assert.equal(process.version, 'v24.22.3');
  assertNoRootExtensions(process.cwd());
  assert.ok(!existsSync('node_modules'), 'proposal must not start from an installed tree');
  assert.ok(!existsSync(work) && !existsSync(output), 'proposal work/evidence paths must start absent');
}

function npm(args, attempts) {
  const started = Date.now();
  const result = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, {
    cwd: path.resolve(work), encoding: 'utf8', timeout: 8 * 60 * 1000, maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, NPM_CONFIG_IGNORE_SCRIPTS: 'true', NPM_CONFIG_AUDIT: 'false', NPM_CONFIG_FUND: 'false' }
  });
  attempts.push({ command: ['npm', ...args], elapsedMs: Date.now() - started, exitCode: result.status,
    stdoutSHA256: digest(result.stdout ?? ''), stderrSHA256: digest(result.stderr ?? '') });
  assert.equal(result.status, 0, 'hosted npm lock-only proposal failed');
  return result.stdout ?? '';
}

async function registryMetadata() {
  const url = 'https://registry.npmjs.org/dompurify/3.5.1';
  const response = await fetch(url, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(15_000) });
  assert.equal(response.status, 200);
  const contentLength = Number(response.headers.get('content-length') ?? 0);
  assert.ok(contentLength <= 2 * 1024 * 1024, 'registry metadata exceeds byte budget');
  const reader = response.body.getReader(), chunks = [];
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.length;
    if (bytes > 2 * 1024 * 1024) { await reader.cancel(); throw new Error('REGISTRY_METADATA_LIMIT'); }
    chunks.push(value);
  }
  const metadataBytes = Buffer.concat(chunks);
  const metadata = JSON.parse(metadataBytes.toString('utf8'));
  assert.equal(metadata.name, fixed.name);
  assert.equal(metadata.version, fixed.version);
  assert.equal(metadata.license, fixed.license);
  assert.equal(metadata.dist?.tarball, fixed.resolved);
  assert.equal(metadata.dist?.integrity, fixed.integrity);
  assert.equal(metadata.gitHead, fixed.gitHead);
  assert.equal(metadata.module, './dist/purify.es.mjs');
  assert.equal(metadata.exports?.['.']?.import?.default, './dist/purify.es.mjs');
  assert.ok(['preinstall', 'install', 'postinstall', 'prepare'].some(name => Object.hasOwn(metadata.scripts ?? {}, name)),
    'the no-lifecycle-hook policy should remain explicit for this package');
  return { url, bytes: metadataBytes.length, sha256: digest(metadataBytes), name: metadata.name, version: metadata.version,
    license: metadata.license, resolved: metadata.dist.tarball, integrity: metadata.dist.integrity,
    sourceCommit: metadata.gitHead, officialEsmSHA256: fixed.esmSHA256,
    esmExport: metadata.exports['.'].import.default, lifecycleScripts: Object.keys(metadata.scripts ?? {})
      .filter(name => ['preinstall', 'install', 'postinstall', 'prepare'].includes(name)) };
}

function summarize(entry) {
  if (!entry) return null;
  return Object.fromEntries(['version', 'resolved', 'integrity', 'license', 'hasInstallScript', 'link']
    .filter(key => Object.hasOwn(entry, key)).map(key => [key, entry[key]]));
}

async function main() {
  hostedGuard();
  const sourceManifest = json('package.json');
  assert.equal(sourceManifest.overrides, undefined, 'canonical manifest must remain unchanged until proposal review');
  const sourceManifestHashes = snapshotManifests(process.cwd());
  const originalLockBytes = readFileSync('package-lock.json');
  const originalLock = JSON.parse(originalLockBytes);
  validateLock(originalLock, validateManifest(sourceManifest));
  const packageManagerVersion = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['--version'], { encoding: 'utf8', timeout: 15_000 });
  assert.equal(packageManagerVersion.status, 0);
  assert.equal(packageManagerVersion.stdout.trim(), '11.19.1');

  const directMetadata = await registryMetadata();
  mkdirSync(work, { recursive: true });
  const candidateManifest = { ...sourceManifest, overrides: expectedOverride };
  writeFileSync(path.join(work, 'package.json'), JSON.stringify(candidateManifest, null, 2) + '\n');
  writeFileSync(path.join(work, 'package-lock.json'), originalLockBytes);
  for (const [relative, expectedHash] of Object.entries(sourceManifestHashes)) {
    if (relative === 'package.json') continue;
    const sourceBytes = readFileSync(relative);
    assert.equal(digest(sourceBytes), expectedHash, 'workspace package manifest changed while preparing isolated lock proposal');
    const destination = path.resolve(work, relative);
    assert.ok(destination.startsWith(path.resolve(work) + path.sep), 'workspace manifest path escaped proposal root');
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, sourceBytes);
  }
  assertNoRootExtensions(path.resolve(work));
  validateManifest(candidateManifest);

  const attempts = [];
  npm(['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], attempts);
  assert.ok(!existsSync(path.join(work, 'node_modules')), 'package-lock-only created an installed dependency tree');
  assert.deepEqual(sourceManifestHashes, snapshotManifests(process.cwd()), 'canonical source manifests changed');
  assert.equal(digest(originalLockBytes), digest(readFileSync('package-lock.json')), 'canonical lock changed');

  const candidateBytes = readFileSync(path.join(work, 'package-lock.json'));
  assert.ok(candidateBytes.length <= 16 * 1024 * 1024, 'candidate lock exceeds text size budget');
  const candidate = JSON.parse(candidateBytes);
  validateLock(candidate, candidateManifest);
  assert.deepEqual(candidate.packages[''].dependencies, originalLock.packages[''].dependencies,
    'direct runtime pins must not change');
  assert.deepEqual(candidate.packages[''].devDependencies, originalLock.packages[''].devDependencies,
    'direct development pins must not change');

  const dompurifyLocations = Object.entries(candidate.packages)
    .filter(([location, entry]) => location.endsWith('/node_modules/dompurify') || location === 'node_modules/dompurify' || entry.name === 'dompurify');
  assert.ok(dompurifyLocations.length > 0, 'candidate has no resolved DOMPurify package');
  for (const [location, entry] of dompurifyLocations) {
    assert.equal(entry.version, fixed.version, 'candidate retains an older DOMPurify installation: ' + location);
    assert.equal(entry.resolved, fixed.resolved);
    assert.equal(entry.integrity, fixed.integrity);
    assert.equal(entry.license, fixed.license);
  }

  const changes = [];
  for (const location of [...new Set([...Object.keys(originalLock.packages), ...Object.keys(candidate.packages)])].sort()) {
    const original = originalLock.packages[location], proposed = candidate.packages[location];
    if (location === '') {
      assert.deepEqual(proposed, original, 'lock proposal changed root package metadata');
      continue;
    }
    if (JSON.stringify(original) === JSON.stringify(proposed)) continue;
    assert.ok(location === 'node_modules/dompurify' || location === 'node_modules/monaco-editor/node_modules/dompurify',
      'lock proposal changed an unrelated package: ' + location);
    const before = summarize(original), after = summarize(proposed);
    changes.push({ location, previous: before, proposed: after });
  }
  assert.ok(changes.length > 0, 'candidate lock did not change the vulnerable Monaco dependency');

  const proposal = {
    schema: 1, kind: 'scoped-monaco-dompurify-lock-proposal', state: 'candidate-not-adopted',
    sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA,
    sourceRef: process.env.GITHUB_REF, sourceWorkflowRef: process.env.GITHUB_WORKFLOW_REF,
    defaultBranch: process.env.GITHUB_DEFAULT_BRANCH,
    workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
    runner: { label: 'ubuntu-24.04', imageOS: process.env.ImageOS, imageVersion: process.env.ImageVersion, architecture: process.arch },
    tools: { node: process.version, npm: '11.19.1' },
    sourceManifestHashes, originalLockSHA256: digest(originalLockBytes), candidateLockSHA256: digest(candidateBytes),
    scopedOverride: expectedOverride, registryMetadata: directMetadata, changes, attempts,
    policy: {
      acquisition: 'npm package-lock-only; lifecycle hooks disabled; no package code installed or executed; no node_modules tree',
      override: 'single exact monaco-editor -> dompurify 3.5.1 allowlist',
      publication: 'two inert JSON files only; no push, PR, comment, merge, or deploy',
      runtime: 'npm lock change is not a browser fix without the separately reviewed Monaco vendor transform'
    },
    reviewRequired: [
      'Verify exact repository/ref/commit/run/attempt and artifact digest against trusted GitHub metadata.',
      'Adopt the exact root manifest override and candidate lock only after reviewing the unique DOMPurify path and integrity.',
      'Then use the separate hosted derived-patch script and browser verification; do not treat lock-only output as runtime remediation.'
    ]
  };
  mkdirSync(output);
  writeFileSync(path.join(output, 'package-lock.json'), candidateBytes);
  writeFileSync(path.join(output, 'proposal.json'), JSON.stringify(proposal, null, 2) + '\n');
  const names = readdirSync(output);
  assert.deepEqual([...names].sort(), ['package-lock.json', 'proposal.json']);
  for (const name of names) {
    const stat = lstatSync(path.join(output, name));
    assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1, 'only ordinary inert JSON files may be returned');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(); }
  catch (error) {
    console.error(error?.message === 'REGISTRY_METADATA_LIMIT' ? 'DOMPURIFY_LOCK_PROPOSAL_FAILED: REGISTRY_METADATA_LIMIT' : 'DOMPURIFY_LOCK_PROPOSAL_FAILED: POLICY_OR_PIN_CHECK');
    process.exitCode = 1;
  }
}
