import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, rmSync, writeFileSync
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNoRootExtensions } from '../scripts/bootstrap-policy.mjs';
import { assertHostedEnvironment } from '../scripts/acquisition.mjs';

const registry = 'https://registry.npmjs.org';
const candidateFile = 'library-pipeline/model-library-candidates.json';
const outputDirectory = 'model-library-probe';
const outputFile = path.join(outputDirectory, 'report.json');
const adoptedLockPath = 'library-pipeline/reviewed-package-lock.json';
const sourceHashFiles = [
  'library-pipeline/model-library-candidates.json',
  'library-pipeline/probe-model-libraries.mjs',
  'tests/library-models/probe.mjs',
  'tests/library-models/browser-fixture.html',
  'tests/library-models/browser-fixture.mjs',
  'docs/model-library-probe.md',
  '.github/workflows/model-library-probe.yml'
];
const dependencyHashFiles = [
  'scripts/acquisition.mjs',
  'scripts/bootstrap-policy.mjs',
  'scripts/workflow-readiness.mjs',
  'docs/verification/science-library-metadata-20261201.json',
  'package.json',
  'package-lock.json'
];
const sourceSpecControls = Object.freeze({
  'allow-git': 'none',
  'allow-directory': 'none',
  'allow-file': 'none',
  'allow-remote': 'none'
});
const sourceSpecPolicyDocumentation = 'https://docs.npmjs.com/cli/v11/commands/npm-install/#allow-git';
const maxClosurePackages = 64;
const maxMetadataBytes = 2 * 1024 * 1024;
const maxLockBytes = 512 * 1024;
const maxRegistryInventoryBytes = 512 * 1024;
const maxReportBytes = 2 * 1024 * 1024;
const maxLicenseFileBytes = 256 * 1024;
const maxLicenseTotalBytes = 512 * 1024;
const lifecycleHooks = ['preinstall', 'install', 'postinstall', 'prepare'];
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function declaredHashes() {
  const hashFiles = files => Object.fromEntries(files.map(file => [file, sha256(readFileSync(file))]));
  return { sourceHashes: hashFiles(sourceHashFiles), dependencyHashes: hashFiles(dependencyHashFiles) };
}

function sourceIdentity() {
  return {
    sourceRepository: process.env.GITHUB_REPOSITORY ?? null,
    sourceCommit: process.env.GITHUB_SHA ?? null,
    sourceRef: process.env.GITHUB_REF ?? null,
    workflowRunId: process.env.GITHUB_RUN_ID ?? null,
    workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null
  };
}

function initialReport(mode) {
  return {
    schema: 1, kind: 'model-library-closure-probe', state: 'running',
    ...sourceIdentity(), mode: mode ?? null,
    sourceHashes: {}, dependencyHashes: {},
    progressStage: 'initializing', failureStage: null,
    sourceControlsVerified: false, sourceControlProbeResults: [], npmLockResolution: null,
    policy: {
      registry, packageInstall: false, tarballFetch: false, thirdPartyExecution: false,
      ignoreScripts: true, sourceSpecControls, sourceSpecPolicyDocumentation,
      sourceControlVerification: 'not-started-before-resolution-or-install'
    },
    licenseNotices: { state: 'not-read', items: [] }
  };
}

function setProgress(report, stage) {
  report.progressStage = stage;
  writeReport(report);
}

function safeErrorCode(error) {
  const value = error?.message;
  const fixedCodes = new Set([
    'API_CHECK_FAILED', 'API_PROBE_FAILED', 'EXECUTION_DISABLED_PENDING_PARENT_REVIEW',
    'EXECUTION_NOT_APPROVED', 'LOCK_HASH_NOT_REVIEWED', 'LOCK_INSTALL_HOOK_METADATA_MISMATCH',
    'LOCK_DEPENDENCY_EDGES_MISMATCH', 'LOCK_LIMIT', 'MODE_INVALID', 'NPM_COMMAND_FAILED', 'REGISTRY_INVENTORY_LIMIT',
    'REGISTRY_REDIRECT_REFUSED', 'REGISTRY_RESPONSE_TOO_LARGE', 'REPORT_LIMIT',
    'REVIEW_TIMESTAMP_REQUIRED', 'REVIEWED_CLOSURE_ENTRY_MISSING', 'REVIEWED_CLOSURE_INCOMPLETE',
    'REVIEWED_CLOSURE_REQUIRED', 'REVIEWED_INSTALL_HOOKS_MISMATCH', 'REVIEWED_LICENSE_MISMATCH',
    'REVIEWED_LOCK_FILE_MUST_BE_ORDINARY_FILE', 'REVIEWED_LOCK_FILE_REQUIRED',
    'REVIEWED_LOCK_HASH_REQUIRED', 'REVIEWER_ID_REQUIRED', 'UNKNOWN_LICENSE_BLOCKS_EXECUTION'
  ]);
  if (fixedCodes.has(value)) return value;
  for (const key of Object.keys(sourceSpecControls)) {
    const prefix = `NPM_${key.replaceAll('-', '_').toUpperCase()}_CONTROL_`;
    for (const suffix of ['UNRECOGNIZED', 'DEFAULT_MISMATCH', 'UNAVAILABLE', 'MISMATCH']) {
      if (value === prefix + suffix) return value;
    }
  }
  return 'PROBE_FAILED';
}

