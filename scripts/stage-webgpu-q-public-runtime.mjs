import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertDataViewerPublisherIdentity } from './solver-publisher-identity.mjs';

const REPOSITORY = 'abgnydn/webgpu-q';
const COMMIT = 'aad6fc7525488242b0665a7e0c5df019a1810b02';
const TREE = '4ed1706d8af12277af211b50732df3f2675ba9a8';
const MAX_SOURCE_FILE = 40_000, MAX_SOURCE_BYTES = 250_000, MAX_BUNDLE_BYTES = 2_000_000;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const gitBlob = bytes => createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes])).digest('hex');

function safeRelative(value) {
  assert.equal(typeof value, 'string');
  assert.ok(value && !value.includes('\\') && !path.posix.isAbsolute(value) && value.split('/').every(part => part && part !== '.' && part !== '..'));
  return value;
}

async function getPinnedSource(file) {
  assert.ok(Number.isSafeInteger(file.bytes) && file.bytes > 0 && file.bytes <= MAX_SOURCE_FILE);
  assert.match(file.blobSha, /^[a-f0-9]{40}$/u);
  const url = `https://raw.githubusercontent.com/${REPOSITORY}/${COMMIT}/${safeRelative(file.path)}`;
  const response = await fetch(url, { redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(30_000) });
  assert.equal(response.status, 200, `pinned webgpu-q source unavailable: ${file.path}`);
  assert.equal(new URL(response.url).origin, 'https://raw.githubusercontent.com');
  const reader = response.body?.getReader(); assert.ok(reader);
  const chunks = []; let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > file.bytes || total > MAX_SOURCE_FILE) { await reader.cancel(); throw new Error(`Pinned source exceeds byte bound: ${file.path}`); }
    chunks.push(Buffer.from(value));
  }
  const bytes = Buffer.concat(chunks);
  assert.equal(bytes.length, file.bytes); assert.equal(gitBlob(bytes), file.blobSha, `pinned webgpu-q Git blob changed: ${file.path}`);
  return bytes;
}

