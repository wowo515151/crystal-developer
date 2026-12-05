import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const isolatedRelative = 'solver-pipeline/occ-runtime';
const isolated = path.join(root, isolatedRelative);
const output = path.join(process.env.RUNNER_TEMP ?? '', 'occ-gfn2-lock-proposal');
const maxLockBytes = 2 * 1024 * 1024;
const expectedManifest = {
  name: '@crystal/occ-gfn2-runtime-pilot', version: '0.1.0', private: true, type: 'module',
  engines: { node: '24.22.3', npm: '11.19.1' }, scripts: { build: 'vite build' },
  dependencies: { openchemlib: '9.26.0', 'xtb-wasm': '2.0.0' }, devDependencies: { vite: '8.4.0' },
};

export function exactOccManifest(value) {
  assert.deepEqual(value, expectedManifest, 'isolated OCC package manifest differs from the reviewed exact pin set');
  return true;
}

function digest(value) { return createHash('sha256').update(value).digest('hex'); }
function validateRunIdentity(env) {
  assert.equal(env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.equal(env.GITHUB_WORKFLOW_REF, 'wowo515151/crystal-developer/.github/workflows/occ-runtime-lock-proposal.yml@refs/heads/main');
  assert.equal(env.HOSTED_EXECUTION_AUTHORIZED, 'true');
  assert.match(env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/u);
  assert.match(env.GITHUB_RUN_ID ?? '', /^\d{1,20}$/u);
  assert.match(env.GITHUB_RUN_ATTEMPT ?? '', /^\d{1,6}$/u);
}
function exactToolVersions() {
  assert.equal(process.version, 'v24.22.3', 'lock proposal requires the pinned Node.js version');
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const version = spawnSync(npm, ['--version'], { encoding: 'utf8', timeout: 30000, windowsHide: true });
  assert.ok(!version.error && version.status === 0, 'pinned npm must be available');
  assert.equal(version.stdout.trim(), '11.19.1', 'lock proposal requires the pinned npm version');
  return version.stdout.trim();
}
function assertOnlyLockChanges(lockExpected = false) {
  assertNoRootExtensions(root);
  assertNoRootExtensions(isolated);
  assert.equal(existsSync(path.join(root, 'node_modules')), false, 'root node_modules must remain absent');
  assert.equal(existsSync(path.join(isolated, 'node_modules')), false, 'isolated node_modules must remain absent');
  const status = spawnSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: root, encoding: 'utf8', timeout: 30000, windowsHide: true });
  assert.ok(!status.error && status.status === 0, 'git source state must be readable');
  const expected = lockExpected ? ['?? solver-pipeline/occ-runtime/package-lock.json'] : [];
  assert.deepEqual(status.stdout.split(/\r?\n/u).filter(Boolean).sort(), expected, 'lock proposal changed a path outside its isolated lock allowlist');
}