function assertHostedToolchain() {
  assertHostedEnvironment();
  assert.equal(process.version, 'v24.22.3', 'pinned hosted Node version required');
  const npm = execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['--version'], { encoding: 'utf8' }).trim();
  assert.equal(npm, '11.19.1', 'pinned npm version required');
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(process.env.RUNNER_OS, 'Linux');
  assert.ok(process.env.RUNNER_TEMP && path.isAbsolute(process.env.RUNNER_TEMP), 'hosted temporary directory required');
  assertNoRootExtensions(process.cwd());
}

function readCandidates() {
  const bytes = readFileSync(candidateFile);
  assert.ok(bytes.length < 32 * 1024, 'candidate manifest exceeds size limit');
  const candidates = JSON.parse(bytes.toString('utf8'));
  assert.equal(candidates.schemaVersion, 1);
  assert.equal(candidates.metadataEvidence.registry, registry);
  assert.deepEqual(candidates.packages.map(item => [item.name, item.version]), [
    ['ml-random-forest', '2.1.0'],
    ['ml-regression-multivariate-linear', '2.0.4']
  ], 'fixed reviewed candidate identities changed');
  const evidence = JSON.parse(readFileSync(path.join('docs', 'verification', 'science-library-metadata-20261201.json'), 'utf8'));
  assert.equal(evidence.schemaVersion, 1);
  assert.equal(evidence.collector?.sourceCommit, candidates.metadataEvidence.sourceCommit);
  assert.equal(String(evidence.collector?.runId), String(candidates.metadataEvidence.collectorRunId));
  assert.equal(evidence.observations?.state, 'metadata-observed');
  assert.equal(evidence.observations?.policy?.registry, registry);
  for (const candidate of candidates.packages) {
    const observed = evidence.observations?.packages?.find(item => item.package === candidate.name);
    assert.ok(observed && observed.state === 'metadata-observed', 'fixed candidate metadata evidence missing');
    assert.equal(observed.version, candidate.version);
    assert.deepEqual(observed.license, candidate.license);
    assert.equal(observed.dist?.tarball, candidate.tarball);
    assert.equal(observed.dist?.integrity, candidate.integrity);
    assert.equal(observed.dist?.unpackedSize, candidate.unpackedSize);
    assert.equal(observed.installScriptPresent, candidate.installScriptPresent);
    assert.deepEqual(observed.dependencies?.dependencies ?? {}, candidate.dependencies);
  }
  return { candidates, evidence, sha256: sha256(bytes) };
}

function validatePackageName(name) {
  assert.equal(typeof name, 'string');
  assert.match(name, /^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i, 'invalid registry package name');
  return name;
}

function packageNameFromLocation(location) {
  assert.equal(typeof location, 'string');
  assert.ok(location.startsWith('node_modules/'), 'unexpected lock location');
  assert.ok(!location.includes('\\') && !location.split('/').includes('..'), 'unsafe lock path');
  const marker = '/node_modules/';
  const offset = location.lastIndexOf(marker);
  const tail = location.slice(offset >= 0 ? offset + marker.length : 'node_modules/'.length);
  const pieces = tail.split('/');
  const name = pieces[0].startsWith('@') ? pieces.slice(0, 2).join('/') : pieces[0];
  validatePackageName(name);
  return name;
}

function npmEnvironment(tempRoot) {
  const emptyConfig = path.join(tempRoot, 'empty-user.npmrc');
  writeFileSync(emptyConfig, '', { flag: 'wx' });
  const emptyGlobalConfig = path.join(tempRoot, 'empty-global.npmrc');
  writeFileSync(emptyGlobalConfig, '', { flag: 'wx' });
  return {
    ...process.env,
    NPM_CONFIG_IGNORE_SCRIPTS: 'true',
    NPM_CONFIG_AUDIT: 'false',
    NPM_CONFIG_FUND: 'false',
    NPM_CONFIG_REGISTRY: registry,
    NPM_CONFIG_ALLOW_GIT: 'none',
    NPM_CONFIG_ALLOW_DIRECTORY: 'none',
    NPM_CONFIG_ALLOW_FILE: 'none',
    NPM_CONFIG_ALLOW_REMOTE: 'none',
    NPM_CONFIG_USERCONFIG: emptyConfig,
    NPM_CONFIG_GLOBALCONFIG: emptyGlobalConfig,
    NPM_CONFIG_CACHE: path.join(tempRoot, 'npm-cache')
  };
}

function observedControlToken(buffer) {
  const value = buffer.toString('utf8').trim().toLowerCase();
  if (value === '') return 'empty';
  return ['all', 'none', 'root', 'undefined', 'true', 'false', 'null'].includes(value) ? value : null;
}

