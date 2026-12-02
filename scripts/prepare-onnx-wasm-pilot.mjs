import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNoRootExtensions, validateLock, validateManifest } from './bootstrap-policy.mjs';
import { assertHostedEnvironment, inventoryInstalled } from './acquisition.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifestPath = 'model-pipeline/onnx-wasm-pilot/package.json';
const lockPath = 'model-pipeline/onnx-wasm-pilot/package-lock.json';
const pilotTemp = path.resolve(process.env.ONNX_PILOT_TEMP ?? '');
const targetRoot = path.join(pilotTemp, 'node');

function main() {
  assertHostedEnvironment();
  assertNoRootExtensions(root);
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.equal(process.env.GITHUB_WORKFLOW_REF,
    'wowo515151/crystal-developer/.github/workflows/onnx-wasm-synthetic-pilot.yml@refs/heads/main');
  assert.equal(process.env.HOSTED_EXECUTION_AUTHORIZED, 'true');
  assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
  assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/);
  assert.equal(process.version, 'v24.22.3');
  assert.equal(pilotTemp, path.join(path.resolve(process.env.RUNNER_TEMP ?? ''), 'crystal-onnx-wasm-run'));
  const tempStat = lstatSync(pilotTemp);
  assert.ok(tempStat.isDirectory() && !tempStat.isSymbolicLink());
  const npm = spawnSync('npm', ['--version'], { encoding: 'utf8', timeout: 30000, windowsHide: true });
  assert.equal(npm.status, 0); assert.equal(npm.stdout.trim(), '11.19.1');

  const manifest = validateManifest(JSON.parse(readFileSync(path.join(root, manifestPath), 'utf8')));
  const lockBytes = readFileSync(path.join(root, lockPath));
  assert.equal(lockBytes.length, 6700, 'exact metadata-reviewed pilot lock size');
  assert.equal(createHash('sha256').update(lockBytes).digest('hex'),
    'fc2ae0e6499f45cf821e79aecfeaefdd528da78d0625fac2734eaaf889475af8', 'exact metadata-reviewed pilot lock hash');
  const lock = JSON.parse(lockBytes.toString('utf8'));
  assert.equal(manifest.name, 'crystal-private-onnx-wasm-pilot');
  assert.equal(manifest.version, '0.0.0');
  assert.equal(lock.packages['']?.name, manifest.name);
  assert.equal(lock.packages['']?.version, manifest.version);
  assert.equal(lock.packages['']?.license, manifest.license);
  const inventory = validateLock(lock, manifest);
  assert.equal(inventory.length, 18, 'exact closed npm dependency count');
  assert.ok(inventory.every(item => item.license && item.license !== 'UNKNOWN_REQUIRES_REVIEW'), 'all lock license fields present');
  const scriptPackages = inventory.filter(item => item.hasInstallScript).map(item => `${item.location}@${item.version}`);
  assert.deepEqual(scriptPackages, ['node_modules/protobufjs@7.6.6']);
  assert.equal(lock.packages[`node_modules/onnxruntime-web`].version, '1.31.1');
  assert.equal(lock.packages[`node_modules/onnxruntime-web`].resolved,
    'https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.31.1.tgz');
  assert.ok(path.resolve(targetRoot).startsWith(pilotTemp + path.sep));
  mkdirSync(targetRoot, { recursive: false, mode: 0o700 });
  writeFileSync(path.join(targetRoot, 'package.json'), readFileSync(path.join(root, manifestPath)), { flag: 'wx' });
  writeFileSync(path.join(targetRoot, 'package-lock.json'), lockBytes, { flag: 'wx' });

  const npmrc = path.join(targetRoot, 'private.npmrc');
  writeFileSync(npmrc, 'registry=https://registry.npmjs.org\nignore-scripts=true\naudit=false\nfund=false\n' +
    'allow-git=none\nallow-directory=none\nallow-file=none\nallow-remote=none\n', { flag: 'wx' });
  const env = { ...process.env, NPM_CONFIG_USERCONFIG: npmrc, NPM_CONFIG_GLOBALCONFIG: path.join(targetRoot, 'empty.npmrc'),
    NPM_CONFIG_CACHE: path.join(targetRoot, 'cache'), NPM_CONFIG_REGISTRY: 'https://registry.npmjs.org',
    NPM_CONFIG_IGNORE_SCRIPTS: 'true', NPM_CONFIG_AUDIT: 'false', NPM_CONFIG_FUND: 'false',
    NPM_CONFIG_ALLOW_GIT: 'none', NPM_CONFIG_ALLOW_DIRECTORY: 'none', NPM_CONFIG_ALLOW_FILE: 'none', NPM_CONFIG_ALLOW_REMOTE: 'none' };
  writeFileSync(env.NPM_CONFIG_GLOBALCONFIG, '', { flag: 'wx' });
  const result = spawnSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--fetch-timeout=120000', '--fetch-retries=1'],
    { cwd: targetRoot, env, encoding: 'buffer', timeout: 240000, maxBuffer: 65536, windowsHide: true });
  assert.ok(!result.error && result.status === 0, 'private lock npm ci failed');
  const licenseAudit = inventoryInstalled(lock, targetRoot, path.join(targetRoot, 'private-notices'));
  assert.ok(licenseAudit.retainedLicenseBytes <= 8 * 1024 * 1024, 'bounded retained license notice text');
  assert.ok(licenseAudit.inventory.length === inventory.length);
  assert.ok(licenseAudit.inventory.every(item => item.state === 'installed'), 'all locked runtime packages installed');
  const receipt = { schema: 1, state: 'private-locked-node-runtime-staged', node: process.version, npm: npm.stdout.trim(),
    lockBytes: lockBytes.length, lockSHA256: createHash('sha256').update(lockBytes).digest('hex'), packageCount: inventory.length,
    packageWithInstallScript: scriptPackages, scriptsExecuted: false, packageCodeImportedDuringInstall: false,
    retainedLicenseBytes: licenseAudit.retainedLicenseBytes,
    licenseInventory: licenseAudit.inventory.map(item => ({ location: item.location, name: item.name, version: item.version,
      declaredLicense: item.declaredLicense, licenseTextStatus: item.licenseTextStatus,
      licenses: item.licenses.map(({ installedPath, sha256, bytes }) => ({ installedPath, sha256, bytes })) })),
    packages: inventory.map(item => ({ location: item.location, version: item.version, license: item.license,
      hasInstallScript: item.hasInstallScript, resolved: item.resolved, integrity: item.integrity })) };
  assert.ok(Buffer.byteLength(JSON.stringify(receipt)) <= 65536, 'bounded package and notice receipt');
  writeFileSync(path.join(targetRoot, 'install-receipt.json'), JSON.stringify(receipt), { flag: 'wx' });
  console.log(JSON.stringify({ ...receipt, packages: inventory.map(({ location, version }) => ({ location, version })) }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); }
  catch (error) { console.error(error?.message?.match(/^[A-Z0-9_-]{1,64}$/) ? error.message : 'PILOT_NODE_PREPARATION_FAILED'); process.exitCode = 1; }
}
