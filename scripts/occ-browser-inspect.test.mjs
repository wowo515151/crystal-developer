import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { assertInspectionEnvironment, inspectNestedOccjs, parseTarGz } from './occ-browser-inspect.mjs';

const hosted = {
  GITHUB_ACTIONS: 'true',
  RUNNER_ENVIRONMENT: 'github-hosted',
  RUNNER_OS: 'Linux',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REPOSITORY: 'wowo515151/crystal-developer',
  GITHUB_REF: 'refs/heads/main',
  HOSTED_EXECUTION_AUTHORIZED: 'true'
};

test('OCC inspection guard accepts only the authorized hosted default-branch dispatch', () => {
  assertInspectionEnvironment(hosted);
  for (const env of [
    {},
    { ...hosted, RUNNER_ENVIRONMENT: 'self-hosted' },
    { ...hosted, RUNNER_OS: 'Windows' },
    { ...hosted, GITHUB_EVENT_NAME: 'push' },
    { ...hosted, GITHUB_REPOSITORY: 'other/project' },
    { ...hosted, GITHUB_REF: 'refs/heads/feature' },
    { ...hosted, HOSTED_EXECUTION_AUTHORIZED: 'false' }
  ]) assert.throws(() => assertInspectionEnvironment(env));
});

test('OCC workflow is manual, gated, least-privilege and uses the reviewed action and Node pins', () => {
  const workflow = readFileSync(new URL('../.github/workflows/occ-browser-inspect.yml', import.meta.url), 'utf8');
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /github\.event_name == 'workflow_dispatch'/);
  assert.match(workflow, /github\.repository == 'wowo515151\/crystal-developer'/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /vars\.HOSTED_EXECUTION_AUTHORIZED == 'true'/);
  assert.match(workflow, /permissions:\s*\{\}/);
  assert.match(workflow, /contents: read/);
  assert.match(workflow, /node-version: '24\.22\.3'/);
  assert.match(workflow, /package-manager-cache: false/);
  assert.match(workflow, /actions\/checkout@d23441a48e516b6c34aea4fa41551a30e30af803/);
  assert.match(workflow, /actions\/setup-node@249970729cb0ef3589644e2896645e5dc5ba9c38/);
  assert.match(workflow, /actions\/upload-artifact@b7c566a772e6b6bfb58ed0dc250532a479d7789f/);
  assert.doesNotMatch(workflow, /pull_request|workflow_run|secrets\.|contents: write|pages: write|id-token: write/);
});

test('fixed descriptor permits bounded JSON metadata and data only', () => {
  const descriptor = JSON.parse(readFileSync(new URL('../solver-pipeline/occ-inspection.json', import.meta.url), 'utf8'));
  assert.equal(descriptor.package, 'xtb-wasm');
  assert.equal(descriptor.version, '2.0.0');
  assert.equal(descriptor.registry, 'https://registry.npmjs.org/xtb-wasm/-/xtb-wasm-2.0.0.tgz');
  assert.equal(descriptor.integrity, 'sha512-bGqYGHCuwCE4CTCN44ZPH9t3+dsA9uPTGmQdDvPoVPAEfJ8esuj3ohUJlelb17CoNLJRZ8c5SkjpsRzWT7IVDw==');
  assert.equal(descriptor.inspectionOnly.executePackageCode, false);
  assert.equal(descriptor.inspectionOnly.runInstallHooks, false);
  assert.equal(descriptor.inspectionOnly.runNpm, false);
  assert.equal(descriptor.inspectionOnly.buildNativeCode, false);
  assert.equal(descriptor.inspectionOnly.extractFilesToDisk, false);
});

