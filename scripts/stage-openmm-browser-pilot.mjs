import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';

const ROOT = process.cwd();
const WORKFLOW_NAME = 'Private hosted OpenMM LJ browser pilot';
const REPOSITORY = 'wowo515151/crystal-developer';
// The official manifest's assetBase path returned 404 during private run 47641562347.
// This publisher-origin route is only a candidate: no runtime is written or executed until its exact manifest size and SHA-256 pass below.
const MANIFEST_ASSET_BASE = 'https://assets.molarium.org/v1.0.0/';
const ASSET_BASE = 'https://molarium.org/';
const ASSETS = [
  { path: 'openmm/molarium-openmm.js', bytes: 10827, sha256: 'a6eb81f1839ce85fe04e652bfad9bcf5fa5505eebb0ea7ccda47497b739f7e2e', target: 'runtime/molarium-openmm.js' },
  { path: 'openmm/molarium-openmm.wasm', bytes: 905839, sha256: '94e0ec3e81b6d26f52e7e42cfc823e4fcf970ebe428f497aa66db6e64d4bd307', target: 'runtime/molarium-openmm.wasm' },
  { path: 'openmm/OPENMM-LICENSE.txt', bytes: 1101, sha256: '7db02052788ae82c227bf50d6787764734138bc05822723709c6bb69ece8fcd2', target: 'third-party/OPENMM-LICENSE.txt' },
  { path: 'LICENSE', bytes: 11357, sha256: 'c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4', target: 'third-party/Molarium-LICENSE.txt' },
  { path: 'NOTICE', bytes: 110, sha256: '3f70dde8ea08a117f276e4d16c7fa9fe01316eaf9166be3fb7c323d1d0f31f73', target: 'third-party/Molarium-NOTICE.txt' },
  { path: 'THIRD_PARTY_NOTICES.md', bytes: 9381, sha256: '1843639e5947713f7ea379179289be5dee5ae25a663e0233e423c4e289057667', target: 'third-party/Molarium-THIRD_PARTY_NOTICES.md' },
];
const VIEWER_INTEGRITY = 'sha512-GP7Q9w3zLe+MQh9M5uHWGpz8sTp23g9G0f+bCMGCchzy5/4TgjRMY7du+XWYYSNzu9YCJ1jUFJZYIM6ja0/c0Q==';
const PAGE_FILES = ['index.html', 'pilot.css', 'pilot.mjs', 'request-contract.mjs', 'bridge-contract.mjs', 'openmm-worker.mjs'];

function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex'); }

function verifyHostedGate() {
  assertHostedEnvironment();
  assert.equal(process.env.GITHUB_ACTIONS, 'true', 'hosted GitHub Actions runner required');
  assert.equal(process.env.RUNNER_OS, 'Linux', 'standard hosted Linux runner required');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted', 'GitHub-hosted runner required');
  assert.ok(process.env.RUNNER_NAME, 'GitHub-hosted runner identity missing');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch', 'manual workflow_dispatch only');
  assert.equal(process.env.GITHUB_REPOSITORY, REPOSITORY, 'project repository mismatch');
  assert.equal(process.env.GITHUB_WORKFLOW, WORKFLOW_NAME, 'workflow identity mismatch');
  assert.equal(process.env.HOSTED_EXECUTION_AUTHORIZED, 'true', 'hosted execution authorization variable is not true');
  assert.ok(path.isAbsolute(process.env.RUNNER_TEMP || ''), 'runner temp path must be absolute');
  const eventPath = process.env.GITHUB_EVENT_PATH;
  assert.ok(path.isAbsolute(eventPath || ''), 'workflow event path must be absolute');
  const event = JSON.parse(readFileSync(eventPath, 'utf8'));
  const branch = event.repository?.default_branch;
  assert.ok(typeof branch === 'string' && /^[A-Za-z0-9._/-]{1,120}$/u.test(branch), 'default branch metadata missing');
  assert.equal(process.env.GITHUB_REF, `refs/heads/${branch}`, 'workflow must run from the repository default branch');
  assert.equal(process.env.GITHUB_WORKFLOW_REF, `${REPOSITORY}/.github/workflows/openmm-browser-pilot.yml@refs/heads/${branch}`, 'workflow file/ref identity mismatch');
  assert.equal(process.env.EXPECTED_SOURCE_COMMIT, process.env.GITHUB_SHA, 'source commit identity mismatch');
  assert.match(process.env.GITHUB_SHA || '', /^[a-f0-9]{40}$/iu, 'project source SHA must be exactly 40 hexadecimal characters');
  assert.match(process.env.GITHUB_RUN_ID || '', /^\d+$/u, 'workflow run ID must contain digits only');
  assert.match(process.env.GITHUB_RUN_ATTEMPT || '', /^\d+$/u, 'workflow run attempt must contain digits only');
  return { branch, commit: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT };
}

