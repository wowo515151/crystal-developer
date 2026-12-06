import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { inspectLammpsRuntimeImportClosure } from './lammps-runtime-import-closure.mjs';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const candidate = path.join(root, 'solver-pipeline/lammps-runtime');
const lockPath = path.join(candidate, 'package-lock.json');
const manifestPath = path.join(candidate, 'package.json');
const expectedRepo = 'wowo515151/crystal-developer';
const expectedNpm = '11.19.1';
const expectedPackage = {
  version: '1.6.2', sourceCommit: 'c6e5499716c87ba688d60e9b90edbc49d5fb748c',
  integrity: 'sha512-8VkygwFxcR73Qu0V2C+B32k6H4UwTwrT8ql+nRyy38QqsW6eKFF16V762cN6YvIUcppb9oRCDTLwynSB6B8WxA==',
};
const expectedViewerIntegrity = 'sha512-GP7Q9w3zLe+MQh9M5uHWGpz8sTp23g9G0f+bCMGCchzy5/4TgjRMY7du+XWYYSNzu9YCJ1jUFJZYIM6ja0/c0Q==';

function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function ordinaryFile(filename, maximumBytes) {
  const stat = lstatSync(filename);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1, `expected ordinary single-link file: ${filename}`);
  assert.ok(stat.size > 0 && stat.size <= maximumBytes, `file size outside budget: ${filename}`);
  return readFileSync(filename);
}

assertHostedEnvironment();
assertNoRootExtensions(root);
assert.equal(path.resolve(process.cwd()), root);
assert.equal(process.env.GITHUB_REPOSITORY, expectedRepo);
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.equal(process.env.HOSTED_EXECUTION_AUTHORIZED, 'true');
assert.equal(process.env.GITHUB_SHA?.toLowerCase(), process.env.EXPECTED_SOURCE_COMMIT?.toLowerCase());
assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/u);
assert.equal(process.env.BROWSER_CHANNEL, 'chrome');
assert.equal(process.env.NPM_CONFIG_IGNORE_SCRIPTS, 'true');
assert.equal(process.env.NPM_CONFIG_REGISTRY, 'https://registry.npmjs.org/');
assert.equal(process.version, 'v24.22.3');
const npmVersion = await import('node:child_process').then(({ spawnSync }) => spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['--version'], { encoding: 'utf8', timeout: 30000, windowsHide: true }));
assert.ok(!npmVersion.error && npmVersion.status === 0);
assert.equal(npmVersion.stdout.trim(), expectedNpm);

const manifestBytes = ordinaryFile(manifestPath, 16 * 1024);
const lockBytes = ordinaryFile(lockPath, 32 * 1024);
const manifest = JSON.parse(manifestBytes.toString('utf8'));
const lock = JSON.parse(lockBytes.toString('utf8'));
assert.equal(manifest.name, '@crystal/lammps-browser-pilot');
assert.deepEqual(manifest.dependencies, { 'lammps.js': expectedPackage.version });
assert.equal(manifest.scripts, undefined, 'isolated package must not define install/build hooks');
assert.equal(lock.lockfileVersion, 3);
assert.equal(lock.packages?.['']?.name, manifest.name);
assert.deepEqual(lock.packages?.['']?.dependencies, manifest.dependencies);
const locked = lock.packages?.['node_modules/lammps.js'];
assert.equal(locked?.version, expectedPackage.version);
assert.equal(locked?.resolved, 'https://registry.npmjs.org/lammps.js/-/lammps.js-1.6.2.tgz');
assert.equal(locked?.integrity, expectedPackage.integrity);
assert.equal(Object.keys(lock.packages ?? {}).length, 2, 'only the pinned direct engine package is allowed');
assert.equal(lock.packages['node_modules/lammps.js']?.license, 'MIT', 'retain the package metadata as provenance only; its LICENSE and LAMMPS source are GPLv2');
assert.ok(existsSync(path.join(candidate, 'node_modules/lammps.js/package.json')), 'isolated npm ci must finish before staging');