function tarGz(entries) {
  const blocks = [];
  for (const { path, content = Buffer.alloc(0), type = '0' } of entries) {
    const data = Buffer.from(content);
    const header = Buffer.alloc(512);
    header.write(path, 0, 100, 'utf8');
    header.write('0000644\0', 100, 8, 'ascii');
    header.write('0000000\0', 108, 8, 'ascii');
    header.write('0000000\0', 116, 8, 'ascii');
    header.write(data.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii');
    header.write('00000000000\0', 136, 12, 'ascii');
    header.fill(0x20, 148, 156);
    header[156] = type.charCodeAt(0);
    header.write('ustar\0', 257, 6, 'ascii');
    header.write('00', 263, 2, 'ascii');
    let checksum = 0;
    for (const byte of header) checksum += byte;
    header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
    blocks.push(header);
    if (data.length) {
      blocks.push(data);
      const remainder = data.length % 512;
      if (remainder) blocks.push(Buffer.alloc(512 - remainder));
    }
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

const tarLimits = {
  maxCompressedBytes: 100_000,
  maxExpandedBytes: 100_000,
  maxEntries: 100,
  maxSingleFileBytes: 20_000,
  maxInventoryEntries: 100
};

test('inert tar reader allows npm package root and reads bounded metadata bytes', () => {
  const archive = tarGz([
    { path: 'package/', type: '5' },
    { path: 'package/package.json', content: '{"name":"xtb-wasm"}' }
  ]);
  const result = parseTarGz(archive, tarLimits, 'unit fixture');
  assert.equal(result.files.get('package/package.json').toString('utf8'), '{"name":"xtb-wasm"}');
  assert.ok(result.inventory.some(item => item.path === 'package' && item.kind === 'directory'));
});

test('inert tar reader rejects traversal paths and oversized entries', () => {
  assert.throws(() => parseTarGz(tarGz([{ path: 'package/../escape.txt', content: 'x' }]), tarLimits), /unsafe archive path segment/);
  assert.throws(() => parseTarGz(tarGz([{ path: 'package/large.txt', content: Buffer.alloc(21_000) }]), tarLimits), /tar entry bounds exceeded/);
});

test('nested OCC package is matched against the parent manifest dependency and embedded manifest', () => {
  const limits = { ...tarLimits, maxNestedArchives: 5 };
  const nestedTar = tarGz([{ path: 'package/package.json', content: JSON.stringify({ name: '@peterspackman/occjs', version: '0.9.6', license: 'GPL-3.0' }) }]);
  const parentManifest = { name: 'xtb-wasm', version: '2.0.0', dependencies: { '@peterspackman/occjs': 'file:vendor/peterspackman-occjs-0.9.6.tgz' } };
  const outerTar = tarGz([
    { path: 'package/package.json', content: JSON.stringify(parentManifest) },
    { path: 'package/vendor/unexpected-name.tgz', content: nestedTar }
  ]);
  const outer = parseTarGz(outerTar, limits, 'outer fixture');
  const result = inspectNestedOccjs(outer, { nestedPackageName: '@peterspackman/occjs', nestedPackageVersion: '0.9.6', inspection: limits }, parentManifest);
  assert.equal(result.state, 'found-at-unexpected-path');
  assert.equal(result.item.path, 'package/vendor/unexpected-name.tgz');
  assert.equal(result.pkg.name, '@peterspackman/occjs');
  assert.equal(result.pkg.version, '0.9.6');
  assert.equal(result.expectedPath, 'package/vendor/peterspackman-occjs-0.9.6.tgz');
});

test('missing nested package returns a bounded partial-evidence state instead of suppressing metadata', () => {
  const limits = { ...tarLimits, maxNestedArchives: 5 };
  const parentManifest = { name: 'xtb-wasm', version: '2.0.0', dependencies: { '@peterspackman/occjs': 'file:vendor/peterspackman-occjs-0.9.6.tgz' } };
  const outer = parseTarGz(tarGz([{ path: 'package/package.json', content: JSON.stringify(parentManifest) }]), limits);
  const result = inspectNestedOccjs(outer, { nestedPackageName: '@peterspackman/occjs', nestedPackageVersion: '0.9.6', inspection: limits }, parentManifest);
  assert.equal(result.state, 'missing');
  assert.equal(result.expectedPath, 'package/vendor/peterspackman-occjs-0.9.6.tgz');
  assert.match(result.error, /declared nested dependency .* absent from the npm archive/);
  assert.equal(result.package, null);
});

test('OCC bundled dependency tree is recognized and emits a stable bounded tree hash', () => {
  const limits = { ...tarLimits, maxNestedArchives: 5 };
  const packagePrefix = 'package/node_modules/@peterspackman/occjs';
  const nestedManifest = { name: '@peterspackman/occjs', version: '0.9.6', license: 'GPL-3.0-or-later', exports: { '.': './dist/index.browser.js' } };
  const parentManifest = { name: 'xtb-wasm', version: '2.0.0', bundledDependencies: ['@peterspackman/occjs'], dependencies: { '@peterspackman/occjs': '0.9.6' } };
  const outer = parseTarGz(tarGz([
    { path: 'package/package.json', content: JSON.stringify(parentManifest) },
    { path: `${packagePrefix}/package.json`, content: JSON.stringify(nestedManifest) },
    { path: `${packagePrefix}/LICENSE`, content: 'license fixture' },
    { path: `${packagePrefix}/dist/index.browser.js`, content: 'inert module fixture' }
  ]), limits);
  const descriptor = { nestedPackageName: '@peterspackman/occjs', nestedPackageVersion: '0.9.6', inspection: limits };
  const result = inspectNestedOccjs(outer, descriptor, parentManifest);
  assert.equal(result.state, 'verified-bundled-tree');
  assert.equal(result.type, 'bundled-package-tree');
  assert.equal(result.item.path, packagePrefix);
  assert.equal(result.pkg.license, 'GPL-3.0-or-later');
  assert.equal(result.treeHash.fileCount, 3);
  assert.match(result.treeHash.sha256, /^[a-f0-9]{64}$/u);
});
