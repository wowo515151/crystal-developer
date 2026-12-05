import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const MAX_MANIFEST_BYTES = 64 * 1024;
const sha = (algorithm, bytes) => createHash(algorithm).update(bytes).digest('hex');
function ordinaryFile(filename, maximum) {
  const stat = lstatSync(filename);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size > 0 && stat.size <= maximum, `expected bounded ordinary file: ${filename}`);
  return readFileSync(filename);
}
function safeRelative(value) {
  assert.equal(typeof value, 'string');
  assert.ok(value && !value.includes('\\') && !value.startsWith('/') && value.split('/').every(part => part && part !== '.' && part !== '..'));
  return value;
}
export function assertQftRHFManifestPaths(manifest) {
  const directory = 'assets/solvers/qft-c82e243ed7324d488d46ab55031cff3575680d55';
  assert.equal(manifest.publicRuntimeDirectory, directory);
  assert.deepEqual(manifest.files.map(file => file.path),
    manifest.coreImportOrder.map(relative => `${directory}/${safeRelative(relative)}`));
}
function listFiles(root, relative = '') {
  const result = [];
  for (const entry of readdirSync(path.join(root, relative), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    assert.ok(!entry.isSymbolicLink(), 'staged QFT runtime must not contain symbolic links');
    const next = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) result.push(...listFiles(root, next));
    else result.push(next);
  }
  return result;
}

export function publishQftRHFSTO3GRuntime({ stagingRoot, siteRoot, sourceCommit, pin }) {
  assert.match(sourceCommit || '', /^[a-f0-9]{40}$/u);
  assert.equal(pin?.schema, 1);
  assert.equal(pin?.id, 'qft-rhf-sto3g');
  assert.equal(pin?.commit, 'c82e243ed7324d488d46ab55031cff3575680d55');
  assert.equal(pin?.tree, '6e673ed4b3204d12731e4eccae024f35da58df7a');
  assert.equal(pin?.license?.spdx, 'MIT');
  assert.equal(pin?.files?.length, 12);
  assert.equal(pin?.coreImportOrder?.length, 12);
  assert.deepEqual(pin.files.map(item => item.path), pin.coreImportOrder);

  const prefix = `qft-${pin.commit}`;
  const sourceDirectory = path.resolve(stagingRoot, 'assets', 'solvers', prefix);
  const sourceStat = lstatSync(sourceDirectory);
  assert.ok(sourceStat.isDirectory() && !sourceStat.isSymbolicLink());
  const stagingManifestBytes = ordinaryFile(path.join(sourceDirectory, 'runtime-manifest.json'), MAX_MANIFEST_BYTES);
  const stagingManifest = JSON.parse(stagingManifestBytes.toString('utf8'));
  assert.equal(stagingManifest.kind, 'qft-rhf-sto3g-browser-runtime');
  assert.equal(stagingManifest.sourceCommit, sourceCommit);
  assert.equal(stagingManifest.upstream.commit, pin.commit);
  assert.equal(stagingManifest.upstream.tree, pin.tree);
  assert.equal(stagingManifest.license.spdx, 'MIT');
  assert.equal(stagingManifest.license.sha256, pin.license.sha256);
  assert.equal(stagingManifest.license.upstreamBytes, pin.license.bytes);
  assert.equal(stagingManifest.files.length, 12);
  assert.deepEqual(stagingManifest.coreImportOrder, pin.coreImportOrder);

  const expectedFiles = [...pin.files.map(file => safeRelative(file.path)), 'LICENSE', 'runtime-manifest.json'].sort();
  assert.deepEqual(listFiles(sourceDirectory).sort(), expectedFiles, 'staged QFT directory contains only the pinned 12 modules, original license, and metadata');
  const site = path.resolve(siteRoot);
  const siteStat = lstatSync(site);
  assert.ok(siteStat.isDirectory() && !siteStat.isSymbolicLink());
  const destination = path.join(site, 'assets', 'solvers', prefix);
  assert.throws(() => lstatSync(destination), error => error && error.code === 'ENOENT', 'versioned QFT publication path must be new');
  mkdirSync(destination, { recursive: true });

  const publishedFiles = [];
  for (const specification of pin.files) {
    const relative = safeRelative(specification.path);
    const sourceBytes = ordinaryFile(path.join(sourceDirectory, ...relative.split('/')), specification.bytes);
    assert.equal(sourceBytes.length, specification.bytes);
    assert.equal(sha('sha1', Buffer.concat([Buffer.from(`blob ${sourceBytes.length}\0`), sourceBytes])), specification.blobSha);
    const record = stagingManifest.files.find(file => file.path === relative);
    assert.ok(record);
    assert.equal(record.blobSha, specification.blobSha);
    assert.equal(record.bytes, specification.bytes);
    assert.equal(record.sha256, sha('sha256', sourceBytes));
    assert.equal(record.publishedPath, `assets/solvers/${prefix}/${relative}`);
    const target = path.join(destination, ...relative.split('/'));
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, sourceBytes, { flag: 'wx', mode: 0o644 });
    publishedFiles.push({ path: record.publishedPath, bytes: sourceBytes.length, blobSha: record.blobSha, sha256: record.sha256 });
  }
  const license = ordinaryFile(path.join(sourceDirectory, 'LICENSE'), 512 * 1024);
  assert.equal(license.length, pin.license.bytes);
  assert.equal(sha('sha256', license), pin.license.sha256);
  writeFileSync(path.join(destination, 'LICENSE'), license, { flag: 'wx', mode: 0o644 });
  const licenseRecord = { path: `assets/solvers/${prefix}/LICENSE`, bytes: license.length, sha256: pin.license.sha256, spdx: pin.license.spdx };
  publishedFiles.push(licenseRecord);

  const publicManifest = { ...stagingManifest, publicRuntimeDirectory: `assets/solvers/${prefix}`, files: publishedFiles.slice(0, -1), license: licenseRecord };
  assertQftRHFManifestPaths(publicManifest);
  const publicManifestBytes = Buffer.from(JSON.stringify(publicManifest, null, 2) + '\n');
  assert.ok(publicManifestBytes.length <= MAX_MANIFEST_BYTES);
  writeFileSync(path.join(destination, 'runtime-manifest.json'), publicManifestBytes, { flag: 'wx', mode: 0o644 });
  const manifestRecord = { path: `assets/solvers/${prefix}/runtime-manifest.json`, bytes: publicManifestBytes.length, sha256: sha('sha256', publicManifestBytes) };
  publishedFiles.push(manifestRecord);

  return { engine: 'qft-rhf-sto3g', upstreamCommit: pin.commit, tree: pin.tree, sourceCommit,
    runtimeDirectory: `assets/solvers/${prefix}`, license: licenseRecord,
    manifest: manifestRecord, modules: publishedFiles.filter(file => file.path.endsWith('.js')) };
}