function verifyNpmSourceControls(tempRoot, env, report) {
  report.policy.sourceControlVerification = 'in-progress-before-resolution-or-install';
  setProgress(report, 'npm-source-control-probes');
  for (const [key, expected] of Object.entries(sourceSpecControls)) {
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const query = probeEnv => spawnSync(npm, ['config', 'get', key], {
      cwd: tempRoot, env: probeEnv, encoding: null, timeout: 30_000, maxBuffer: 16 * 1024,
      windowsHide: true
    });
    const suffix = key.replaceAll('-', '_').toUpperCase();
    const defaultEnv = { ...env };
    for (const name of Object.keys(defaultEnv)) {
      if (name.toLowerCase().replaceAll('_', '-') === `npm-config-${key}`) delete defaultEnv[name];
    }
    const defaultProbe = query(defaultEnv);
    const record = (phase, probe, expectedValue) => {
      const stdout = Buffer.isBuffer(probe.stdout) ? probe.stdout : Buffer.from(probe.stdout ?? '');
      const stderr = Buffer.isBuffer(probe.stderr) ? probe.stderr : Buffer.from(probe.stderr ?? '');
      const observed = observedControlToken(stdout);
      const entry = {
        key, phase, expected: expectedValue,
        exitStatus: Number.isInteger(probe.status) ? probe.status : null,
        stdoutBytes: stdout.length, stdoutSHA256: sha256(stdout),
        stderrBytes: stderr.length, stderrSHA256: sha256(stderr),
        ...(observed === null ? {} : { observed })
      };
      report.sourceControlProbeResults.push(entry);
      writeReport(report);
    };
    record('unoverridden-default', defaultProbe, 'all');
    if (defaultProbe.error || defaultProbe.status !== 0 || defaultProbe.stderr.length !== 0) {
      throw new Error(`NPM_${suffix}_CONTROL_UNRECOGNIZED`);
    }
    assert.equal(observedControlToken(defaultProbe.stdout), 'all', `NPM_${suffix}_CONTROL_DEFAULT_MISMATCH`);
    const blockedProbe = query(env);
    record('environment-override', blockedProbe, expected);
    if (blockedProbe.error || blockedProbe.status !== 0 || blockedProbe.stderr.length !== 0) {
      throw new Error(`NPM_${suffix}_CONTROL_UNAVAILABLE`);
    }
    assert.equal(observedControlToken(blockedProbe.stdout), expected, `NPM_${suffix}_CONTROL_MISMATCH`);
  }
  report.sourceControlsVerified = true;
  report.policy.sourceControlVerification = 'passed-before-resolution-or-install';
  writeReport(report);
}

function runNpm(args, cwd, env, onResult = undefined) {
  const result = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, {
    cwd, env, encoding: null, timeout: 5 * 60 * 1000, maxBuffer: 1024 * 1024,
    windowsHide: true
  });
  const stdout = Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.from(result.stdout ?? '');
  const stderr = Buffer.isBuffer(result.stderr) ? result.stderr : Buffer.from(result.stderr ?? '');
  const summary = {
    exitStatus: Number.isInteger(result.status) ? result.status : null,
    stdoutBytes: stdout.length, stdoutSHA256: sha256(stdout),
    stderrBytes: stderr.length, stderrSHA256: sha256(stderr)
  };
  onResult?.(summary);
  if (result.error) throw new Error('NPM_COMMAND_FAILED');
  if (result.status !== 0) throw new Error('NPM_COMMAND_FAILED');
  return summary;
}

function boundedJson(value, depth = 0, budget = { nodes: 0, textBytes: 0 }) {
  budget.nodes++;
  assert.ok(budget.nodes <= 8192 && depth <= 20, 'registry metadata structure limit');
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    assert.ok(Number.isFinite(value), 'nonfinite registry value');
    return value;
  }
  if (typeof value === 'string') {
    budget.textBytes += Buffer.byteLength(value, 'utf8');
    assert.ok(value.length <= 8192 && budget.textBytes <= 128 * 1024, 'registry text limit');
    return value;
  }
  if (Array.isArray(value)) {
    assert.ok(value.length <= 512, 'registry array limit');
    return value.map(item => boundedJson(item, depth + 1, budget));
  }
  assert.ok(value && typeof value === 'object', 'invalid registry JSON value');
  const entries = Object.entries(value);
  assert.ok(entries.length <= 512, 'registry object limit');
  const output = [];
  for (const [key, item] of entries) {
    assert.ok(key.length <= 256 && !/[\u0000-\u001f]/.test(key), 'invalid registry key');
    output.push([key, boundedJson(item, depth + 1, budget)]);
  }
  return Object.fromEntries(output);
}

function assertDependencyMapsMatch(lockDependencies, registryDependencies) {
  assert.deepEqual(
    Object.fromEntries(Object.entries(lockDependencies)),
    Object.fromEntries(Object.entries(registryDependencies)),
    'LOCK_DEPENDENCY_EDGES_MISMATCH'
  );
}

function verifyDependencyMapProjectionRegression() {
  const lockMap = JSON.parse('{"alpha":"^1.2.0","beta":"2.0.0"}');
  const projectedMap = boundedJson(JSON.parse('{"alpha":"^1.2.0","beta":"2.0.0"}'));
  assert.doesNotThrow(() => assertDependencyMapsMatch(lockMap, projectedMap));
  assert.throws(
    () => assertDependencyMapsMatch(lockMap, { alpha: '^1.2.0', beta: '^2.1.0' }),
    error => error instanceof assert.AssertionError
  );
  return 'passed';
}

async function readBounded(response) {
  assert.ok(response.ok, 'registry HTTP status');
  assert.equal(new URL(response.url).origin, registry, 'registry redirect refused');
  const reader = response.body?.getReader();
  assert.ok(reader, 'registry response body missing');
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxMetadataBytes) {
      await reader.cancel();
      throw new Error('REGISTRY_RESPONSE_TOO_LARGE');
    }
    parts.push(Buffer.from(value));
  }
  return Buffer.concat(parts, size);
}

