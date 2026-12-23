import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertDataViewerPublisherIdentity } from './solver-publisher-identity.mjs';

const ASSET_BASE = 'https://molarium.org/';
const DIRECTORY = 'openmm-molarium-v1.0.0';
export const OPENMM_PUBLISHER_ASSETS = [
  { path: 'openmm/molarium-openmm.js', bytes: 10827, sha256: 'a6eb81f1839ce85fe04e652bfad9bcf5fa5505eebb0ea7ccda47497b739f7e2e', target: 'runtime/molarium-openmm.js' },
  { path: 'openmm/molarium-openmm.wasm', bytes: 905839, sha256: '94e0ec3e81b6d26f52e7e42cfc823e4fcf970ebe428f497aa66db6e64d4bd307', target: 'runtime/molarium-openmm.wasm' },
  { path: 'openmm/OPENMM-LICENSE.txt', bytes: 1101, sha256: '7db02052788ae82c227bf50d6787764734138bc05822723709c6bb69ece8fcd2', target: 'notices/OPENMM-LICENSE.txt' },
  { path: 'LICENSE', bytes: 11357, sha256: 'c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4', target: 'notices/Molarium-LICENSE.txt' },
  { path: 'NOTICE', bytes: 110, sha256: '3f70dde8ea08a117f276e4d16c7fa9fe01316eaf9166be3fb7c323d1d0f31f73', target: 'notices/Molarium-NOTICE.txt' },
  { path: 'THIRD_PARTY_NOTICES.md', bytes: 9381, sha256: '1843639e5947713f7ea379179289be5dee5ae25a663e0233e423c4e289057667', target: 'notices/Molarium-THIRD_PARTY_NOTICES.md' },
];
const ASSETS = OPENMM_PUBLISHER_ASSETS;
const VIEWER_INTEGRITY = 'sha512-GP7Q9w3zLe+MQh9M5uHWGpz8sTp23g9G0f+bCMGCchzy5/4TgjRMY7du+XWYYSNzu9YCJ1jUFJZYIM6ja0/c0Q==';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function fetchPin(entry) {
  const url = new URL(entry.path, ASSET_BASE);
  assert.equal(url.origin, 'https://molarium.org');
  assert.equal(url.pathname, `/${entry.path}`);
  const response = await fetch(url, { redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(30_000) });
  assert.equal(response.status, 200, `${entry.path} HTTP status`);
  const declared = Number(response.headers.get('content-length'));
  assert.ok(!Number.isFinite(declared) || declared <= entry.bytes, `${entry.path} declared size exceeds pin`);
  const reader = response.body?.getReader(); assert.ok(reader);
  const chunks = []; let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > entry.bytes) { await reader.cancel(); throw new Error(`${entry.path} exceeds pinned size`); }
    chunks.push(Buffer.from(value));
  }
  const bytes = Buffer.concat(chunks);
  assert.equal(bytes.length, entry.bytes); assert.equal(sha256(bytes), entry.sha256, `${entry.path} SHA-256 mismatch`);
  return bytes;
}

function ordinaryFile(filename, maximum) {
  const stat = lstatSync(filename);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size > 0 && stat.size <= maximum);
  return readFileSync(filename);
}

