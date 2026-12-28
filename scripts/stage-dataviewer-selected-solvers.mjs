import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';

const gpu = 'https://raw.githubusercontent.com/gpujs/gpu.js/95c1d6922e8f14f1a9693193c9efe69cfd58dd48/';
const assets = [
  [gpu + 'dist/gpu-browser.min.js', 640175, '2d3f0ab784b8c667cab83854bd480a6ea950125d'],
  [gpu + 'LICENSE', 1072, '80c99b25ca870d3524d594007bdccbbd9816cbfb'],
  ['https://raw.githubusercontent.com/acornjs/acorn/3c6a5a98e8c6dcefef391e6114cc7e64657979d3/acorn/LICENSE', 1099, '9d71cc63a35e7d878787e5159b5b163739486220'],
  [gpu + 'src/vendor/gl-wiretap.js', 17117, 'c666c555aeebfb1c7c4039fe16c2839850d1af41'],
  ['https://raw.githubusercontent.com/robertleeplummerjr/gl-wiretap/442209dbe8db124d966cc1b03728fb5e9bd6359d/LICENSE', 1071, '75886b8d48a3282306bd72363a563c76a6a035eb'],
];
const blobHash = b => createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');
async function pinned([url, size, blob]) {
  const response = await fetch(url, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(30000) });
  assert.ok(response.status === 200 && response.body, 'pinned solver asset unavailable');
  const reader = response.body.getReader(), chunks = []; let length = 0;
  try { for (;;) {
    const { value, done } = await reader.read(); if (done) break;
    length += value.length; assert.ok(length <= size, 'pinned solver asset exceeds size'); chunks.push(Buffer.from(value));
  } } finally { await reader.cancel().catch(() => {}); }
  const bytes = Buffer.concat(chunks); assert.equal(length, size); assert.equal(blobHash(bytes), blob);
  return bytes;
}

// Shared by the release builder and the selected-path packaged browser check.
export async function stageDataViewerSelectedSolvers(siteRoot) {
  assertHostedEnvironment();
  const [bundle, license, acorn, wiretap, wiretapLicense] = await Promise.all(assets.map(pinned));
  const text = wiretap.toString('utf8'), start = text.indexOf('/*'), end = text.indexOf('*/', start + 2);
  assert.ok(start >= 0 && start < 200 && end > start && end < 12000, 'vendored notice header is required');
  const notice = text.slice(start, end + 2);
  assert.match(notice, /copyright/i); assert.match(notice, /MIT/i);
  for (const bytes of [license, acorn, wiretapLicense]) {
    assert.match(bytes.toString('utf8'), /copyright/i);
    assert.match(bytes.toString('utf8'), /Permission is hereby granted/i);
  }
  const directory = path.join(siteRoot, 'dataviewer/solvers/adapters/gpujs-runtime');
  mkdirSync(directory, { recursive: true });
  const published = [['gpu-browser.min.js', bundle], ['GPU.js-LICENSE.txt', license],
    ['Acorn-LICENSE.txt', acorn], ['gl-wiretap-LICENSE.txt', wiretapLicense],
    ['gl-wiretap-NOTICE.txt', Buffer.from(notice + '\n')]];
  for (const [name, bytes] of published) {
    writeFileSync(path.join(directory, name), bytes, { flag: 'wx' });
  }
  return { gpuJs: { bundleBlob: assets[0][2], noticeBlobs: assets.slice(1).map(a => a[2]),
    files: published.map(([name, bytes]) => ({ path: `dataviewer/solvers/adapters/gpujs-runtime/${name}`,
      bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })) } };
}