async function observeRegistryPackage(name, version) {
  validatePackageName(name);
  assert.match(version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, 'exact lock version required');
  const url = `${registry}/${encodeURIComponent(name)}/${encodeURIComponent(version)}`;
  const response = await fetch(url, {
    method: 'GET', redirect: 'error', signal: AbortSignal.timeout(8_000),
    headers: { accept: 'application/json' }
  });
  if (response.status >= 300 && response.status < 400) throw new Error('REGISTRY_REDIRECT_REFUSED');
  const bytes = await readBounded(response);
  const metadata = JSON.parse(bytes.toString('utf8'));
  assert.equal(metadata.name, name, 'registry package identity mismatch');
  assert.equal(metadata.version, version, 'registry package version mismatch');
  assert.equal(typeof metadata.dist?.tarball, 'string', 'registry tarball missing');
  assert.equal(typeof metadata.dist?.integrity, 'string', 'registry integrity missing');
  const tarball = new URL(metadata.dist.tarball);
  assert.equal(tarball.origin, registry, 'non-official package tarball source');
  assert.equal(tarball.username + tarball.password + tarball.port + tarball.search + tarball.hash, '', 'unexpected tarball authority/suffix');
  assert.match(metadata.dist.integrity, /^sha512-[A-Za-z0-9+/]+={0,2}$/, 'SHA-512 integrity required');
  const hooks = Object.keys(metadata.scripts ?? {}).filter(key => lifecycleHooks.includes(key)).sort();
  return {
    name, version,
    license: metadata.license === undefined ? null : boundedJson(metadata.license),
    tarball: metadata.dist.tarball,
    integrity: metadata.dist.integrity,
    unpackedSize: Number.isSafeInteger(metadata.dist.unpackedSize) ? metadata.dist.unpackedSize : null,
    fileCount: Number.isSafeInteger(metadata.dist.fileCount) ? metadata.dist.fileCount : null,
    installHooks: hooks,
    deprecated: Boolean(metadata.deprecated),
    dependencies: boundedJson(metadata.dependencies ?? {}),
    optionalDependencies: boundedJson(metadata.optionalDependencies ?? {}),
    peerDependencies: boundedJson(metadata.peerDependencies ?? {})
  };
}

function validateLock(lock, manifest) {
  assert.equal(lock.lockfileVersion, 3, 'npm lockfile version 3 required');
  assert.ok(lock.packages && typeof lock.packages === 'object');
  const root = lock.packages[''];
  assert.ok(root, 'lock root missing');
  assert.deepEqual(root.dependencies ?? {}, manifest.dependencies, 'lock root differs from fixed manifest');
  const entries = Object.entries(lock.packages).filter(([location]) => location.startsWith('node_modules/'));
  assert.ok(entries.length > 0 && entries.length <= maxClosurePackages, 'resolved closure size outside policy');
  const packages = entries.map(([location, entry]) => {
    assert.ok(!entry.link, 'local/workspace package link is forbidden');
    const name = entry.name ?? packageNameFromLocation(location);
    validatePackageName(name);
    assert.match(entry.version ?? '', /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, 'locked exact version required');
    assert.match(entry.integrity ?? '', /^sha512-[A-Za-z0-9+/]+={0,2}$/, 'locked SHA-512 integrity required');
    const resolved = new URL(entry.resolved);
    assert.equal(resolved.origin, registry, 'lock contains non-official source');
    assert.equal(resolved.username + resolved.password + resolved.port + resolved.search + resolved.hash, '', 'unexpected lock source authority/suffix');
    return {
      location, name, version: entry.version,
      resolved: entry.resolved, integrity: entry.integrity, lockLicense: entry.license ?? null,
      lockDependencies: entry.dependencies ?? {},
      lockHasInstallScript: entry.hasInstallScript === true,
      dev: entry.dev === true, optional: entry.optional === true
    };
  });
  for (const candidate of manifest.dependencies && Object.keys(manifest.dependencies) || []) {
    const direct = packages.find(item => item.location === `node_modules/${candidate}`);
    assert.ok(direct, 'direct candidate missing from lock');
    assert.equal(direct.version, manifest.dependencies[candidate], 'direct candidate version mismatch');
  }
  return { root, packages };
}

function assertRootMetadataMatches(candidates, inventory) {
  for (const candidate of candidates.packages) {
    const entry = inventory.packages.find(item => item.location === `node_modules/${candidate.name}`);
    const metadata = inventory.registryPackages.find(item => item.name === candidate.name && item.version === candidate.version);
    assert.ok(entry && metadata, 'candidate missing from closure metadata');
    assert.equal(entry.version, candidate.version);
    assert.equal(entry.integrity, candidate.integrity, 'candidate root integrity differs from fixed collector metadata');
    assert.equal(metadata.integrity, candidate.integrity, 'registry root integrity differs from fixed collector metadata');
    assert.equal(metadata.tarball, candidate.tarball, 'candidate tarball differs from fixed collector metadata');
    assert.equal(metadata.license, candidate.license, 'candidate license differs from fixed collector metadata');
    assert.equal(metadata.unpackedSize, candidate.unpackedSize, 'candidate unpacked size differs from fixed collector metadata');
    assert.equal(metadata.installHooks.length > 0, candidate.installScriptPresent, 'candidate install-hook metadata differs from fixed collector metadata');
  }
}

