import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertDataViewerPublisherIdentity } from './solver-publisher-identity.mjs';

const PIN_FILE = path.resolve('solver-pipeline/nmajs-runtime/pinned-assets.json');
const MAX_ASSET_BYTES = 250_000, MAX_TOTAL_BYTES = 350_000, MAX_NOTICE_BYTES = 100_000;
const NOTICE_SOURCES = [
  { name: 'GCC-COPYING3.txt', url: 'https://raw.githubusercontent.com/gcc-mirror/gcc/releases/gcc-4.6/COPYING3', role: 'full GPL-3.0 text accompanying GCC runtime notice', markers: [/GNU GENERAL PUBLIC LICENSE/u, /Version 3/u] },
  { name: 'GCC-COPYING.RUNTIME.txt', url: 'https://raw.githubusercontent.com/gcc-mirror/gcc/releases/gcc-4.6/COPYING.RUNTIME', role: 'GCC Runtime Library Exception version 3.1', markers: [/GCC RUNTIME LIBRARY EXCEPTION/u, /Version 3\.1/u] },
  { name: 'Reference-LAPACK-LICENSE.txt', url: 'https://raw.githubusercontent.com/Reference-LAPACK/lapack/v3.12.1/LICENSE', role: 'Reference-LAPACK and ReferenceBLAS modified-BSD notice text', markers: [/copyright/iu, /redistribution/iu, /disclaimer/iu] },
  { name: 'LAPACKE-Intel-LICENSE.txt', url: 'https://raw.githubusercontent.com/Reference-LAPACK/lapack/v3.12.1/LAPACKE/LICENSE', role: 'separate Intel LAPACKE license and binary redistribution notice', markers: [/Copyright \(c\) 2012, Intel Corp\./iu, /Redistribution and use in source and binary forms/iu, /endorse or promote/iu, /AS IS|DISCLAIMER/iu] },
];
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function gitBlobSha1(bytes) { return createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes])).digest('hex'); }
function safeRelative(value) {
  assert.equal(typeof value, 'string');
  assert.ok(value && !value.includes('\\') && !path.posix.isAbsolute(value) && value.split('/').every(part => part && part !== '.' && part !== '..'));
  return value;
}

async function boundedFetch(url, maximum, expectedBytes = null) {
  const parsed = new URL(url);
  assert.equal(parsed.protocol, 'https:'); assert.equal(parsed.username, ''); assert.equal(parsed.password, '');
  assert.ok(['raw.githubusercontent.com'].includes(parsed.hostname), 'only reviewed raw GitHub notice/source host is permitted');
  const response = await fetch(parsed.href, { redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(30_000) });
  assert.equal(response.status, 200, `${parsed.pathname} HTTP status`);
  const reader = response.body?.getReader(); assert.ok(reader);
  const chunks = []; let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maximum) { await reader.cancel(); throw new Error('Pinned source or notice exceeded the configured byte limit.'); }
    chunks.push(Buffer.from(value));
  }
  const bytes = Buffer.concat(chunks);
  if (expectedBytes != null) assert.equal(bytes.length, expectedBytes, 'pinned source byte count changed');
  return bytes;
}