const packageRoot = path.join(candidate, 'node_modules/lammps.js');
const installedManifest = JSON.parse(ordinaryFile(path.join(packageRoot, 'package.json'), 1024 * 1024).toString('utf8'));
assert.equal(installedManifest.name, 'lammps.js');
assert.equal(installedManifest.version, expectedPackage.version);
assert.equal(installedManifest.license, 'MIT', 'record the upstream metadata inconsistency, do not use it to characterize the engine');
const licenseBytes = ordinaryFile(path.join(packageRoot, 'LICENSE'), 1024 * 1024);
const licenseText = licenseBytes.toString('utf8');
assert.match(licenseText, /GNU GENERAL PUBLIC LICENSE[\s\S]{0,80}Version 2/u, 'the package license text must be GPL version 2');

const dist = path.join(packageRoot, 'dist');
const runtimeClosure = inspectLammpsRuntimeImportClosure({
  readModule: relative => ordinaryFile(path.join(dist, relative), relative === 'cpp/lammps.js' ? 20 * 1024 * 1024 : 4 * 1024 * 1024),
});
const siteParent = path.resolve(process.env.RUNNER_TEMP, `lammps-browser-pilot-${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT}`);
const site = path.join(siteParent, 'site');
assert.ok(!existsSync(site), 'private pilot site directory must not pre-exist');
mkdirSync(site, { recursive: true, mode: 0o700 });
mkdirSync(path.join(site, 'engine/cpp'), { recursive: true, mode: 0o700 });
mkdirSync(path.join(site, 'third-party'), { recursive: true, mode: 0o700 });
const copied = [];
for (const file of runtimeClosure.files) {
  const bytes = ordinaryFile(path.join(dist, file.path.slice('engine/'.length)), file.bytes);
  assert.equal(sha256(bytes), file.sha256, `pinned module changed during private staging: ${file.path}`);
  const destination = path.join(site, file.path);
  mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
  writeFileSync(destination, bytes, { flag: 'wx', mode: 0o600 });
  copied.push({ path: file.path, bytes: bytes.length, sha256: file.sha256 });
}
writeFileSync(path.join(site, 'third-party/lammps.js-GPL-2.0-LICENSE'), licenseBytes, { flag: 'wx', mode: 0o600 });
const runtimeImportInventory = { schema: 1, package: 'lammps.js@1.6.2', packageCommit: expectedPackage.sourceCommit,
  selectedVariant: 'serial', selectedWasmModule: 'engine/cpp/lammps.js', totalBytes: runtimeClosure.totalBytes,
  staticImportCount: runtimeClosure.staticEdges.length, dynamicImportCount: runtimeClosure.dynamicImports.length,
  staticEdges: runtimeClosure.staticEdges, dynamicImports: runtimeClosure.dynamicImports,
  stagedModules: runtimeClosure.files };
const runtimeImportBytes = Buffer.from(JSON.stringify(runtimeImportInventory, null, 2) + '\n');
assert.ok(runtimeImportBytes.length <= 64 * 1024, 'runtime import inventory exceeds metadata budget');
writeFileSync(path.join(site, 'third-party/lammps-runtime-imports.json'), runtimeImportBytes, { flag: 'wx', mode: 0o600 });

const viewerPackageRoot = path.join(root, 'node_modules/3dmol');
const rootLock = JSON.parse(ordinaryFile(path.join(root, 'package-lock.json'), 4 * 1024 * 1024).toString('utf8'));
const viewerLock = rootLock.packages?.['node_modules/3dmol'];
assert.equal(viewerLock?.version, '3.0.0');
assert.equal(viewerLock?.integrity, expectedViewerIntegrity);
assert.equal(viewerLock?.license, 'BSD-3-Clause');
const viewerManifest = JSON.parse(ordinaryFile(path.join(viewerPackageRoot, 'package.json'), 1024 * 1024).toString('utf8'));
assert.equal(viewerManifest.name, '3dmol');
assert.equal(viewerManifest.version, '3.0.0');
assert.equal(viewerManifest.license, 'BSD-3-Clause');
const viewerBytes = ordinaryFile(path.join(viewerPackageRoot, 'build/3Dmol-min.js'), 8 * 1024 * 1024);
const viewerLicenseBytes = ordinaryFile(path.join(viewerPackageRoot, 'LICENSE'), 1024 * 1024);
assert.match(viewerLicenseBytes.toString('utf8'), /is licensed under a BSD-3-Clause license/iu);
mkdirSync(path.join(site, 'viewer'), { recursive: true, mode: 0o700 });
writeFileSync(path.join(site, 'viewer/3Dmol-min.js'), viewerBytes, { flag: 'wx', mode: 0o600 });
writeFileSync(path.join(site, 'third-party/3dmol-BSD-3-Clause-LICENSE'), viewerLicenseBytes, { flag: 'wx', mode: 0o600 });

