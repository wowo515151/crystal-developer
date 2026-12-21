import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNoRootExtensions, snapshotManifests, validateManifest, validateLock } from './bootstrap-policy.mjs';
import { assertHostedEnvironment } from './acquisition.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const output = 'dependency-proposal-evidence';
const json = filename => JSON.parse(readFileSync(filename, 'utf8'));
const exact = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export function assertPublisherFiles(names) {
  assert.deepEqual([...names].sort(), ['package-lock.json', 'proposal.json'],
    'publisher payload must contain exactly the allowlisted inert JSON files');
}
export function assertManifestsUnchanged(before, after) {
  assert.deepEqual(after, before, 'source manifests differ from the proposal base');
}
export function assertProposalEnvelope(files, expected) {
  assertPublisherFiles(Object.keys(files));
  const proposal = JSON.parse(files['proposal.json']);
  const candidate = typeof files['package-lock.json'] === 'string' ? Buffer.from(files['package-lock.json']) : files['package-lock.json'];
  assert.equal(digest(candidate), proposal.candidateLockSHA256, 'candidate lock hash differs');
  assert.ok(expected.manifestHashes && typeof expected.manifestHashes['package.json'] === 'string', 'canonical root manifest hash required');
  assertManifestsUnchanged(expected.manifestHashes, proposal.sourceManifestHashes);
  for (const key of ['sourceRepository', 'sourceCommit', 'sourceRef', 'workflowRunId', 'workflowRunAttempt']) {
    assert.ok(typeof expected.identity?.[key] === 'string' && expected.identity[key].length > 0, 'trusted source identity required: ' + key);
    assert.equal(proposal[key], expected.identity[key], 'proposal source identity differs: ' + key);
  }
  return proposal;
}
export function validateDirectMetadata(name, value) {
  assert.equal(value.name, name, 'registry metadata has a different package identity');
  assert.match(value.version, exact, 'metadata does not identify an exact version');
  const url = new URL(value.dist?.tarball);
  assert.equal(url.protocol, 'https:');
  assert.equal(url.hostname, 'registry.npmjs.org');
  assert.equal(url.username + url.password + url.port + url.search + url.hash, '');
  assert.match(value.dist.integrity, /^sha512-[A-Za-z0-9+/]+={0,2}$/);
  const decoded = Buffer.from(value.dist.integrity.slice(7), 'base64');
  assert.ok(decoded.length === 64 && decoded.toString('base64') === value.dist.integrity.slice(7), 'metadata integrity is not canonical SHA-512');
  return {
    name, availableVersion: value.version, resolved: url.href, integrity: value.dist.integrity,
    license: typeof value.license === 'string' ? value.license : 'UNKNOWN_REQUIRES_REVIEW',
    engines: { node: value.engines?.node ?? null, npm: value.engines?.npm ?? null },
    hasInstallScripts: ['preinstall', 'install', 'postinstall', 'prepare'].some(key => Object.hasOwn(value.scripts ?? {}, key)),
    deprecated: typeof value.deprecated === 'string' ? value.deprecated : null
  };
}
export function changesBetween(before, after) {
  // Compare complete lock entries, including dependency/peer/engine metadata.
  // Keep the evidence summary small without hiding changes outside its fields.
  const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
  const same = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
  const changes = [];
  for (const location of [...new Set([...Object.keys(before.packages), ...Object.keys(after.packages)])].sort()) {
    const summarize = entry => entry ? Object.fromEntries(['version', 'resolved', 'integrity', 'license', 'hasInstallScript', 'link'].filter(key => Object.hasOwn(entry, key)).map(key => [key, entry[key]])) : null;
    const oldEntry = before.packages[location], newEntry = after.packages[location];
    if (same(oldEntry, newEntry)) continue;
    const previous = summarize(oldEntry), proposed = summarize(newEntry);
    const changedFields = [...new Set([...Object.keys(oldEntry ?? {}), ...Object.keys(newEntry ?? {})])].sort()
      .filter(key => !same(oldEntry?.[key], newEntry?.[key]));
    changes.push({ location, previous, proposed, changedFields });
  }
  return changes;
}
function command(program, args, attempts) {
  assertNoRootExtensions(process.cwd());
  const started = Date.now();
  const result = spawnSync(program, args, { encoding: 'utf8', timeout: 8 * 60 * 1000, maxBuffer: 16 * 1024 * 1024 });
  attempts.push({ command: [program, ...args], startedAt: new Date(started).toISOString(), elapsedMs: Date.now() - started,
    exitCode: result.status, stdoutSHA256: digest(result.stdout ?? ''), stderrSHA256: digest(result.stderr ?? ''),
    diagnosticTail: ((result.stdout ?? '') + '\n' + (result.stderr ?? '')).slice(-4000) });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  assert.equal(result.status, 0, program + ' command failed');
  return result.stdout;
}
async function directMetadata(manifest) {
  const dependencies = { ...manifest.dependencies, ...manifest.devDependencies, ...manifest.optionalDependencies };
  const observations = [];
  for (const [name, currentVersion] of Object.entries(dependencies).sort(([a], [b]) => a.localeCompare(b))) {
    try {
      const metadataURL = 'https://registry.npmjs.org/' + encodeURIComponent(name) + '/latest';
      const response = await fetch(metadataURL, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(15_000) });
      assert.equal(response.status, 200, 'registry metadata unavailable');
      const contentLength = Number(response.headers.get('content-length') ?? 0);
      assert.ok(contentLength <= 2 * 1024 * 1024, 'metadata body exceeds budget');
      const reader = response.body.getReader();
      const chunks = [];
      let bytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.length;
        if (bytes > 2 * 1024 * 1024) { await reader.cancel(); throw new Error('metadata body exceeds budget'); }
        chunks.push(value);
      }
      const metadata = validateDirectMetadata(name, JSON.parse(Buffer.concat(chunks).toString('utf8')));
      observations.push({ state: 'observed', metadataURL, currentVersion, ...metadata,
        differsFromPinnedVersion: metadata.availableVersion !== currentVersion,
        adoption: 'review-only; direct declaration unchanged; compiler pair requires demonstrated parity' });
    } catch (error) {
      observations.push({ name, currentVersion, state: 'unavailable', error: error.message, adoption: 'no inference or automatic change' });
    }
  }
  return observations;
}
async function main() {
  assertHostedEnvironment();
  assertNoRootExtensions(process.cwd());
  assert.equal(process.version, 'v24.22.3');
  assert.ok(!existsSync('node_modules'), 'lock proposal must not start with an installed tree');
  const started = Date.now();
  const attempts = [];
  assert.equal(command('npm', ['--version'], attempts).trim(), '11.19.1');
  command('git', ['ls-files', '--error-unmatch', 'package-lock.json'], attempts);
  assert.equal(command('git', ['diff', '--name-only'], attempts).trim(), '', 'proposal base has tracked edits');
  const manifest = validateManifest(json('package.json'));
  const sourceManifestHashes = snapshotManifests(process.cwd());
  const originalBytes = readFileSync('package-lock.json');
  const original = JSON.parse(originalBytes);
  validateLock(original, manifest);

  command('npm', ['update', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], attempts);
  assertNoRootExtensions(process.cwd());
  assertManifestsUnchanged(sourceManifestHashes, snapshotManifests(process.cwd()));
  assert.ok(!existsSync('node_modules'), 'lock-only resolution installed a dependency tree');
  const changedPaths = command('git', ['diff', '--name-only', '-z'], attempts).split('\0').filter(Boolean);
  assert.ok(changedPaths.every(name => name === 'package-lock.json'), 'installer changed a path outside the lock allowlist');
  const candidateBytes = readFileSync('package-lock.json');
  assert.ok(candidateBytes.length <= 16 * 1024 * 1024, 'candidate lock exceeds text budget');
  const candidate = JSON.parse(candidateBytes);
  const inventory = validateLock(candidate, manifest);
  const changes = changesBetween(original, candidate);
  const metadata = await directMetadata(manifest);
  assertManifestsUnchanged(sourceManifestHashes, snapshotManifests(process.cwd()));
  const proposal = {
    schema: 1, kind: 'transitive-lock-proposal', state: 'produced-not-adopted', outcome: changes.length ? 'candidate-changes' : digest(originalBytes) === digest(candidateBytes) ? 'no-op' : 'lock-encoding-changed',
    sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
    workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
    runner: { label: 'ubuntu-24.04', imageOS: process.env.ImageOS, imageVersion: process.env.ImageVersion, architecture: process.arch },
    tools: { node: process.version, npm: '11.19.1' },
    startedAt: new Date(started).toISOString(), finishedAt: new Date().toISOString(), elapsedMs: Date.now() - started,
    sourceManifestHashes, originalLockSHA256: digest(originalBytes), candidateLockSHA256: digest(candidateBytes),
    policy: { rootVersions: 'unchanged-exact-pins', acquisition: 'lock-only-hooks-disabled-no-import-or-build',
      rootExtensions: 'first-party-absence-guard', publication: 'inert-allowlisted-files-only-no-push-PR-comment-or-merge' },
    changes, inventory, directMetadata: metadata, attempts,
    reviewRequired: {
      artifactIdentity: 'controller must verify repository/ref/commit/run/attempt and archive digest against trusted GitHub metadata',
      manifests: 'must match the exact canonical source checkout',
      candidate: 'review resolved identities, newly introduced scripts, all license/notices and affected conformance evidence',
      directUpdates: 'metadata only, including TypeScript latest; never automatically alter the proven compiler pair',
      actions: 'separate trusted full-SHA configuration/source review; no Actions code or generated lock is npm proposal output'
    }
  };
  assert.ok(!existsSync(output), 'proposal output directory must start absent');
  mkdirSync(output);
  writeFileSync(path.join(output, 'package-lock.json'), candidateBytes);
  writeFileSync(path.join(output, 'proposal.json'), JSON.stringify(proposal, null, 2) + '\n');
  const names = readdirSync(output);
  assertPublisherFiles(names);
  for (const name of names) {
    const stat = lstatSync(path.join(output, name));
    assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1, 'publisher output must be ordinary unlinked files');
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
