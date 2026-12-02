import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const target = { name: 'onnxruntime-web', version: '1.31.1' };
const registry = 'https://registry.npmjs.org';
const reportPath = path.join(root, 'onnx-wasm-pilot-lock-evidence/report.json');
const maxBytes = 196608;
const controls = { 'allow-git': 'none', 'allow-directory': 'none', 'allow-file': 'none', 'allow-remote': 'none' };
const report = { schema: 1, task: 'private-onnxruntime-web-lock-metadata-proposal', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY ?? null, sourceCommit: process.env.GITHUB_SHA ?? null,
  sourceRef: process.env.GITHUB_REF ?? null, workflowRunId: process.env.GITHUB_RUN_ID ?? null,
  workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null,
  packageInstall: false, packageTarballFetch: false, lifecycleScripts: false, thirdPartyCodeExecution: false,
  sourceControls: controls, directPin: target, registry, checks: [], limitations: [
    'This phase resolves registry package metadata into a bounded private npm lock proposal only; it does not fetch tarballs, install packages, run package scripts, or load candidate code.',
    'The proposed transitive closure, licenses, integrity values and install-script flags require parent review before any separate acquisition or execution workflow.',
    'This private pilot proposal is not an application or product dependency and grants no redistribution clearance for the runtime package or its bundled notices.'] };
let temporary = null;

