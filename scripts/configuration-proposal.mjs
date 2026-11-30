import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { snapshotManifests } from './bootstrap-policy.mjs';
import { assertHostedEnvironment } from './acquisition.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const fullSHA = /^[a-f0-9]{40}$/;
const officialRepository = /^actions\/[a-z][a-z0-9-]*$/;

export function selectNode24(index, current) {
  assert.match(current, /^24\.\d+\.\d+$/);
  assert.ok(Array.isArray(index), 'official Node index must be an array');
  const candidates = index.filter(item => /^v24\.\d+\.\d+$/.test(item.version));
  assert.ok(candidates.length, 'Node24 stable release metadata missing');
  candidates.sort((a, b) => {
    const left = a.version.slice(1).split('.').map(Number);
    const right = b.version.slice(1).split('.').map(Number);
    for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return right[i] - left[i];
    return 0;
  });
  const latest = candidates[0];
  assert.match(latest.npm, /^\d+\.\d+\.\d+$/, 'bundled npm identity missing');
  assert.match(latest.date, /^\d{4}-\d{2}-\d{2}$/);
  return { sourceURL: 'https://nodejs.org/dist/index.json', currentVersion: current,
    availableVersion: latest.version.slice(1), bundledNpm: latest.npm, releaseDate: latest.date,
    lts: latest.lts ?? false, policy: 'same-24-major metadata only; compatibility and package/workflow edits require separate review' };
}
export function actionRefURL(repository, tag) {
  assert.match(repository, officialRepository, 'only tracked official Actions repositories are permitted');
  assert.match(tag, /^v\d+(?:\.\d+){0,2}$/, 'invalid tracked action tag');
  return 'https://api.github.com/repos/' + repository + '/git/ref/tags/' + encodeURIComponent(tag);
}
export function configurationOutcome(node, npm, actions) {
  return node.availableVersion === node.currentVersion && node.bundledNpm === npm &&
    actions.every(item => item.availableCommit === item.currentCommit) ? 'no-op' : 'candidate-configuration-changes';
}
export function assertConfigurationArtifactNames(names) {
  assert.deepEqual([...names].sort(), ['configuration-proposal.json'], 'configuration artifact allows only its trusted metadata JSON');
}
async function metadata(url, requestLog) {
  const parsed = new URL(url);
  assert.equal(parsed.protocol, 'https:');
  const github = parsed.hostname === 'api.github.com' && /^\/repos\/actions\//.test(parsed.pathname);
  const node = parsed.href === 'https://nodejs.org/dist/index.json';
  assert.ok(github || node, 'nonofficial configuration metadata URL');
  assert.equal(parsed.username + parsed.password + parsed.port + parsed.search + parsed.hash, '');
  const started = Date.now();
  const headers = { Accept: 'application/json' };
  if (github && process.env.GITHUB_TOKEN) headers.Authorization = 'Bearer ' + process.env.GITHUB_TOKEN;
  const response = await fetch(url, { headers, redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(30_000) });
  assert.equal(response.status, 200, 'official configuration metadata unavailable: ' + parsed.pathname);
  assert.ok(Number(response.headers.get('content-length') ?? 0) <= 2 * 1024 * 1024, 'configuration response exceeds budget');
  const chunks = [];
  let bytes = 0;
  const reader = response.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.length;
    if (bytes > 2 * 1024 * 1024) { await reader.cancel(); throw new Error('configuration response exceeds budget'); }
    chunks.push(value);
  }
  const body = Buffer.concat(chunks);
  requestLog.push({ url, status: response.status, bytes, sha256: hash(body), elapsedMs: Date.now() - started });
  return JSON.parse(body.toString('utf8'));
}
async function commitForRef(repository, object, requestLog) {
  let current = object;
  for (let depth = 0; depth < 4; depth++) {
    assert.match(current?.sha, fullSHA, 'official ref lacks full commit/tag identity');
    if (current.type === 'commit') return current.sha;
    assert.equal(current.type, 'tag', 'unsupported ref object');
    const tag = await metadata('https://api.github.com/repos/' + repository + '/git/tags/' + current.sha, requestLog);
    current = tag.object;
  }
  throw new Error('annotated tag depth limit');
}
async function main() {
  assertHostedEnvironment();
  assert.equal(process.version, 'v24.22.3', 'configuration metadata lane uses the currently trusted Node pin');
  const started = Date.now();
  const requests = [];
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
  const pinBytes = readFileSync('policy/action-pins.json');
  const pins = JSON.parse(pinBytes);
  assert.equal(pins.strategy, 'full-commit-sha');
  const sourceManifestHashes = snapshotManifests(process.cwd());
  const npm = manifest.packageManager.match(/^npm@(\d+\.\d+\.\d+)$/)?.[1];
  assert.ok(npm, 'current exact npm identity missing');
  const node = selectNode24(await metadata('https://nodejs.org/dist/index.json', requests), manifest.engines.node);
  const actions = [];
  for (const pin of pins.actions) {
    assert.match(pin.commit, fullSHA);
    const refURL = actionRefURL(pin.repository, pin.tag);
    const ref = await metadata(refURL, requests);
    assert.equal(ref.ref, 'refs/tags/' + pin.tag, 'official response names a different tracked tag');
    const availableCommit = await commitForRef(pin.repository, ref.object, requests);
    const nested = [];
    for (const child of pin.transitiveActions ?? []) {
      assert.match(child.repository, officialRepository);
      assert.match(child.commit, fullSHA);
      const object = await metadata('https://api.github.com/repos/' + child.repository + '/git/commits/' + child.commit, requests);
      assert.equal(object.sha, child.commit, 'reviewed nested action commit is not present in its recorded official repository');
      nested.push({ repository: child.repository, currentCommit: child.commit, verifiedCommitExists: true,
        relationship: availableCommit === pin.commit ? 'retained-from-current-reviewed-parent-pin' : 'candidate-parent-relationship-requires-manual-source-audit' });
    }
    actions.push({ repository: pin.repository, trackedTag: pin.tag, refURL, currentCommit: pin.commit,
      availableCommit, changed: availableCommit !== pin.commit, nestedCurrentPins: nested,
      adoption: availableCommit === pin.commit ? 'no action change proposed' : 'full source/runtime/transitive inventory and affected conformance required before updating the workflow' });
  }
  assert.deepEqual(snapshotManifests(process.cwd()), sourceManifestHashes, 'configuration source manifests changed');
  assert.equal(hash(readFileSync('policy/action-pins.json')), hash(pinBytes), 'action inventory changed during metadata retrieval');
  const report = {
    schema: 1, kind: 'trusted-configuration-metadata-proposal', state: 'produced-not-adopted',
    outcome: configurationOutcome(node, npm, actions), node, currentBundledNpm: npm, actions,
    sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
    workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
    sourceManifestHashes, actionInventorySHA256: hash(pinBytes),
    runner: { label: 'ubuntu-24.04', imageOS: process.env.ImageOS, imageVersion: process.env.ImageVersion, architecture: process.arch },
    execution: { node: process.version, npmCommands: false, projectDependencyImports: false, actionSourceDownloads: false },
    startedAt: new Date(started).toISOString(), finishedAt: new Date().toISOString(), elapsedMs: Date.now() - started,
    requests,
    reviewRequired: 'separate trusted run/artifact digest validation; canonical manifests/action inventory; manual candidate source/transitive audit; toolchain/compiler/runtime/browser tests before any adoption. No workflow/action-lock/publisher instructions are emitted.'
  };
  const directory = 'configuration-proposal-evidence';
  assert.ok(!existsSync(directory), 'configuration artifact directory must start absent');
  mkdirSync(directory);
  const names = ['configuration-proposal.json'];
  assertConfigurationArtifactNames(names);
  writeFileSync(path.join(directory, names[0]), JSON.stringify(report, null, 2) + '\n');
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