function executionGate(candidates, lockHash, inventory) {
  const approval = candidates.execution;
  assert.equal(approval.enabled, true, 'EXECUTION_DISABLED_PENDING_PARENT_REVIEW');
  assert.equal(approval.reviewStatus, 'approved-for-hosted-trial', 'EXECUTION_NOT_APPROVED');
  assert.match(approval.reviewedLockSHA256 ?? '', /^[0-9a-f]{64}$/, 'REVIEWED_LOCK_HASH_REQUIRED');
  assert.equal(approval.reviewedLockSHA256, lockHash, 'LOCK_HASH_NOT_REVIEWED');
  assert.equal(approval.reviewedLockFile, adoptedLockPath, 'REVIEWED_LOCK_FILE_REQUIRED');
  assert.ok(typeof approval.reviewedBy === 'string' && approval.reviewedBy.trim(), 'REVIEWER_ID_REQUIRED');
  assert.ok(typeof approval.reviewedAt === 'string' && approval.reviewedAt.trim(), 'REVIEW_TIMESTAMP_REQUIRED');
  assert.ok(Array.isArray(approval.reviewedClosurePins), 'REVIEWED_CLOSURE_REQUIRED');
  const pins = approval.reviewedClosurePins;
  assert.equal(pins.length, inventory.packages.length, 'REVIEWED_CLOSURE_INCOMPLETE');
  for (const observed of inventory.packages) {
    const pin = pins.find(item => item.location === observed.location);
    const meta = inventory.registryPackages.find(item => item.name === observed.name && item.version === observed.version);
    assert.ok(pin && meta, 'REVIEWED_CLOSURE_ENTRY_MISSING');
    assert.equal(pin.name, observed.name);
    assert.equal(pin.version, observed.version);
    assert.equal(pin.resolved, observed.resolved);
    assert.equal(pin.integrity, observed.integrity);
    assert.ok(meta.license !== null && meta.license !== '', 'UNKNOWN_LICENSE_BLOCKS_EXECUTION');
    assert.deepEqual(pin.license, meta.license, 'REVIEWED_LICENSE_MISMATCH');
    assert.deepEqual(pin.installHooks, meta.installHooks, 'REVIEWED_INSTALL_HOOKS_MISMATCH');
    assert.equal(observed.lockHasInstallScript, meta.installHooks.length > 0, 'LOCK_INSTALL_HOOK_METADATA_MISMATCH');
  }
}

function collectLicenseNotices(tempRoot, packages) {
  const patterns = /^(?:licen[cs]e|notice|copying|copyright|third[-_]?party[-_]?(?:notices?|licen[cs]es?))(?:[._-].*)?$/i;
  const all = [];
  let totalBytes = 0;
  for (const item of packages) {
    const packageRoot = path.join(tempRoot, item.location);
    const rootStat = lstatSync(packageRoot);
    assert.ok(rootStat.isDirectory() && !rootStat.isSymbolicLink(), 'installed package root must be a real directory');
    const walk = (folder, relative = '', depth = 0) => {
      assert.ok(depth <= 2, 'license notice depth limit');
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        if (!patterns.test(entry.name)) continue;
        const filePath = path.join(folder, entry.name);
        const stat = lstatSync(filePath);
        assert.ok(!stat.isSymbolicLink(), 'license notice symlink refused');
        if (stat.isDirectory()) { walk(filePath, path.posix.join(relative, entry.name), depth + 1); continue; }
        assert.ok(stat.isFile() && stat.size <= maxLicenseFileBytes, 'license notice size limit');
        const bytes = readFileSync(filePath);
        assert.ok(!bytes.includes(0), 'binary license notice refused');
        const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        totalBytes += bytes.length;
        assert.ok(totalBytes <= maxLicenseTotalBytes, 'license notice report size limit');
        all.push({ package: item.name, version: item.version, path: path.posix.join(relative, entry.name), text });
      }
    };
    walk(packageRoot);
  }
  return all;
}

function writeReport(report) {
  mkdirSync(outputDirectory, { recursive: true });
  const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n', 'utf8');
  assert.ok(bytes.length <= maxReportBytes, 'REPORT_LIMIT');
  writeFileSync(outputFile, bytes);
}

function baseReport(candidates, manifestBytes, lockBytes, lockInfo, registryPackages, inventory, mode) {
  return {
    schema: 1,
    kind: 'model-library-closure-probe',
    state: 'resolved-awaiting-parent-review',
    ...sourceIdentity(),
    mode,
    ...declaredHashes(),
    policy: {
      registry, redirects: 'refused', packageInstall: false, tarballFetch: false,
      thirdPartyExecution: false, ignoreScripts: true, audit: false,
      sourceSpecControls, sourceSpecPolicyDocumentation,
      sourceControlVerification: 'passed-before-lock-resolution-or-inspection',
      maxClosurePackages, maxLockBytes, maxMetadataResponseBytes: maxMetadataBytes,
      maxRegistryInventoryBytes, maxReportBytes, maxLicenseTotalBytes,
      collector: 'candidateLock is embedded as inert raw UTF-8 JSON text for the standard bounded JSON evidence collector.'
    },
    toolchain: { node: process.version, npm: '11.19.1', platform: process.platform, arch: process.arch },
    candidateManifest: { file: candidateFile, sha256: sha256(readFileSync(candidateFile)) },
    fixedRootCandidates: candidates.packages.map(item => ({ name: item.name, version: item.version, license: item.license, integrity: item.integrity })),
    manifest: { rawUtf8: manifestBytes.toString('utf8'), sha256: sha256(manifestBytes) },
    candidateLock: { file: 'package-lock.json', lockfileVersion: 3, sha256: sha256(lockBytes), rawUtf8: lockBytes.toString('utf8') },
    rootLock: {
      dependencies: lockInfo.root.dependencies ?? {},
      hasScripts: Object.hasOwn(lockInfo.root, 'scripts')
    },
    closure: inventory.packages.map(item => ({
      location: item.location, name: item.name, version: item.version,
      resolved: item.resolved, integrity: item.integrity, lockLicense: item.lockLicense,
      lockHasInstallScript: item.lockHasInstallScript, dev: item.dev, optional: item.optional
    })),
    registryMetadata: registryPackages,
    licenseNotices: { state: 'not-read-in-resolve-only-mode', items: [] },
    executionApproval: {
      enabled: candidates.execution.enabled,
      reviewStatus: candidates.execution.reviewStatus,
      reviewedLockSHA256: candidates.execution.reviewedLockSHA256,
      reviewedClosurePinCount: candidates.execution.reviewedClosurePins.length
    },
    limitations: [
      'Lock-only resolution and official metadata inspection do not install, fetch package tarballs, or execute candidate code.',
      'Resolved versions and all transitive identities, licenses, integrity values, and install hooks require parent review and adoption before dependency execution.',
      'Declared source and dependency hashes cover only the fixed files listed in this report; they are not a complete transitive source closure.',
      'No browser bundling, load-time, model accuracy, scientific validity, R2, or final-campaign claim is made.'
    ]
  };
}