function hash(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function save() {
  mkdirSync(path.dirname(reportPath), { recursive: true });
  const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n');
  assert.ok(bytes.length <= maxBytes, 'bounded JSON report');
  writeFileSync(reportPath, bytes);
}
function packageName(location) {
  const parts = location.split('/');
  let index = 0, last = null;
  while (index < parts.length) {
    assert.equal(parts[index++], 'node_modules');
    const first = parts[index++];
    assert.ok(first && first !== '.' && first !== '..');
    last = first.startsWith('@') ? `${first}/${parts[index++]}` : first;
    assert.ok(last && (!last.includes('@') || /^@[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(last)));
    if (index < parts.length) assert.equal(parts[index], 'node_modules');
  }
  return last;
}
function officialRegistryTarball(value) {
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
function inspectLock(lock) {
  assert.equal(lock.lockfileVersion, 3);
  assert.ok(lock.packages && typeof lock.packages === 'object' && !Array.isArray(lock.packages));
  assert.equal(lock.packages['']?.dependencies?.[target.name], target.version);
  const direct = lock.packages[`node_modules/${target.name}`];
  assert.equal(direct?.version, target.version);
  assert.ok(officialRegistryTarball(direct?.resolved));
  assert.ok(validIntegrity(direct?.integrity));
  const entries = Object.entries(lock.packages).filter(([location]) => location !== '');
  assert.ok(entries.length > 0 && entries.length <= 256);
  const closure = entries.map(([location, entry]) => {
    assert.ok(location.startsWith('node_modules/') && !entry.link);
    assert.match(entry.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
    assert.ok(officialRegistryTarball(entry.resolved));
    assert.ok(validIntegrity(entry.integrity));
    const license = typeof entry.license === 'string' && entry.license.length <= 128 ? entry.license : 'UNKNOWN_REQUIRES_REVIEW';
    const dependencies = Object.entries(entry.dependencies ?? {}).map(([name, range]) => {
      assert.ok(/^(?:@[A-Za-z0-9._-]+\/)?[A-Za-z0-9._-]+$/.test(name));
      assert.ok(typeof range === 'string' && range.length <= 256 && !/(?:file:|git\+|github:|https?:|workspace:|link:)/i.test(range));
      return { name, range };
    });
    return { location, name: packageName(location), version: entry.version, resolved: entry.resolved,
      integrity: entry.integrity, license, hasInstallScript: entry.hasInstallScript === true,
      optional: entry.optional === true, dependencies };
  }).sort((a, b) => a.location.localeCompare(b.location));
  report.closureSummary = { packages: closure.length,
    unknownLicenseCount: closure.filter(item => item.license === 'UNKNOWN_REQUIRES_REVIEW').length,
    installScriptCount: closure.filter(item => item.hasInstallScript).length,
    entries: closure, allEntriesRequireParentReview: true };
}

function run() {
  try {
    assertHostedEnvironment();
    assertNoRootExtensions(process.cwd());
    assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
    assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
    assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
    assert.equal(process.env.GITHUB_WORKFLOW_REF,
      'wowo515151/crystal-developer/.github/workflows/onnx-wasm-pilot-npm-lock-proposal.yml@refs/heads/main');
    assert.equal(process.env.HOSTED_EXECUTION_AUTHORIZED, 'true');
    assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/);
    assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
    assert.equal(process.version, 'v24.22.3');
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const npmVersion = spawnSync(npm, ['--version'], { encoding: 'utf8', timeout: 30000, windowsHide: true });
    assert.ok(!npmVersion.error && npmVersion.status === 0);
    assert.equal(npmVersion.stdout.trim(), '11.19.1');
    report.node = process.version;
    report.npm = npmVersion.stdout.trim();
    const pin = JSON.parse(readFileSync(path.join(root, 'model-pipeline/onnx-wasm-pilot/package.json'), 'utf8'));
    assert.equal(pin.private, true);
    assert.equal(pin.dependencies?.[target.name], target.version);
    report.sourceHashes = {
      'model-pipeline/onnx-wasm-pilot/package.json': hash(readFileSync(path.join(root, 'model-pipeline/onnx-wasm-pilot/package.json'))),
      'scripts/propose-onnx-wasm-pilot-lock.mjs': hash(readFileSync(fileURLToPath(import.meta.url))),
      'scripts/acquisition.mjs': hash(readFileSync(path.join(root, 'scripts/acquisition.mjs'))),
      'scripts/bootstrap-policy.mjs': hash(readFileSync(path.join(root, 'scripts/bootstrap-policy.mjs'))),
      '.github/workflows/onnx-wasm-pilot-npm-lock-proposal.yml': hash(readFileSync(path.join(root, '.github/workflows/onnx-wasm-pilot-npm-lock-proposal.yml'))),
    };
    const tempBase = path.resolve(process.env.RUNNER_TEMP) + path.sep;
    temporary = mkdtempSync(path.join(process.env.RUNNER_TEMP, 'crystal-onnx-wasm-lock-'));
    assert.ok(path.resolve(temporary).startsWith(tempBase));
    writeFileSync(path.join(temporary, 'package.json'), JSON.stringify({ name: 'crystal-private-onnx-wasm-pilot',
      version: '0.0.0', private: true, license: 'MIT', packageManager: 'npm@11.19.1',
      dependencies: { [target.name]: target.version } }), { flag: 'wx' });
    const userConfig = path.join(temporary, 'user.npmrc'), globalConfig = path.join(temporary, 'global.npmrc');
    writeFileSync(userConfig, `registry=${registry}\nignore-scripts=true\naudit=false\nfund=false\n` +
      Object.entries(controls).map(([name, value]) => `${name}=${value}`).join('\n') + '\n', { flag: 'wx' });
    writeFileSync(globalConfig, '', { flag: 'wx' });
    const env = { ...process.env, NPM_CONFIG_USERCONFIG: userConfig, NPM_CONFIG_GLOBALCONFIG: globalConfig,
      NPM_CONFIG_CACHE: path.join(temporary, 'cache'), NPM_CONFIG_REGISTRY: registry,
      NPM_CONFIG_IGNORE_SCRIPTS: 'true', NPM_CONFIG_AUDIT: 'false', NPM_CONFIG_FUND: 'false' };
    for (const [name, value] of Object.entries(controls)) env[`NPM_CONFIG_${name.replaceAll('-', '_').toUpperCase()}`] = value;
    for (const name of Object.keys(controls)) {
      const control = npmConfig(npm, temporary, env, name);
      assert.equal(control, 'none');
      report.checks.push({ name: `source-control-${name}`, state: 'passed' });
    }
    save();
    report.phase = 'metadata-lock-resolution';
    const result = spawnSync(npm, ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund',
      '--save-exact', '--package-lock=true', `--registry=${registry}`, ...Object.entries(controls).map(([key, value]) => `--${key}=${value}`)],
    { cwd: temporary, env, encoding: 'buffer', timeout: 180000, maxBuffer: maxBytes, windowsHide: true });
    report.resolution = { exitCode: Number.isInteger(result.status) ? result.status : null,
      errorCode: typeof result.error?.code === 'string' && /^[A-Z0-9_]{1,48}$/.test(result.error.code) ? result.error.code : null,
      stdoutBytes: result.stdout?.length ?? 0, stderrBytes: result.stderr?.length ?? 0 };
    assert.ok(!result.error && result.status === 0);
    const lockBytes = readFileSync(path.join(temporary, 'package-lock.json'));
    assert.ok(lockBytes.length <= maxBytes);
    const lock = JSON.parse(lockBytes.toString('utf8'));
    inspectLock(lock);
    report.proposedLock = { bytes: lockBytes.length, sha256: hash(lockBytes), exactJSON: lockBytes.toString('utf8') };
    report.state = 'metadata-only-lock-proposal-ready-for-parent-review';
    report.checks.push({ name: 'exact-private-lock-closure-inspected', state: 'passed' });
  } catch (error) {
    report.state = 'failed';
    report.failure = { code: error && typeof error === 'object' && 'code' in error && /^[A-Z0-9_]{1,48}$/.test(error.code)
      ? error.code : 'LOCK_PROPOSAL_FAILED' };
    process.exitCode = 1;
  } finally {
    if (temporary) {
      try { rmSync(temporary, { recursive: true, force: true }); report.cleanup = { metadataTempRemoved: true }; }
      catch { report.cleanup = { metadataTempRemoved: false }; report.state = 'failed'; process.exitCode = 1; }
    }
    if (report.state === 'running') { report.state = 'failed'; report.failure = { code: 'LOCK_PROPOSAL_INCOMPLETE' }; process.exitCode = 1; }
    save();
  }
}

function npmConfig(npm, cwd, env, name) {
  const result = spawnSync(npm, ['config', 'get', name], { cwd, env, encoding: 'utf8', timeout: 30000, windowsHide: true });
  assert.equal(result.status, 0);
  return result.stdout.trim();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) run();
