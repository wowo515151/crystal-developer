import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';
const files = ['model-pipeline/rbf.py', 'packages/models/src/rbf.ts', 'tests/model-training/test_rbf.py', 'tests/models/rbf.test.ts',
  'docs/model-rbf.md', 'scripts/check-model-rbf.mjs', '.github/workflows/model-rbf.yml'];
const dependencies = ['model-pipeline/ridge.py', 'model-pipeline/formation-training-policy.json', 'packages/contracts/src/json.ts',
  'packages/imports/src/json.ts', 'package-lock.json', 'scripts/acquisition.mjs', 'scripts/bootstrap-policy.mjs', 'scripts/hosted-browser.mjs',
  'scripts/workflow-readiness.mjs', 'data-pipeline/pipeline.py', 'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json'];
const sha = text => createHash('sha256').update(text).digest('hex');
const report = { schema: 1, task: 'bounded-first-party-rbf-numerical-foundation', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY,
  sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID,
  workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [], limitations: [
    'Invented numerical vectors/labels and fictional hand-model metadata only; no real dataset, descriptor facts, fit campaign or scientific accuracy.',
    'Python/TypeScript numerical parity is not measured three-browser parity, memory, latency or physical reference validation.',
    'One output with unassigned units/descriptor semantics; coordinate boxes are numerical support only.',
    'Gaussian basis underflow zero is not a physical zero. No uncertainty or chemical applicability guarantee.',
    'Closed rbf-landmark-f64-v1 is separate from affine/native admitted models; no approval pins, tokens, receipt or SDK activation.',
    'Only existing reviewed hosted TypeScript and first-party Python/builtins run. No acquisition or additional dependency.',
    'Only safe fixed names/codes/positions/counts/hashes return; no fixture/model/input/exception/source bodies.'] };
let activeCheck = 'hosted-policy';
function save() { mkdirSync('model-rbf-evidence', { recursive: true }); const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 262144); writeFileSync('model-rbf-evidence/report.json', text); }
function python(args) {
  const child = spawnSync('/usr/bin/python3', ['-I', '-B', ...args], { timeout: 60000, maxBuffer: 262144, encoding: 'utf8', windowsHide: true });
  report.lastPython = { status: child.status, stdoutBytes: Buffer.byteLength(child.stdout ?? ''), stderrBytes: Buffer.byteLength(child.stderr ?? ''),
    stdoutSHA256: sha(child.stdout ?? ''), stderrSHA256: sha(child.stderr ?? ''), signal: ['SIGTERM', 'SIGKILL'].includes(child.signal) ? child.signal : null };
  save(); assert.equal(child.status, 0); assert.equal(child.error, undefined); return child;
}
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save(); activeCheck = 'strict-native-rbf-numerical-source';
  const { default: ts } = await import('typescript');
  const program = ts.createProgram(files.filter(file => file.endsWith('.ts')), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, types: [], lib: ['lib.es2022.d.ts'] });
  const diagnostics = ts.getPreEmitDiagnostics(program); report.typeDiagnosticCount = diagnostics.length;
  report.typeDiagnostics = diagnostics.slice(0, 128).map(item => { const relative = item.file && path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/'),
    file = relative && !relative.startsWith('../') && /^[A-Za-z0-9_.@/-]{1,512}$/.test(relative) ? relative : undefined,
    position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
    return { code: item.code, ...(file ? { file } : {}), ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) }; });
  save(); assert.equal(diagnostics.length, 0);
  activeCheck = 'existing-exact-hosted-python-image-pin';
  python(['-c', "import importlib.util,json;from pathlib import Path;s=importlib.util.spec_from_file_location('cd_rbf_host_guard',Path('data-pipeline/pipeline.py'));m=importlib.util.module_from_spec(s);s.loader.exec_module(m);p=json.loads(Path('data-pipeline/reviewed-pins.json').read_bytes());m.assert_hosted(p)"]);
  report.pythonPin = JSON.parse(readFileSync('data-pipeline/reviewed-pins.json', 'utf8')).python;
  activeCheck = 'python-independent-decimal-synthetic-tests';
  const unit = python(['-m', 'unittest', 'discover', '-s', 'tests/model-training', '-p', 'test_rbf.py']);
  assert.match(unit.stderr, /Ran 18 tests/); report.pythonGroups = 18;
  activeCheck = 'first-party-synthetic-parity-fixtures';
  const fixture = python(['tests/model-training/test_rbf.py', '--export']);
  assert.ok(Buffer.byteLength(fixture.stdout) <= 131072); const data = JSON.parse(fixture.stdout);
  report.syntheticFixtureSHA256 = sha(fixture.stdout);
  const { runRbfChecks, runRbfParityChecks } = await import('../tests/models/rbf.test.ts');
  const test = async (name, work) => { assert.ok(typeof name === 'string' && name.length <= 200 && /^[A-Za-z0-9 ,.:;()/-]+$/.test(name)); activeCheck = name; await work(); report.checks.push({ name, state: 'passed' }); save(); };
  await runRbfChecks(test); report.nativeGroups = report.checks.length; assert.equal(report.nativeGroups, 13);
  await runRbfParityChecks(data, test); report.parityGroups = report.checks.length - report.nativeGroups; assert.equal(report.parityGroups, 3);
  report.caseCount = report.pythonGroups + report.checks.length; assert.equal(report.caseCount, 34); report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { check: activeCheck, ...browserErrorMetadata(error),
  ...(typeof error?.field === 'string' && /^[A-Za-z0-9_.]{1,100}$/.test(error.field) ? { field: error.field } : {}) }; process.exitCode = 1; }
report.sourceHashes = Object.fromEntries(files.map(file => [file, sha(readFileSync(file))]));
report.dependencyHashes = Object.fromEntries(dependencies.map(file => [file, sha(readFileSync(file))])); save();