export async function stageWebgpuQPublicRuntime(stagingRoot) {
  const identity = assertDataViewerPublisherIdentity();
  const pin = JSON.parse(readFileSync(path.resolve('solver-pipeline/webgpu-q-runtime/source-pin.json'), 'utf8'));
  assert.equal(pin.schema, 'crystaldeveloper.webgpu-q-source-pin.v1');
  assert.equal(pin.repository, REPOSITORY); assert.equal(pin.commit, COMMIT); assert.equal(pin.tree, TREE); assert.equal(pin.release, 'v0.12.0');
  assert.equal(pin.files.length, 18);
  assert.ok(pin.files.every(file => /^[a-f0-9]{40}$/u.test(file.blobSha)));
  const sourceBytes = pin.files.reduce((sum, file) => sum + file.bytes, 0);
  assert.ok(sourceBytes <= MAX_SOURCE_BYTES);
  const { build: viteBuild } = await import('vite');
  const root = path.resolve(stagingRoot);
  assert.ok(lstatSync(root).isDirectory() && !lstatSync(root).isSymbolicLink());
  const sourceRoot = path.join(root, 'webgpu-q-source');
  assert.equal(existsSync(sourceRoot), false, 'public webgpu-q source stage must be new');
  mkdirSync(sourceRoot, { recursive: false });
  const checkedSource = [];
  for (const file of pin.files) {
    const bytes = await getPinnedSource(file);
    const destination = path.join(sourceRoot, ...safeRelative(file.path).split('/'));
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, bytes, { flag: 'wx', mode: 0o600 });
    checkedSource.push({ path: file.path, bytes: bytes.length, gitBlobSha: file.blobSha, sha256: sha256(bytes), license: file.license });
  }

  const targetDirectory = `webgpu-q-v0.12.0/${COMMIT}`;
  const outputRoot = path.join(root, 'assets/solvers', targetDirectory);
  mkdirSync(path.join(outputRoot, 'notices'), { recursive: true });
  const upstreamRoot = path.join(sourceRoot, 'src');
  const engineEntry = path.resolve('solver-pipeline/webgpu-q-runtime/site/engine.mjs');
  const sourceExtensionBridge = {
    name: 'pinned-webgpu-q-js-extension-bridge', enforce: 'pre',
    resolveId(specifier, importer) {
      if (!importer || !specifier.startsWith('.') || !specifier.endsWith('.js')) return null;
      const importerFile = importer.split('?')[0];
      if (!importerFile.startsWith(upstreamRoot + path.sep)) return null;
      const candidate = path.resolve(path.dirname(importerFile), `${specifier.slice(0, -3)}.ts`);
      if (!candidate.startsWith(upstreamRoot + path.sep)) throw new Error('webgpu-q TypeScript source path escaped the pinned stage.');
      if (!existsSync(candidate)) return null;
      if (!checkedSource.some(file => path.resolve(sourceRoot, file.path) === candidate)) throw new Error('webgpu-q compiler requested an unpinned source file.');
      return candidate;
    },
  };
  const config = {
    configFile: false, root: path.dirname(engineEntry), base: './', plugins: [sourceExtensionBridge],
    resolve: { alias: [{ find: '@webgpuq/', replacement: `${upstreamRoot}${path.sep}` }] },
    build: { write: false, sourcemap: false, minify: false, target: 'es2022',
      lib: { entry: engineEntry, formats: ['es'], fileName: 'webgpu-q-cpu-rhf-sto3g' },
      rollupOptions: { output: { inlineDynamicImports: true, entryFileNames: 'webgpu-q-cpu-rhf-sto3g.js' } } },
  };
  const buildResult = await viteBuild(config);
  const outputs = (Array.isArray(buildResult) ? buildResult : [buildResult]).flatMap(item => item.output ?? []);
  assert.equal(outputs.length, 1, 'CPU RHF bundle must be a single output file');
  assert.equal(outputs[0].type, 'chunk');
  assert.match(outputs[0].code, /runCpuH2/u); assert.doesNotMatch(outputs[0].code, /eval\s*\(|new Function\s*\(/u);
  const bundle = Buffer.from(outputs[0].code, 'utf8');
  assert.ok(bundle.length > 0 && bundle.length <= MAX_BUNDLE_BYTES);
  const bundlePath = path.join(outputRoot, 'cpu-rhf-sto3g.js');
  writeFileSync(bundlePath, bundle, { flag: 'wx', mode: 0o644 });
  const bundleRecord = { path: `assets/solvers/${targetDirectory}/cpu-rhf-sto3g.js`, bytes: bundle.length, sha256: sha256(bundle), role: 'hosted-built CPU-only engine closure' };

  const notices = [];
  for (const fileName of ['LICENSE', 'LICENSE-PYSCF', 'NOTICE']) {
    const source = checkedSource.find(file => file.path === fileName);
    assert.ok(source, `pinned ${fileName} missing from source lock`);
    const bytes = readFileSync(path.join(sourceRoot, fileName));
    assert.equal(bytes.length, source.bytes); assert.equal(sha256(bytes), source.sha256);
    const target = fileName === 'LICENSE' ? 'notices/webgpu-q-MIT-LICENSE.txt'
      : fileName === 'LICENSE-PYSCF' ? 'notices/PySCF-Apache-2.0-LICENSE.txt' : 'notices/webgpu-q-NOTICE.txt';
    writeFileSync(path.join(outputRoot, ...target.split('/')), bytes, { flag: 'wx', mode: 0o644 });
    notices.push({ path: `assets/solvers/${targetDirectory}/${target}`, sourcePath: fileName, bytes: bytes.length, sha256: source.sha256, gitBlobSha: source.gitBlobSha });
  }
  const noticeText = [
    'webgpu-q v0.12.0 CPU-only RHF/STO-3G H2 runtime.',
    'Application source license: notices/webgpu-q-MIT-LICENSE.txt (exact pinned upstream LICENSE).',
    'The pinned hf-scf.ts includes PySCF-derived code. Its original Apache-2.0 license is notices/PySCF-Apache-2.0-LICENSE.txt; upstream attribution notices are notices/webgpu-q-NOTICE.txt.',
    'STO-3G primitive data from integrals.ts carry EMSL Basis Set Exchange attribution under CC-BY-4.0. See the original upstream notice and https://creativecommons.org/licenses/by/4.0/.',
    'The engine bundle was produced by the repository-locked Vite build from the exact pinned v0.12.0 source files listed in runtime-manifest.json. The selected runCpuH2 entry point uses the CPU calculation path and does not request a WebGPU device. The bundle-wide presence or absence of inert optional GPU helpers is not claimed.',
    'This adapter is scoped to neutral singlet H2 at supplied geometry using the CPU RHF/STO-3G path. Geometry is not optimized; the electronic-energy field is derived as total minus nuclear repulsion.',
  ].join('\n') + '\n';
  const noticeBytes = Buffer.from(noticeText, 'utf8');
  writeFileSync(path.join(outputRoot, 'notices/NOTICE.txt'), noticeBytes, { flag: 'wx', mode: 0o644 });
  notices.push({ path: `assets/solvers/${targetDirectory}/notices/NOTICE.txt`, bytes: noticeBytes.length, sha256: sha256(noticeBytes), role: 'first-party attribution and scope notice' });

  const manifest = { schema: 'crystaldeveloper.webgpu-q-public-runtime.v1', source: identity,
    upstream: { repository: REPOSITORY, release: pin.release, commit: COMMIT, tree: TREE,
      publicSource: `https://github.com/${REPOSITORY}/tree/${COMMIT}`, cpuSourceEntry: 'solver-pipeline/webgpu-q-runtime/site/engine.mjs' },
    build: { tool: 'repository-locked Vite', output: bundleRecord, sourceFiles: checkedSource,
      executionProfile: 'CPU-only RHF/STO-3G entry point; WebGPU device path not invoked', optionalGpuHelpersScanned: false,
      sourceBytesFetchedOnHostedRunner: sourceBytes, localSourceExecution: false, sourceMaps: false, minified: false },
    notices, runtimeDirectory: `assets/solvers/${targetDirectory}` };
  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
  assert.ok(manifestBytes.length <= 64 * 1024);
  writeFileSync(path.join(outputRoot, 'runtime-manifest.json'), manifestBytes, { flag: 'wx', mode: 0o644 });
  const runtimeManifest = `assets/solvers/${targetDirectory}/runtime-manifest.json`;
  const runtimeManifestRecord = { path: runtimeManifest, bytes: manifestBytes.length, sha256: sha256(manifestBytes), role: 'first-party-runtime-manifest' };
  return { engine: 'webgpu-q-cpu-h2', upstreamCommit: COMMIT, upstreamTree: TREE, directory: `assets/solvers/${targetDirectory}`,
    runtimeManifest, sourceFileCount: checkedSource.length, bundle: bundleRecord, notices,
    files: [bundleRecord, ...notices, runtimeManifestRecord] };
}