const pageRoot = path.join(candidate, 'site');
for (const relative of ['index.html', 'pilot.mjs', 'position-transport.mjs']) {
  const source = path.join(pageRoot, relative), bytes = ordinaryFile(source, 128 * 1024);
  const destination = path.join(site, relative);
  writeFileSync(destination, bytes, { flag: 'wx', mode: 0o600 });
}
const notice = [
  'Private hosted LAMMPS.js browser pilot; not public release approval.',
  'lammps.js 1.6.2 at https://github.com/andeplane/lammps.js/commit/c6e5499716c87ba688d60e9b90edbc49d5fb748c; the package includes GPLv2 license text and embeds LAMMPS GPLv2.',
  'The npm manifest currently claims MIT, which conflicts with the pinned repository LICENSE and bundled LAMMPS. The engine is treated as GPLv2 for this pilot.',
  'Corresponding LAMMPS source: https://github.com/lammps/lammps/tree/098ffdefa525cabc82272925de02e9884f58c657 (stable_30Sep2026_update1).',
  'LAMMPS.js source and notices: https://github.com/andeplane/lammps.js/tree/c6e5499716c87ba688d60e9b90edbc49d5fb748c.',
  '3Dmol.js 3.0.0 is the existing pinned BSD-3-Clause renderer; its license text is provided beside this notice.',
  'Only the default serial MOLECULE LAMMPS module, its client and worker, and the existing 3Dmol browser bundle are staged. No other package variants are copied.',
].join('\n') + '\n';
writeFileSync(path.join(site, 'third-party/NOTICE.txt'), notice, { flag: 'wx', mode: 0o600 });

const inventory = [
  { path: 'index.html', bytes: lstatSync(path.join(site, 'index.html')).size },
  { path: 'pilot.mjs', bytes: lstatSync(path.join(site, 'pilot.mjs')).size },
  { path: 'position-transport.mjs', bytes: lstatSync(path.join(site, 'position-transport.mjs')).size },
  ...copied,
  { path: 'viewer/3Dmol-min.js', bytes: viewerBytes.length, sha256: sha256(viewerBytes) },
  { path: 'third-party/lammps.js-GPL-2.0-LICENSE', bytes: licenseBytes.length, sha256: sha256(licenseBytes) },
  { path: 'third-party/3dmol-BSD-3-Clause-LICENSE', bytes: viewerLicenseBytes.length, sha256: sha256(viewerLicenseBytes) },
  { path: 'third-party/NOTICE.txt', bytes: Buffer.byteLength(notice) },
  { path: 'third-party/lammps-runtime-imports.json', bytes: runtimeImportBytes.length, sha256: sha256(runtimeImportBytes) },
];
assert.ok(inventory.reduce((sum, item) => sum + item.bytes, 0) <= 36 * 1024 * 1024, 'private pilot site exceeds staged asset budget');
console.log(JSON.stringify({ state: 'private-lammps-pilot-staged', site, package: expectedPackage,
  licenseDisposition: 'GPLv2; npm MIT metadata conflict recorded', runtimeImportSummary: {
    selectedVariant: runtimeImportInventory.selectedVariant, stagedModuleCount: runtimeClosure.files.length,
    staticImportCount: runtimeClosure.staticEdges.length, dynamicImports: runtimeClosure.dynamicImports.map(({ from, kind, specifier, resolved, selected }) => ({ from, kind, specifier, resolved, selected })),
    totalBytes: runtimeClosure.totalBytes, stagedPaths: runtimeClosure.files.map(file => file.path),
  }, files: inventory }));
