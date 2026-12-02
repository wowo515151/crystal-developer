import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from '../scripts/acquisition.mjs';
import { assertNoRootExtensions } from '../scripts/bootstrap-policy.mjs';

const registry = 'https://registry.npmjs.org';
const target = { name: 'integrate-adaptive-simpson', version: '1.1.1' };
const pinPath = 'library-pipeline/solar-integrator-reviewed.json';
const reportDirectory = 'solar-integrator-closure-evidence';
const reportPath = path.join(reportDirectory, 'report.json');
const maxLockBytes = 512 * 1024, maxLockEntries = 64, maxReportBytes = 2 * 1024 * 1024;
const hash = value => createHash('sha256').update(value).digest('hex');
const sourceFiles = [pinPath, 'library-pipeline/propose-solar-integrator-lock.mjs', '.github/workflows/solar-integrator-closure.yml'];
const dependencyFiles = ['package.json', 'package-lock.json', 'scripts/acquisition.mjs', 'scripts/bootstrap-policy.mjs',
  'scripts/workflow-readiness.mjs'];
const controls = { 'allow-git': 'none', 'allow-directory': 'none', 'allow-file': 'none', 'allow-remote': 'none' };
const safeCodes = new Set(['HOSTED_GUARD_FAILED', 'NODE_VERSION_REQUIRED', 'NPM_VERSION_REQUIRED', 'PIN_INVALID', 'PIN_DIRECT_MISMATCH',
  'PIN_LICENSE_MISMATCH', 'TEMP_ROOT_INVALID', 'NPM_SOURCE_CONTROL_FAILED', 'NPM_RESOLUTION_FAILED', 'LOCK_LIMIT',
  'LOCK_JSON_INVALID', 'LOCK_SHAPE_INVALID', 'LOCK_ENTRY_INVALID', 'LOCK_DIRECT_MISSING', 'LOCK_DIRECT_MISMATCH',
  'REPORT_LIMIT', 'REPORT_WRITE_FAILED']);

function codeError(code) { const error = new Error(code); error.code = code; return error; }
function requireThat(value, code) { if (!value) throw codeError(code); }
function sourceIdentity() {
  return { sourceRepository: process.env.GITHUB_REPOSITORY ?? null, sourceCommit: process.env.GITHUB_SHA ?? null,
    sourceRef: process.env.GITHUB_REF ?? null, workflowRunId: process.env.GITHUB_RUN_ID ?? null,
    workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null };
}
const report = { schema: 1, task: 'integrate-adaptive-simpson-lock-closure', state: 'running', ...sourceIdentity(),
  timestampUTC: new Date().toISOString(), sourceHashes: {}, dependencyHashes: {}, checks: [],
  policy: { registry, packageInstall: false, tarballFetch: false, thirdPartyExecution: false,
    npmCommand: 'install --package-lock-only --ignore-scripts --no-audit --no-fund', sourceSpecControls: controls,
    ownerReviewRequiredBeforeAnyInstall: true },
  limitations: [
    'This is a lock-only metadata closure proposal. Candidate tarballs are not fetched and candidate code is not installed, loaded, built, or executed.',
    'The report retains exact lock JSON and metadata only; it contains no candidate source, package archive, executable, or artifact payload.',
    'Every transitive closure item, declared license, and lifecycle-script flag remains subject to owner review before any separate execution proposal.'
  ] };
let stage = 'guards', tempRoot;