async function resolveClosure(tempRoot, candidateDoc, report) {
  const manifest = createManifest(candidateDoc);
  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  writeFileSync(path.join(tempRoot, 'package.json'), manifestBytes, { flag: 'wx' });
  const npmEnv = npmEnvironment(tempRoot);
  verifyNpmSourceControls(tempRoot, npmEnv, report);
  setProgress(report, 'npm-lock-resolution');
  const resolution = runNpm([
    'install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund',
    '--allow-git=none', '--allow-directory=none', '--allow-file=none', '--allow-remote=none',
    '--save-exact', `--registry=${registry}`, '--package-lock=true'
  ], tempRoot, npmEnv, summary => { report.npmLockResolution = summary; writeReport(report); });
  const lockBytes = readFileSync(path.join(tempRoot, 'package-lock.json'));
  const inspected = await inspectLock(tempRoot, candidateDoc, manifest, manifestBytes, lockBytes, npmEnv, report);
  return { ...inspected, resolution };
}

function createManifest(candidateDoc) {
  return {
    name: '@crystal/model-library-probe-lock', version: '0.0.0', private: true,
    license: 'MIT', packageManager: 'npm@11.19.1',
    dependencies: Object.fromEntries(candidateDoc.packages.map(item => [item.name, item.version]))
  };
}

async function inspectLock(tempRoot, candidateDoc, manifest, manifestBytes, lockBytes, npmEnv, report) {
  setProgress(report, 'lock-and-registry-metadata-inspection');
  assert.ok(lockBytes.length <= maxLockBytes, 'LOCK_LIMIT');
  const lock = JSON.parse(lockBytes.toString('utf8'));
  const lockInfo = validateLock(lock, manifest);
  report.candidateLock = {
    file: 'package-lock.json', lockfileVersion: 3,
    sha256: sha256(lockBytes), rawUtf8: lockBytes.toString('utf8')
  };
  report.rootLock = { dependencies: lockInfo.root.dependencies ?? {}, hasScripts: Object.hasOwn(lockInfo.root, 'scripts') };
  report.closure = lockInfo.packages.map(item => ({
    location: item.location, name: item.name, version: item.version,
    resolved: item.resolved, integrity: item.integrity, lockLicense: item.lockLicense,
    lockHasInstallScript: item.lockHasInstallScript, dev: item.dev, optional: item.optional
  }));
  report.registryMetadata = [];
  report.registryInspection = {
    state: 'in-progress', packageCount: lockInfo.packages.length,
    observedMetadataCount: 0, verifiedPackageCount: 0, current: null
  };
  setProgress(report, 'per-package-registry-metadata-inspection');
  const registryPackages = [];
  for (let index = 0; index < lockInfo.packages.length; index++) {
    const item = lockInfo.packages[index];
    report.registryInspection.current = { index, name: item.name, version: item.version };
    writeReport(report);
    const metadata = await observeRegistryPackage(item.name, item.version);
    registryPackages.push(metadata);
    report.registryMetadata.push(metadata);
    assert.ok(Buffer.byteLength(JSON.stringify(report.registryMetadata), 'utf8') <= maxRegistryInventoryBytes, 'REGISTRY_INVENTORY_LIMIT');
    report.registryInspection.observedMetadataCount++;
    writeReport(report);
    assert.equal(item.resolved, metadata.tarball, 'lock tarball differs from official registry metadata');
    assert.equal(item.integrity, metadata.integrity, 'lock integrity differs from official registry metadata');
    if (item.lockLicense !== null && metadata.license !== null) assert.deepEqual(item.lockLicense, metadata.license, 'lock license differs from official metadata');
    assertDependencyMapsMatch(item.lockDependencies, metadata.dependencies);
    assert.equal(item.lockHasInstallScript, metadata.installHooks.length > 0, 'lock install-hook flag differs from official metadata');
    report.registryInspection.verifiedPackageCount++;
    report.registryInspection.current = null;
    writeReport(report);
  }
  assert.ok(Buffer.byteLength(JSON.stringify(registryPackages), 'utf8') <= maxRegistryInventoryBytes, 'REGISTRY_INVENTORY_LIMIT');
  const inventory = { packages: lockInfo.packages, registryPackages };
  setProgress(report, 'fixed-root-metadata-comparison');
  assertRootMetadataMatches(candidateDoc, inventory);
  report.registryInspection.state = 'all-package-metadata-verified';
  report.registryInspection.current = null;
  writeReport(report);
  return { manifest, manifestBytes, lockBytes, lockInfo, inventory, npmEnv };
}