function ordinaryFile(file, cap) {
  const stat = lstatSync(file);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1, 'expected an ordinary single-link file');
  assert.ok(stat.size > 0 && stat.size <= cap, 'file exceeds configured size bound');
  return readFileSync(file);
}

async function fetchPinned(entry) {
  const url = new URL(entry.path, ASSET_BASE);
  assert.equal(url.origin, 'https://molarium.org');
  assert.equal(url.pathname, `/${entry.path}`);
  const response = await fetch(url, { redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(30000) });
  assert.equal(response.status, 200, `${entry.path} HTTP status`);
  const declared = Number(response.headers.get('content-length'));
  assert.ok(!Number.isFinite(declared) || declared <= entry.bytes, `${entry.path} declared size exceeds the pin`);
  const reader = response.body?.getReader();
  assert.ok(reader, `${entry.path} response stream missing`);
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > entry.bytes) { await reader.cancel(); throw new Error(`${entry.path} exceeded its exact size pin`); }
    chunks.push(Buffer.from(value));
  }
  const bytes = Buffer.concat(chunks);
  assert.equal(bytes.length, entry.bytes, `${entry.path} byte count mismatch`);
  assert.equal(sha256(bytes), entry.sha256, `${entry.path} SHA-256 mismatch`);
  return bytes;
}

const identity = verifyHostedGate();
const runnerTemp = path.resolve(process.env.RUNNER_TEMP);
const stageRoot = path.resolve(runnerTemp, `openmm-browser-pilot-${identity.runId}-${identity.attempt}`);
const relativeStage = path.relative(runnerTemp, stageRoot);
assert.ok(relativeStage && !relativeStage.startsWith(`..${path.sep}`) && relativeStage !== '..' && !path.isAbsolute(relativeStage), 'stage path must remain below runner temp');
mkdirSync(stageRoot, { recursive: false, mode: 0o700 });
const site = path.join(stageRoot, 'site');
mkdirSync(site, { recursive: false, mode: 0o700 });

const inventory = [];
const sourceSite = path.join(ROOT, 'solver-pipeline/openmm-runtime/site');
for (const relative of PAGE_FILES) {
  const bytes = ordinaryFile(path.join(sourceSite, relative), 128 * 1024);
  const destination = path.join(site, relative);
  writeFileSync(destination, bytes, { flag: 'wx', mode: 0o600 });
  inventory.push({ path: relative, bytes: bytes.length, sha256: sha256(bytes), origin: 'first-party' });
}

for (const entry of ASSETS) {
  const bytes = await fetchPinned(entry);
  const destination = path.join(site, entry.target);
  mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
  writeFileSync(destination, bytes, { flag: 'wx', mode: 0o600 });
  inventory.push({ path: entry.target, bytes: bytes.length, sha256: entry.sha256, upstreamPath: entry.path, origin: 'pinned-versioned-upstream-asset' });
}