function writeReport() {
  try {
    mkdirSync(reportDirectory, { recursive: true });
    const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n', 'utf8');
    requireThat(bytes.length <= maxReportBytes, 'REPORT_LIMIT');
    writeFileSync(reportPath, bytes);
  } catch { throw codeError('REPORT_WRITE_FAILED'); }
}
function declaredHashes(files) {
  return Object.fromEntries([...files].sort().map(file => [file, hash(readFileSync(file))]));
}
function readPin() {
  let pin;
  try { pin = JSON.parse(readFileSync(pinPath, 'utf8')); } catch { throw codeError('PIN_INVALID'); }
  const direct = pin?.directPackage;
  requireThat(pin?.schemaVersion === 1 && pin.task === 'integrate-adaptive-simpson-lock-closure'
    && pin.state === 'reviewed-direct-pin-only' && direct && typeof direct === 'object' && !Array.isArray(direct), 'PIN_INVALID');
  requireThat(Object.keys(direct).sort().join(',') === 'integrity,license,name,resolved,version'
    && direct.name === target.name && direct.version === target.version, 'PIN_DIRECT_MISMATCH');
  const expectedResolved = `${registry}/${target.name}/-/${target.name}-${target.version}.tgz`;
  requireThat(direct.resolved === expectedResolved && typeof direct.integrity === 'string'
    && /^sha512-[A-Za-z0-9+/]+={0,2}$/.test(direct.integrity), 'PIN_DIRECT_MISMATCH');
  const digest = Buffer.from(direct.integrity.slice(7), 'base64');
  requireThat(digest.length === 64 && digest.toString('base64') === direct.integrity.slice(7), 'PIN_DIRECT_MISMATCH');
  requireThat(typeof direct.license === 'string' && direct.license.length > 0 && direct.license.length <= 128
    && !/[\u0000-\u001f\u007f]/.test(direct.license), 'PIN_LICENSE_MISMATCH');
  requireThat(pin.review && typeof pin.review === 'object' && pin.review.registry === registry
    && pin.review.install === false && pin.review.tarballFetch === false && pin.review.thirdPartyExecution === false,
  'PIN_INVALID');
  return pin;
}
function privateEnvironment(root) {
  const userConfig = path.join(root, 'user.npmrc'), globalConfig = path.join(root, 'global.npmrc');
  writeFileSync(userConfig, `registry=${registry}\nignore-scripts=true\naudit=false\nfund=false\n` +
    Object.entries(controls).map(([key, value]) => `${key}=${value}`).join('\n') + '\n', { flag: 'wx' });
  writeFileSync(globalConfig, '', { flag: 'wx' });
  const env = { ...process.env, NPM_CONFIG_USERCONFIG: userConfig, NPM_CONFIG_GLOBALCONFIG: globalConfig,
    NPM_CONFIG_CACHE: path.join(root, 'cache'), NPM_CONFIG_REGISTRY: registry, NPM_CONFIG_IGNORE_SCRIPTS: 'true',
    NPM_CONFIG_AUDIT: 'false', NPM_CONFIG_FUND: 'false' };
  for (const [key, value] of Object.entries(controls)) env['NPM_CONFIG_' + key.replaceAll('-', '_').toUpperCase()] = value;
  return env;
}
function verifySourceControls(root, env) {
  for (const key of Object.keys(controls)) {
    const probe = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['config', 'get', key],
      { cwd: root, env, encoding: 'buffer', timeout: 30_000, maxBuffer: 16 * 1024, windowsHide: true });
    const stdout = Buffer.isBuffer(probe.stdout) ? probe.stdout.toString('utf8').trim() : '';
    requireThat(!probe.error && probe.status === 0 && !probe.stderr?.length && stdout === 'none', 'NPM_SOURCE_CONTROL_FAILED');
    report.checks.push({ name: 'npm-source-control-' + key, state: 'passed', value: stdout });
    writeReport();
  }
}
function packageNameFromLocation(location) {
  requireThat(typeof location === 'string' && location.length > 0 && !location.includes('\\'), 'LOCK_ENTRY_INVALID');
  const parts = location.split('/');
  let index = 0, packageName;
  while (index < parts.length) {
    requireThat(parts[index++] === 'node_modules' && index < parts.length, 'LOCK_ENTRY_INVALID');
    const first = parts[index++];
    requireThat(typeof first === 'string' && first.length > 0 && first !== '.' && first !== '..', 'LOCK_ENTRY_INVALID');
    if (first.startsWith('@')) {
      requireThat(/^@[A-Za-z0-9._-]+$/.test(first) && index < parts.length, 'LOCK_ENTRY_INVALID');
      const scopedName = parts[index++];
      requireThat(/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(scopedName), 'LOCK_ENTRY_INVALID');
      packageName = `${first}/${scopedName}`;
    } else {
      requireThat(/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(first), 'LOCK_ENTRY_INVALID');
      packageName = first;
    }
    if (index < parts.length) requireThat(parts[index] === 'node_modules', 'LOCK_ENTRY_INVALID');
  }
  return packageName;
}
function officialTarball(value) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'registry.npmjs.org' && !url.username && !url.password
      && !url.port && !url.search && !url.hash && url.pathname.startsWith('/');
  } catch { return false; }
}
function validIntegrity(value) {
  if (typeof value !== 'string' || !/^sha512-[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  const encoded = value.slice(7), bytes = Buffer.from(encoded, 'base64');
  return bytes.length === 64 && bytes.toString('base64') === encoded;
}
function inspectLock(pin, env) {
  stage = 'lock-resolution'; writeReport();
  const result = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', [
    'install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund', '--save-exact',
    '--package-lock=true', `--registry=${registry}`, '--allow-git=none', '--allow-directory=none',
    '--allow-file=none', '--allow-remote=none'
  ], { cwd: tempRoot, env, encoding: 'buffer', timeout: 180_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true });
  const out = Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.from(result.stdout ?? '');
  const err = Buffer.isBuffer(result.stderr) ? result.stderr : Buffer.from(result.stderr ?? '');
  report.resolution = { exitCode: Number.isInteger(result.status) ? result.status : null,
    errorCode: typeof result.error?.code === 'string' && /^[A-Z0-9_]{1,48}$/.test(result.error.code) ? result.error.code : null,
    elapsedMs: Date.now() - startedAt, stdoutBytes: out.length, stdoutSHA256: hash(out), stderrBytes: err.length, stderrSHA256: hash(err) };
  writeReport();
  requireThat(!result.error && result.status === 0, 'NPM_RESOLUTION_FAILED');
  stage = 'lock-inspection'; writeReport();
  let lockBytes;
  try { lockBytes = readFileSync(path.join(tempRoot, 'package-lock.json')); } catch { throw codeError('LOCK_SHAPE_INVALID'); }
  requireThat(lockBytes.length <= maxLockBytes, 'LOCK_LIMIT');
  let lock;
  try { lock = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(lockBytes)); } catch { throw codeError('LOCK_JSON_INVALID'); }
  requireThat(lock?.lockfileVersion === 3 && lock.packages && typeof lock.packages === 'object'
    && !Array.isArray(lock.packages) && Object.hasOwn(lock.packages, ''), 'LOCK_SHAPE_INVALID');
  const direct = lock.packages[`node_modules/${target.name}`], root = lock.packages[''];
  requireThat(root?.dependencies?.[target.name] === target.version && direct && !direct.link, 'LOCK_DIRECT_MISSING');
  const resolved = `${registry}/${target.name}/-/${target.name}-${target.version}.tgz`;
  requireThat(direct.version === pin.directPackage.version && direct.resolved === resolved
    && direct.resolved === pin.directPackage.resolved && direct.integrity === pin.directPackage.integrity
    && direct.license === pin.directPackage.license && validIntegrity(direct.integrity), 'LOCK_DIRECT_MISMATCH');
  const entries = Object.entries(lock.packages);
  requireThat(entries.length > 1 && entries.length - 1 <= maxLockEntries, 'LOCK_LIMIT');
  const closure = [];
  for (const [location, entry] of entries) {
    if (location === '') continue;
    requireThat(typeof location === 'string' && location.startsWith('node_modules/')
      && !location.includes('\\') && location.split('/').every(part => part && part !== '.' && part !== '..')
      && entry && typeof entry === 'object' && !Array.isArray(entry) && !entry.link, 'LOCK_ENTRY_INVALID');
    const name = packageNameFromLocation(location);
    requireThat(typeof name === 'string' && /^[A-Za-z0-9@._/-]{1,214}$/.test(name)
      && typeof entry.version === 'string' && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(entry.version)
      && officialTarball(entry.resolved) && validIntegrity(entry.integrity), 'LOCK_ENTRY_INVALID');
    const license = typeof entry.license === 'string' && entry.license.length <= 128 && !/[\u0000-\u001f\u007f]/.test(entry.license)
      ? entry.license : 'UNKNOWN_REQUIRES_REVIEW';
    const dependencies = entry.dependencies && typeof entry.dependencies === 'object' && !Array.isArray(entry.dependencies)
      ? Object.entries(entry.dependencies).map(([depName, range]) => {
        requireThat(/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i.test(depName) && typeof range === 'string' && range.length <= 256
          && !/(?:file:|git\+|github:|https?:|workspace:|link:)/i.test(range), 'LOCK_ENTRY_INVALID');
        return { name: depName, range };
      }) : [];
    closure.push({ location, name, version: entry.version, resolved: entry.resolved, integrity: entry.integrity, license,
      hasInstallScript: entry.hasInstallScript === true, optional: entry.optional === true, dev: entry.dev === true,
      dependencies, ownerReviewRequired: true });
  }
  const lockText = new TextDecoder('utf-8', { fatal: true }).decode(lockBytes);
  report.closureSummary = { packageCount: closure.length, unknownLicenseCount: closure.filter(item => item.license === 'UNKNOWN_REQUIRES_REVIEW').length,
    installScriptCount: closure.filter(item => item.hasInstallScript).length, allEntriesRequireOwnerReview: true, entries: closure };
  report.proposedLock = { bytes: lockBytes.length, sha256: hash(lockBytes), exactJSON: lockText };
  report.state = 'proposal-ready-owner-review'; report.phase = 'complete';
  report.checks.push({ name: 'direct-pin-and-bounded-closure-inspected', state: 'passed' });
  writeReport();
}
let startedAt = Date.now();
function run() {
  try {
    assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
    requireThat(process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch'
      && /^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA ?? '') && process.env.GITHUB_RUN_ATTEMPT === '1', 'HOSTED_GUARD_FAILED');
    requireThat(process.version === 'v24.22.3', 'NODE_VERSION_REQUIRED');
    const npm = execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['--version'], { encoding: 'utf8', timeout: 30_000 }).trim();
    requireThat(npm === '11.19.1', 'NPM_VERSION_REQUIRED');
    report.sourceHashes = declaredHashes(sourceFiles); report.dependencyHashes = declaredHashes(dependencyFiles);
    const pin = readPin(); report.directPin = { name: target.name, version: target.version, resolved: pin.directPackage.resolved,
      integrity: pin.directPackage.integrity, license: pin.directPackage.license };
    const runnerTemp = process.env.RUNNER_TEMP;
    requireThat(typeof runnerTemp === 'string' && path.isAbsolute(runnerTemp), 'TEMP_ROOT_INVALID');
    tempRoot = mkdtempSync(path.join(runnerTemp, 'crystal-solar-integrator-lock-'));
    const absolute = path.resolve(tempRoot), tempBase = path.resolve(runnerTemp) + path.sep;
    requireThat(absolute.startsWith(tempBase) && path.basename(absolute).startsWith('crystal-solar-integrator-lock-')
      && statSync(absolute).isDirectory(), 'TEMP_ROOT_INVALID');
    const manifest = { name: 'crystal-solar-integrator-lock-proposal', version: '0.0.0', private: true, license: 'MIT',
      dependencies: { [target.name]: target.version } };
    writeFileSync(path.join(tempRoot, 'package.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
    const env = privateEnvironment(tempRoot); verifySourceControls(tempRoot, env);
    inspectLock(pin, env);
  } catch (error) {
    report.state = 'failed'; report.phase = stage;
    const descriptor = error && typeof error === 'object' ? Object.getOwnPropertyDescriptor(error, 'code') : undefined;
    report.failure = { code: descriptor && 'value' in descriptor && safeCodes.has(descriptor.value) ? descriptor.value : 'PROPOSAL_FAILED' };
    process.exitCode = 1;
  } finally {
    if (tempRoot) {
      try { rmSync(tempRoot, { recursive: true, force: true }); report.cleanup = { temporaryDirectoryRemoved: true }; }
      catch { report.cleanup = { temporaryDirectoryRemoved: false }; report.state = 'failed'; report.phase = 'cleanup'; process.exitCode = 1; }
    }
    if (report.state === 'running') { report.state = 'failed'; report.phase = stage; report.failure = { code: 'PROPOSAL_FAILED' }; process.exitCode = 1; }
    writeReport();
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) run();