async function inspectAdoptedLock(tempRoot, candidateDoc, report) {
  assert.equal(candidateDoc.execution.reviewedLockFile, adoptedLockPath, 'REVIEWED_LOCK_FILE_REQUIRED');
  const lockStat = lstatSync(adoptedLockPath);
  assert.ok(lockStat.isFile() && !lockStat.isSymbolicLink(), 'REVIEWED_LOCK_FILE_MUST_BE_ORDINARY_FILE');
  const lockBytes = readFileSync(adoptedLockPath);
  assert.ok(lockBytes.length <= maxLockBytes, 'LOCK_LIMIT');
  assert.equal(sha256(lockBytes), candidateDoc.execution.reviewedLockSHA256, 'LOCK_HASH_NOT_REVIEWED');
  const manifest = createManifest(candidateDoc);
  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  writeFileSync(path.join(tempRoot, 'package.json'), manifestBytes, { flag: 'wx' });
  writeFileSync(path.join(tempRoot, 'package-lock.json'), lockBytes, { flag: 'wx' });
  const npmEnv = npmEnvironment(tempRoot);
  verifyNpmSourceControls(tempRoot, npmEnv, report);
  return inspectLock(tempRoot, candidateDoc, manifest, manifestBytes, lockBytes, npmEnv, report);
}