function main() {
  let configDir;
  try {
    assertHostedEnvironment();
    assertNoRootExtensions(process.cwd());
    assertNoRootExtensions(root);
    assertNoRootExtensions(isolated);
    validateRunIdentity(process.env);
    const npmVersion = exactToolVersions();
    assert.equal(path.resolve(process.cwd()), path.resolve(root), 'workflow must run from the isolated source checkout root');
    assert.equal(process.env.NPM_CONFIG_IGNORE_SCRIPTS, 'true');
    assert.equal(process.env.NPM_CONFIG_AUDIT, 'false');
    assert.equal(process.env.NPM_CONFIG_FUND, 'false');
    assert.equal(process.env.NPM_CONFIG_REGISTRY, 'https://registry.npmjs.org/');
    assertOnlyLockChanges();

    const manifestPath = path.join(isolated, 'package.json');
    const manifestBytes = readFileSync(manifestPath);
    exactOccManifest(JSON.parse(manifestBytes.toString('utf8')));
    const rootManifestBytes = readFileSync(path.join(root, 'package.json'));
    const rootLockBytes = readFileSync(path.join(root, 'package-lock.json'));
    const manifestHash = digest(manifestBytes);
    const rootManifestHash = digest(rootManifestBytes);
    const rootLockHash = digest(rootLockBytes);

    assert.equal(existsSync(path.join(isolated, 'package-lock.json')), false, 'candidate lock must not pre-exist');
    assert.equal(existsSync(output), false, 'lock proposal output must not pre-exist');
    assert.ok(process.env.RUNNER_TEMP && path.resolve(output).startsWith(path.resolve(process.env.RUNNER_TEMP) + path.sep));
    configDir = path.join(process.env.RUNNER_TEMP, `occ-gfn2-npm-config-${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT}`);
    assert.equal(existsSync(configDir), false, 'temporary npm configuration path must be fresh');
    mkdirSync(configDir, { mode: 0o700 });
    const userConfig = path.join(configDir, 'user.npmrc');
    const globalConfig = path.join(configDir, 'global.npmrc');
    writeFileSync(userConfig, 'registry=https://registry.npmjs.org/\nignore-scripts=true\naudit=false\nfund=false\n', { flag: 'wx', mode: 0o600 });
    writeFileSync(globalConfig, '', { flag: 'wx', mode: 0o600 });
    const env = {
      ...process.env,
      NPM_CONFIG_USERCONFIG: userConfig,
      NPM_CONFIG_GLOBALCONFIG: globalConfig,
      NPM_CONFIG_CACHE: path.join(configDir, 'cache'),
      NPM_CONFIG_IGNORE_SCRIPTS: 'true',
      NPM_CONFIG_AUDIT: 'false',
      NPM_CONFIG_FUND: 'false',
      NPM_CONFIG_REGISTRY: 'https://registry.npmjs.org/',
    };
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const run = spawnSync(npm, ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=true', '--registry=https://registry.npmjs.org/'], {
      cwd: isolated, env, encoding: 'utf8', timeout: 180000, maxBuffer: 256 * 1024, windowsHide: true,
    });
    assert.ok(!run.error && run.status === 0, 'npm package-lock-only metadata resolution failed');
    assertOnlyLockChanges(true);
    const lockPath = path.join(isolated, 'package-lock.json');
    const lockStat = lstatSync(lockPath);
    assert.ok(lockStat.isFile() && !lockStat.isSymbolicLink() && lockStat.nlink === 1);
    const lockBytes = readFileSync(lockPath);
    assert.ok(lockBytes.length <= maxLockBytes, 'candidate lock exceeds size cap');
    const lock = JSON.parse(lockBytes.toString('utf8'));
    assert.equal(lock.lockfileVersion, 3);
    assert.equal(lock.packages?.['']?.name, expectedManifest.name);
    assert.equal(lock.packages?.['']?.dependencies?.openchemlib, '9.26.0');
    assert.equal(lock.packages?.['']?.dependencies?.['xtb-wasm'], '2.0.0');
    assert.equal(lock.packages?.['']?.devDependencies?.vite, '8.4.0');
    assert.equal(digest(readFileSync(path.join(root, 'package.json'))), rootManifestHash, 'root package manifest changed');
    assert.equal(digest(readFileSync(path.join(root, 'package-lock.json'))), rootLockHash, 'root package lock changed');

    mkdirSync(output, { mode: 0o700 });
    writeFileSync(path.join(output, 'package-lock.json'), lockBytes, { flag: 'wx', mode: 0o600 });
    const envelope = {
      schema: 1,
      kind: 'occ-gfn2-metadata-lock-proposal',
      state: 'produced-not-adopted',
      sourceRepository: process.env.GITHUB_REPOSITORY,
      sourceCommit: process.env.GITHUB_SHA,
      sourceRef: process.env.GITHUB_REF,
      workflowRunId: process.env.GITHUB_RUN_ID,
      workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
      sourceManifest: `${isolatedRelative}/package.json`,
      sourceManifestSHA256: manifestHash,
      candidateLock: 'package-lock.json',
      candidateLockSHA256: digest(lockBytes),
      candidateLockBytes: lockBytes.length,
      rootPackageManifestSHA256: rootManifestHash,
      rootPackageLockSHA256: rootLockHash,
      toolchain: { node: process.version, npm: npmVersion },
      resolution: {
        operation: 'npm install --package-lock-only',
        registry: 'https://registry.npmjs.org/',
        packageInstallation: false,
        lifecycleScripts: false,
        buildOrRuntimeExecution: false,
        registryArchiveAcquisition: 'may occur if npm needs package archive metadata for bundled dependency resolution; no package code is executed',
      },
      review: 'Inspect the exact candidate lock, complete dependency licenses/notices and bundled OCC obligations before any separate acquisition, build, runtime test, or adoption.',
    };
    writeFileSync(path.join(output, 'envelope.json'), JSON.stringify(envelope, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    assert.deepEqual(readdirSync(output).sort(), ['envelope.json', 'package-lock.json']);
    for (const name of readdirSync(output)) {
      const stat = lstatSync(path.join(output, name));
      assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  } finally {
    if (configDir && existsSync(configDir)) rmSync(configDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