export async function publishNmaJsRuntime(stagingRoot) {
  const identity = assertDataViewerPublisherIdentity();
  const pin = JSON.parse(readFileSync(PIN_FILE, 'utf8'));
  assert.equal(pin.schema, 'crystaldeveloper.nmajs-pinned-assets.v1');
  assert.equal(pin.repository, 'JoaoRodrigues/nmaJS');
  assert.equal(pin.commit, 'cb63218e4b611aec61b421d31e6eb1828567b382');
  assert.equal(pin.tree, 'aa92c20b65ce049e71edea1e73e81b92d4c1ba2e');
  assert.equal(pin.assets.length, 6);
  assert.ok(pin.assets.reduce((sum, asset) => sum + asset.bytes, 0) <= MAX_TOTAL_BYTES);
  const root = path.resolve(stagingRoot);
  assert.ok(lstatSync(root).isDirectory() && !lstatSync(root).isSymbolicLink());
  const directory = `nmajs-${pin.commit}`;
  const solvers = path.join(root, 'assets/solvers'); mkdirSync(solvers, { recursive: true });
  const destination = path.join(solvers, directory);
  assert.equal(existsSync(destination), false, 'nmaJS public runtime directory must be new');
  mkdirSync(path.join(destination, 'runtime'), { recursive: true });
  mkdirSync(path.join(destination, 'notices'), { recursive: true });

  const files = []; let totalSourceBytes = 0;
  for (const asset of pin.assets) {
    assert.ok(Number.isSafeInteger(asset.bytes) && asset.bytes > 0 && asset.bytes <= MAX_ASSET_BYTES);
    assert.match(asset.gitBlob, /^[a-f0-9]{40}$/u);
    const upstreamPath = safeRelative(asset.path);
    const url = `https://raw.githubusercontent.com/${pin.repository}/${pin.commit}/${upstreamPath}`;
    const bytes = await boundedFetch(url, MAX_ASSET_BYTES, asset.bytes);
    assert.equal(gitBlobSha1(bytes), asset.gitBlob, `pinned Git blob changed: ${upstreamPath}`);
    totalSourceBytes += bytes.length; assert.ok(totalSourceBytes <= MAX_TOTAL_BYTES);
    const targetRelative = upstreamPath === 'LICENSE.md' ? 'notices/nmaJS-LICENSE.md' : `runtime/${safeRelative(asset.target.replace(/^runtime\//u, ''))}`;
    const target = path.join(destination, ...targetRelative.split('/'));
    mkdirSync(path.dirname(target), { recursive: true }); writeFileSync(target, bytes, { flag: 'wx', mode: 0o644 });
    files.push({ path: `assets/solvers/${directory}/${targetRelative}`, upstreamPath, upstreamUrl: url,
      bytes: bytes.length, gitBlobSha1: asset.gitBlob, sha256: sha256(bytes), role: asset.role });
  }
  const noticeRecords = [];
  for (const notice of NOTICE_SOURCES) {
    const bytes = await boundedFetch(notice.url, MAX_NOTICE_BYTES);
    const text = bytes.toString('utf8');
    assert.ok(notice.markers.every(marker => marker.test(text)), `notice content did not match expected ${notice.name} markers`);
    const targetRelative = `notices/${notice.name}`;
    writeFileSync(path.join(destination, ...targetRelative.split('/')), bytes, { flag: 'wx', mode: 0o644 });
    const record = { path: `assets/solvers/${directory}/${targetRelative}`, upstreamUrl: notice.url, bytes: bytes.length, sha256: sha256(bytes), role: notice.role };
    files.push(record); noticeRecords.push(record);
  }
  const indexText = [
    'nmaJS Gaussian Network Model browser adapter third-party notices.',
    'The application code and the exact upstream MIT license are retained as notices/nmaJS-LICENSE.md.',
    'The pinned upstream README documents linkage to libgfortran, LAPACKE, LAPACK, and Reference BLAS. Applicable full texts are included as GCC-COPYING3.txt, GCC-COPYING.RUNTIME.txt, Reference-LAPACK-LICENSE.txt, and the separate LAPACKE-Intel-LICENSE.txt.',
    'The GCC 4.6 runtime notice is GPL-3.0 with GCC Runtime Library Exception 3.1. This notice packet records the reviewed route; it does not claim an independent rebuild or exhaustive object-file provenance.',
    'Reference-LAPACK-LICENSE.txt covers Reference-LAPACK and ReferenceBLAS terms. LAPACKE-Intel-LICENSE.txt preserves the separate Intel copyright, binary redistribution, non-endorsement, and disclaimer terms. See the upstream nmaJS build README and manifest for source identity and hashes.',
    'The shipped nmaJS WASM is upstream prebuilt legacydiag.wasm from the pinned nmaJS commit; this project makes no independent rebuild claim.',
    'Scope is a coarse-grained GNM network spectrum and relative uncalibrated node fluctuations only. No atomic energy, molecular dynamics, or unique 3D displacement directions are computed.',
  ].join('\n') + '\n';
  const indexBytes = Buffer.from(indexText, 'utf8');
  const indexRelative = 'notices/THIRD_PARTY_NOTICES.txt';
  writeFileSync(path.join(destination, indexRelative), indexBytes, { flag: 'wx', mode: 0o644 });
  files.push({ path: `assets/solvers/${directory}/${indexRelative}`, bytes: indexBytes.length, sha256: sha256(indexBytes), role: 'first-party-notice-index' });

  const manifest = { schema: 'crystaldeveloper.nmajs-public-runtime.v1', source: identity,
    upstream: { repository: pin.repository, commit: pin.commit, tree: pin.tree,
      applicationLicense: 'MIT', binaryProvenance: 'Upstream prebuilt legacydiag.wasm; no independent rebuild claim.',
      buildDocumentation: `https://github.com/${pin.repository}/blob/${pin.commit}/src/README.md`,
      publicSource: `https://github.com/${pin.repository}/tree/${pin.commit}` },
    runtime: { method: 'Gaussian Network Model (GNM)', wasm: `assets/solvers/${directory}/runtime/src/diag.wasm`,
      bytes: pin.assets.find(asset => asset.path === 'src/diag.wasm').bytes, sha256: files.find(file => file.upstreamPath === 'src/diag.wasm').sha256,
      scope: '2–64 connected synthetic C-alpha-like sites; graph eigenvalues and relative uncalibrated fluctuations only' },
    notices: { index: `assets/solvers/${directory}/${indexRelative}`, included: noticeRecords }, files };
  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
  assert.ok(manifestBytes.length <= 96 * 1024);
  const manifestPath = path.join(destination, 'runtime-manifest.json');
  writeFileSync(manifestPath, manifestBytes, { flag: 'wx', mode: 0o644 });
  files.push({ path: `assets/solvers/${directory}/runtime-manifest.json`, bytes: manifestBytes.length, sha256: sha256(manifestBytes), role: 'first-party-runtime-manifest' });
  return { engine: 'nmajs-gnm', upstreamCommit: pin.commit, upstreamTree: pin.tree, directory: `assets/solvers/${directory}`,
    manifest: `assets/solvers/${directory}/runtime-manifest.json`, notices: `assets/solvers/${directory}/${indexRelative}`, files };
}