async function withInstalledReviewedModelLibraries(candidates, report, callback) {
  assert.equal(candidates.execution.enabled, true, 'EXECUTION_DISABLED_PENDING_PARENT_REVIEW');
  assert.equal(typeof callback, 'function', 'MODEL_LIBRARY_CALLBACK_REQUIRED');
  let temporaryDirectory;
  try {
    setProgress(report, 'temporary-workspace-setup');
    temporaryDirectory = mkdtempSync(path.join(process.env.RUNNER_TEMP, 'model-library-probe-'));
    setProgress(report, 'adopted-lock-and-closure-validation');
    const resolved = await inspectAdoptedLock(temporaryDirectory, candidates, report);
    Object.assign(report, baseReport(
      candidates, resolved.manifestBytes, resolved.lockBytes, resolved.lockInfo,
      resolved.inventory.registryPackages, resolved.inventory, 'execute'
    ));
    report.progressStage = 'execution-closure-gate';
    writeReport(report);
    executionGate(candidates, report.candidateLock.sha256, resolved.inventory);
    report.policy.packageInstall = 'npm ci after reviewed lock/hash/closure checks';
    report.policy.tarballFetch = 'npm ci may fetch fixed official-registry tarballs only after reviewed lock/hash/closure checks';
    report.policy.tarballFetchNote = 'Registry package tarballs are permitted dependencies; Git, directory, file, and remote URL dependency specs remain disabled.';
    report.policy.thirdPartyExecution = 'only after approved closure; scripts remain disabled';
    setProgress(report, 'npm-ci-after-adopted-lock-gate');
    runNpm([
      'ci', '--ignore-scripts', '--no-audit', '--no-fund',
      '--allow-git=none', '--allow-directory=none', '--allow-file=none', '--allow-remote=none',
      `--registry=${registry}`
    ], temporaryDirectory, resolved.npmEnv, summary => { report.npmCI = summary; writeReport(report); });
    const context = {
      temporaryDirectory,
      dependencyDirectory: path.join(temporaryDirectory, 'node_modules'),
      candidates,
      inventory: resolved.inventory,
      lockSHA256: report.candidateLock.sha256
    };
    return await callback(context);
  } finally {
    if (temporaryDirectory) rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

export async function withReviewedModelLibraries(callback) {
  const report = initialReport('reviewed-library-callback');
  try {
    writeReport(report);
    setProgress(report, 'fixed-input-hashes');
    Object.assign(report, declaredHashes());
    writeReport(report);
    setProgress(report, 'hosted-toolchain-and-policy');
    assertHostedToolchain();
    setProgress(report, 'candidate-metadata-validation');
    const { candidates } = readCandidates();
    setProgress(report, 'execution-adoption-gate');
    assert.equal(candidates.execution.enabled, true, 'EXECUTION_DISABLED_PENDING_PARENT_REVIEW');
    const result = await withInstalledReviewedModelLibraries(candidates, report, callback);
    report.state = 'hosted-library-callback-complete-pending-review';
    report.progressStage = 'complete';
    writeReport(report);
    return result;
  } catch (error) {
    report.failureStage = report.progressStage;
    report.progressStage = 'failed';
    report.state = 'review-required';
    report.errorCode = safeErrorCode(error);
    try { writeReport(report); } catch { /* Preserve the safe failure record. */ }
    throw new Error('MODEL_LIBRARY_PROBE_FAILED');
  }
}

function runProbe(tempRoot) {
  const fixtureSource = path.join('tests', 'library-models', 'probe.mjs');
  const fixtureTarget = path.join(tempRoot, 'probe.mjs');
  copyFileSync(fixtureSource, fixtureTarget);
  const child = spawnSync(process.execPath, [fixtureTarget], {
    cwd: tempRoot, env: { ...process.env, NPM_CONFIG_IGNORE_SCRIPTS: 'true' },
    encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024, windowsHide: true
  });
  if (child.error || child.status !== 0) throw new Error('API_PROBE_FAILED');
  const observed = JSON.parse(child.stdout);
  assert.equal(observed.schema, 1);
  assert.equal(observed.kind, 'synthetic-model-library-api-probe');
  assert.ok(['api-checks-passed', 'api-checks-failed'].includes(observed.state));
  assert.equal(typeof observed.randomForest?.state, 'string');
  assert.equal(typeof observed.linear?.state, 'string');
  return observed;
}

async function main(mode) {
  const report = initialReport(mode);
  let tempRoot;
  try {
    writeReport(report);
    setProgress(report, 'fixed-input-hashes');
    Object.assign(report, declaredHashes());
    writeReport(report);

    setProgress(report, 'hosted-toolchain-and-policy');
    assertHostedToolchain();
    setProgress(report, 'mode-validation');
    assert.ok(['resolve-only', 'execute'].includes(mode), 'MODE_INVALID');
    setProgress(report, 'candidate-metadata-validation');
    const { candidates } = readCandidates();
    setProgress(report, 'dependency-map-projection-regression');
    report.dependencyMapProjectionRegression = verifyDependencyMapProjectionRegression();
    writeReport(report);
    if (mode === 'execute') {
      setProgress(report, 'execution-adoption-gate');
      assert.equal(candidates.execution.enabled, true, 'EXECUTION_DISABLED_PENDING_PARENT_REVIEW');
    }

    setProgress(report, 'temporary-workspace-setup');
    tempRoot = mkdtempSync(path.join(process.env.RUNNER_TEMP, 'model-library-probe-'));
    setProgress(report, 'lock-resolution-or-adopted-lock');
    const resolved = mode === 'resolve-only'
      ? await resolveClosure(tempRoot, candidates, report)
      : await inspectAdoptedLock(tempRoot, candidates, report);
    Object.assign(report, baseReport(
      candidates, resolved.manifestBytes, resolved.lockBytes, resolved.lockInfo,
      resolved.inventory.registryPackages, resolved.inventory, mode
    ));
    report.progressStage = 'closure-metadata-ready';
    if (mode === 'resolve-only') {
      report.resolveOnlyCommand = {
        command: 'npm install --package-lock-only --ignore-scripts --no-audit --no-fund --allow-git=none --allow-directory=none --allow-file=none --allow-remote=none',
        ...(resolved.resolution ?? {})
      };
    }
    writeReport(report);

    if (mode === 'resolve-only') {
      report.state = 'resolved-awaiting-parent-review';
      report.progressStage = 'complete';
      writeReport(report);
      return;
    }

    setProgress(report, 'execution-closure-gate');
    executionGate(candidates, report.candidateLock.sha256, resolved.inventory);
    report.policy.packageInstall = 'npm ci --ignore-scripts --no-audit --no-fund after reviewed lock/hash/closure checks';
    report.policy.tarballFetch = 'npm ci may fetch fixed official-registry tarballs only after reviewed lock/hash/closure checks';
    report.policy.thirdPartyExecution = 'only after approved closure; scripts remain disabled';
    writeReport(report);
    setProgress(report, 'npm-ci-after-adopted-lock-gate');
    runNpm([
      'ci', '--ignore-scripts', '--no-audit', '--no-fund',
      '--allow-git=none', '--allow-directory=none', '--allow-file=none', '--allow-remote=none',
      `--registry=${registry}`
    ], tempRoot, resolved.npmEnv);
    report.policy.thirdPartyExecution = 'API probe executed from reviewed temporary dependency tree; no lifecycle scripts';
    setProgress(report, 'api-probe');
    report.licenseNotices = { state: 'copied-from-reviewed-installed-packages', items: collectLicenseNotices(tempRoot, resolved.inventory.packages) };
    report.apiProbe = runProbe(tempRoot);
    if (report.apiProbe.state !== 'api-checks-passed') throw new Error('API_CHECK_FAILED');
    report.state = 'hosted-api-probe-complete-pending-review';
    report.progressStage = 'complete';
    report.limitations.push('The probe is a synthetic software API and model-persistence check, not scientific validation or browser-transfer measurement.');
    writeReport(report);
  } catch (error) {
    report.failureStage = report.progressStage;
    report.progressStage = 'failed';
    report.state = 'review-required';
    report.errorCode = safeErrorCode(error);
    try { writeReport(report); } catch { /* Preserve the original safe failure code. */ }
    process.exitCode = 1;
  } finally {
    if (tempRoot) rmSync(tempRoot, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  main(mode).catch(() => {
    mkdirSync(outputDirectory, { recursive: true });
    const report = {
      schema: 1, kind: 'model-library-closure-probe', state: 'review-required',
      ...sourceIdentity(), mode: mode ?? null, ...declaredHashes(),
      progressStage: 'failed', failureStage: 'top-level-reporting', sourceControlsVerified: false,
      sourceControlProbeResults: [], npmLockResolution: null,
      policy: {
        registry, packageInstall: false, tarballFetch: false, thirdPartyExecution: false,
        sourceSpecControls, sourceSpecPolicyDocumentation,
        sourceControlVerification: 'not-passed-before-resolution-or-install'
      },
      errorCode: 'PROBE_FAILED', licenseNotices: { state: 'not-read', items: [] }
    };
    writeFileSync(outputFile, JSON.stringify(report, null, 2) + '\n');
    process.exitCode = 1;
  });
}