const rootLock = JSON.parse(ordinaryFile(path.join(ROOT, 'package-lock.json'), 4 * 1024 * 1024).toString('utf8'));
const viewerLock = rootLock.packages?.['node_modules/3dmol'];
assert.equal(viewerLock?.version, '3.0.0');
assert.equal(viewerLock?.resolved, 'https://registry.npmjs.org/3dmol/-/3dmol-3.0.0.tgz');
assert.equal(viewerLock?.integrity, VIEWER_INTEGRITY);
assert.equal(viewerLock?.license, 'BSD-3-Clause');
const viewerRoot = path.join(ROOT, 'node_modules/3dmol');
const viewerManifest = JSON.parse(ordinaryFile(path.join(viewerRoot, 'package.json'), 1024 * 1024).toString('utf8'));
assert.equal(viewerManifest.name, '3dmol'); assert.equal(viewerManifest.version, '3.0.0'); assert.equal(viewerManifest.license, 'BSD-3-Clause');
const viewerBytes = ordinaryFile(path.join(viewerRoot, 'build/3Dmol-min.js'), 8 * 1024 * 1024);
const viewerLicense = ordinaryFile(path.join(viewerRoot, 'LICENSE'), 1024 * 1024);
assert.match(viewerLicense.toString('utf8'), /BSD-3-Clause/iu);
mkdirSync(path.join(site, 'viewer'), { recursive: false, mode: 0o700 });
writeFileSync(path.join(site, 'viewer/3Dmol-min.js'), viewerBytes, { flag: 'wx', mode: 0o600 });
writeFileSync(path.join(site, 'third-party/3dmol-BSD-3-Clause-LICENSE.txt'), viewerLicense, { flag: 'wx', mode: 0o600 });
inventory.push({ path: 'viewer/3Dmol-min.js', bytes: viewerBytes.length, sha256: sha256(viewerBytes), origin: 'existing-locked-3dmol@3.0.0' });
inventory.push({ path: 'third-party/3dmol-BSD-3-Clause-LICENSE.txt', bytes: viewerLicense.length, sha256: sha256(viewerLicense), origin: 'existing-locked-3dmol@3.0.0' });

const notice = [
  'Private hosted OpenMM two-site LJ pilot; this staging does not authorize public release.',
  'Molarium Local Lab release assets are fetched only from https://assets.molarium.org/v1.0.0/ and are checked against exact byte lengths and SHA-256 pins before the browser executes them.',
  'OpenMM 8.2 WebAssembly is distributed under MIT; original license text is included as third-party/OPENMM-LICENSE.txt.',
  'The Molarium-generated wrapper and project notices are accompanied by the original project LICENSE, NOTICE, and THIRD_PARTY_NOTICES.md.',
  'The display bundle is the project-locked 3dmol 3.0.0 BSD-3-Clause artifact; its original license text is included.',
  'Only the OpenMM wrapper/WASM and applicable notices are staged from Molarium. This pilot does not stage Molarium app.js, its app worker, RDKit, OpenFF Sage/Rosemary, ANI/OpenFold/model weights, molecule fixtures, or remote services.',
  'Source records: https://github.com/rafwiewiora/molarium/blob/main/openmm/README.md and https://molarium.org/local-lab-manifest.json.',
].join('\n') + '\n';
const noticeBytes = Buffer.from(notice, 'utf8');
writeFileSync(path.join(site, 'third-party/NOTICE.txt'), noticeBytes, { flag: 'wx', mode: 0o600 });
inventory.push({ path: 'third-party/NOTICE.txt', bytes: noticeBytes.length, sha256: sha256(noticeBytes), origin: 'first-party-authored' });

const manifest = {
  schema: 'crystaldeveloper.openmm-pilot-stage.v1',
  upstream: {
    release: 'Molarium Local Lab 1.0.0',
    manifestAssetBase: MANIFEST_ASSET_BASE,
    retrievalBase: ASSET_BASE,
    retrievalRouteEvidence: 'The manifest assetBase returned HTTP 404 in run 47641562347. HEAD checks found the publisher-origin path available; this route is a candidate only, and each file is accepted only after exact manifest byte-length and SHA-256 verification.',
    codeVersionSha256: '8a6c5843b4c20b2fb18ad66bbce3f05d9313171ebffad82e09702c2af386a212',
    reviewedBridgeSourceCommit: 'f362735706a3455ab37f2a16d94acf9cbbccdc2e',
    bridgeSourceMatchesAssetHashes: 'not independently established; runtime JS/WASM are pinned by the 1.0.0 manifest hashes',
  },
  source: { repository: REPOSITORY, ref: process.env.GITHUB_REF, commit: identity.commit, runId: identity.runId, attempt: identity.attempt },
  viewer: { name: '3dmol', version: '3.0.0', license: 'BSD-3-Clause', integrity: VIEWER_INTEGRITY },
  files: inventory,
};
const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
assert.ok(manifestBytes.length <= 48 * 1024, 'stage manifest exceeds evidence bound');
writeFileSync(path.join(stageRoot, 'stage-manifest.json'), manifestBytes, { flag: 'wx', mode: 0o600 });
console.log(JSON.stringify({ state: 'openmm-pilot-staged', stageRoot, source: manifest.source, stagedFiles: inventory.length, totalBytes: inventory.reduce((sum, item) => sum + item.bytes, 0), runtimeAssets: inventory.filter(item => item.origin === 'pinned-versioned-upstream-asset') }));