export async function publishOpenMMRuntime(stagingRoot) {
  const identity = assertDataViewerPublisherIdentity();
  const root = path.resolve(stagingRoot);
  assert.ok(lstatSync(root).isDirectory() && !lstatSync(root).isSymbolicLink());
  const solvers = path.join(root, 'assets/solvers'); mkdirSync(solvers, { recursive: true });
  const destination = path.join(solvers, DIRECTORY);
  assert.equal(existsSync(destination), false, 'OpenMM public runtime directory must be new');
  mkdirSync(destination, { recursive: true });
  const files = [];
  for (const entry of ASSETS) {
    const bytes = await fetchPin(entry);
    const target = path.join(destination, ...entry.target.split('/'));
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, bytes, { flag: 'wx', mode: 0o644 });
    files.push({ path: `assets/solvers/${DIRECTORY}/${entry.target}`, upstreamUrl: new URL(entry.path, ASSET_BASE).href,
      bytes: bytes.length, sha256: sha256(bytes), role: entry.target.startsWith('runtime/') ? 'executable-runtime-asset' : 'original-license-or-notice' });
  }

  const rootLock = JSON.parse(ordinaryFile(path.resolve('package-lock.json'), 4 * 1024 * 1024).toString('utf8'));
  const viewerLock = rootLock.packages?.['node_modules/3dmol'];
  assert.equal(viewerLock?.version, '3.0.0'); assert.equal(viewerLock?.resolved, 'https://registry.npmjs.org/3dmol/-/3dmol-3.0.0.tgz');
  assert.equal(viewerLock?.integrity, VIEWER_INTEGRITY); assert.equal(viewerLock?.license, 'BSD-3-Clause');
  const viewerPackage = JSON.parse(ordinaryFile(path.resolve('node_modules/3dmol/package.json'), 1024 * 1024).toString('utf8'));
  assert.equal(viewerPackage.name, '3dmol'); assert.equal(viewerPackage.version, '3.0.0');
  const viewerLicense = ordinaryFile(path.resolve('node_modules/3dmol/LICENSE'), 1024 * 1024);
  assert.match(viewerLicense.toString('utf8'), /BSD-3-Clause/iu);
  const viewerLicensePath = path.join(destination, 'notices/3dmol-BSD-3-Clause-LICENSE.txt');
  writeFileSync(viewerLicensePath, viewerLicense, { flag: 'wx', mode: 0o644 });
  files.push({ path: `assets/solvers/${DIRECTORY}/notices/3dmol-BSD-3-Clause-LICENSE.txt`, bytes: viewerLicense.length,
    sha256: sha256(viewerLicense), role: 'existing-lock-pinned-renderer-license' });

  const notice = [
    'OpenMM 8.2 custom LJ adapter runtime, acquired from the Molarium Local Lab 1.0.0 publisher origin.',
    'The wrapper and WASM are byte-checked against the per-file hashes in the publisher manifest; bridge-source commit mapping is not asserted.',
    'Original OpenMM MIT license: OPENMM-LICENSE.txt. Original Molarium Apache-2.0 license, NOTICE, and third-party inventory are retained in this directory.',
    'The existing locked 3dmol 3.0.0 renderer license is included. No Molarium application, RDKit, Sage/Rosemary force-field data, ANI/OpenFold weights, or remote service is included.',
    'Scope: explicit two-particle neutral Lennard-Jones system only; supplied geometry; no molecular parameterization or optimization.',
  ].join('\n') + '\n';
  const noticeBytes = Buffer.from(notice, 'utf8');
  const noticePath = path.join(destination, 'notices/NOTICE.txt');
  writeFileSync(noticePath, noticeBytes, { flag: 'wx', mode: 0o644 });
  files.push({ path: `assets/solvers/${DIRECTORY}/notices/NOTICE.txt`, bytes: noticeBytes.length, sha256: sha256(noticeBytes), role: 'first-party-scope-and-attribution-notice' });

  const manifest = { schema: 'crystaldeveloper.openmm-public-runtime.v1', source: identity,
    upstream: { publisher: 'Molarium Local Lab', version: '1.0.0', manifestUrl: 'https://molarium.org/local-lab-manifest.json',
      assetBase: 'https://assets.molarium.org/v1.0.0/', retrievalBase: ASSET_BASE,
      retrievalReason: 'The published manifest assetBase returned 404 in the private pilot; bytes were accepted only after their exact manifest lengths and SHA-256 values matched.',
      manifestCodeVersionSha256: '8a6c5843b4c20b2fb18ad66bbce3f05d9313171ebffad82e09702c2af386a212',
      bridgeSourceCommit: 'f362735706a3455ab37f2a16d94acf9cbbccdc2e', bridgeSourceMatchesAssetHashes: false },
    runtime: { openmmVersion: '8.2.0', platform: 'Reference', method: 'custom two-particle Lennard-Jones',
      scope: 'single-point energy and forces; no geometry optimization or molecular parameterization' },
    noticesDirectory: `assets/solvers/${DIRECTORY}/notices`, files };
  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
  assert.ok(manifestBytes.length <= 48 * 1024);
  const manifestPath = path.join(destination, 'runtime-manifest.json');
  writeFileSync(manifestPath, manifestBytes, { flag: 'wx', mode: 0o644 });
  files.push({ path: `assets/solvers/${DIRECTORY}/runtime-manifest.json`, bytes: manifestBytes.length, sha256: sha256(manifestBytes), role: 'first-party-runtime-manifest' });
  return { engine: 'openmm-lj-pair', upstreamVersion: 'Molarium 1.0.0 / OpenMM 8.2.0', directory: `assets/solvers/${DIRECTORY}`,
    runtimeManifest: `assets/solvers/${DIRECTORY}/runtime-manifest.json`, files };
}