// The source adapters share the TypeScript scheduler. Emit its first-party
// browser module once and bind every existing DataViewer consumer to it.
export function emitDataViewerSolverScheduler(siteRoot, root = process.cwd()) {
  const directory = path.join(siteRoot, 'dataviewer/solvers/adapters');
  const source = readFileSync(path.join(root, 'packages/runner/src/scheduler.ts'), 'utf8');
  writeFileSync(path.join(directory, 'native-scheduler.mjs'), stripTypeScriptTypes(source, { mode: 'strip' }), { flag: 'wx' });
  for (const name of ['gansu-rhf-host.mjs', 'gpujs-matmul-host.mjs', 'gpujs-qh9-orbital-host.mjs', 'highs-lp-host.mjs',
    'gmsh-mesh-host.mjs', 'jax-webgpu-host.mjs', 'ort-matrix-host.mjs']) {
    const filename = path.join(directory, name), original = readFileSync(filename, 'utf8');
    const from = "../../../packages/runner/src/scheduler.ts";
    assert.equal(original.split(from).length, 2, `${name} scheduler binding`);
    writeFileSync(filename, original.replace(from, './native-scheduler.mjs'));
  }
}

// Shared by the ordinary DataViewer builder and selected-path browser verification.
export async function stageDataViewerHighsLP(siteRoot) {
  assertHostedEnvironment();
  const pins = [
    [897647765, 'highs.mjs', 168194, '2ff9053ac85e9474a4ad9b373c5ed85b71e3c49c549b61d4551301debb6bbaf5'],
    [897647763, 'highs.wasm', 4149570, '6d9b2ac11cf8e748df49ad1a55866dcc41ebf0669a907b4c7193fbeaa9cfe708'],
  ];
  const headers = { Accept: 'application/octet-stream', Authorization: 'Bearer ' + process.env.GITHUB_TOKEN,
    'User-Agent': 'crystal-developer-highs-stage', 'X-GitHub-Api-Version': '2022-11-28' };
  assert.ok(process.env.GITHUB_TOKEN, 'GitHub release access required');
  async function readBounded(url, options, maximum) {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(30000) });
    assert.ok(response.ok && response.body, 'HiGHS asset unavailable');
    const reader = response.body.getReader(), chunks = []; let length = 0;
    try { for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      length += value.length; assert.ok(length <= maximum); chunks.push(Buffer.from(value));
    } } finally { await reader.cancel().catch(() => {}); }
    return Buffer.concat(chunks);
  }
  const files = [];
  for (const [id, name, length, digest] of pins) {
    const bytes = await readBounded('https://api.github.com/repos/ERGO-Code/highs-js/releases/assets/' + id, { headers }, length);
    assert.equal(bytes.length, length); assert.equal(createHash('sha256').update(bytes).digest('hex'), digest);
    files.push([name, bytes]);
  }
  const commit = 'faf4c1d4d19187d4ea11c88d61d10c34720333a2';
  const metadata = JSON.parse((await readBounded('https://api.github.com/repos/ERGO-Code/highs-js/contents/LICENSE?ref=' + commit,
    { headers: { ...headers, Accept: 'application/vnd.github+json' }, redirect: 'error' }, 16384)).toString('utf8'));
  assert.equal(metadata.encoding, 'base64');
  const license = Buffer.from(metadata.content, 'base64');
  assert.equal(createHash('sha1').update('blob ' + license.length + '\0').update(license).digest('hex'), metadata.sha);
  assert.match(license.toString('utf8'), /Permission is hereby granted/);
  assert.match(license.toString('utf8'), /THE SOFTWARE IS PROVIDED/);
  files.push(['LICENSE.txt', license]);
  const directory = path.join(siteRoot, 'dataviewer/solvers/adapters/highs-runtime');
  mkdirSync(directory, { recursive: true });
  for (const [name, bytes] of files) writeFileSync(path.join(directory, name), bytes, { flag: 'wx' });
  return { version: '1.16.1', commit, licenseBlob: metadata.sha,
    files: files.map(([name, bytes]) => ({ name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })) };
}

export { stageDataViewerWebgpuMd } from './stage-dataviewer-webgpu-md.mjs';
