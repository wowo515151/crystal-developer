import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';
const files = ['packages/models/src/hybrid.ts', 'tests/models/hybrid.test.ts', 'tests/model-training/hybrid_oracle.py',
  'scripts/check-model-hybrid.mjs', '.github/workflows/model-hybrid.yml', 'docs/model-hybrid.md'];
const dependencies = ['packages/contracts/src/json.ts', 'packages/imports/src/json.ts', 'package-lock.json',
  'scripts/acquisition.mjs', 'scripts/bootstrap-policy.mjs', 'scripts/hosted-browser.mjs', 'scripts/workflow-readiness.mjs',
  'data-pipeline/pipeline.py', 'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json'];
const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'compact-linear-rbf-coefficient-evaluator', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY,
  sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID,
  workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [], limitations: [
    'Fixed invented numeric models and vectors only; no real model fitting, scientific accuracy or native authority admission.',
    'Python Decimal90 verifies an independent expression; no three-browser, latency or memory measurement in this check.',
    'Raw support boxes are necessary numeric support, not sufficient chemistry or physical qualification.',
    'Output unit eV/atom declares a coordinate convention; only separate native manifest/receipt can bind reviewed physical target semantics.',
    'Gaussian basis may round to zero; nonzero affine product and preprocessing underflow abstain.',
    'No new dependency. Existing reviewed TypeScript runs only on standard hosted Linux; oracle is first-party Python standard library.'
  ] };
let activeCheck = 'hosted-policy';
function save() { mkdirSync('model-hybrid-evidence', { recursive: true }); const raw = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(raw) <= 262144); writeFileSync('model-hybrid-evidence/report.json', raw); }
function python(args) {
  const child = spawnSync('/usr/bin/python3', ['-I', '-B', ...args], { timeout: 60000, maxBuffer: 131072, encoding: 'utf8', windowsHide: true });
  report.lastPython = { status: child.status, stdoutBytes: Buffer.byteLength(child.stdout ?? ''), stderrBytes: Buffer.byteLength(child.stderr ?? ''),
    stdoutSHA256: sha(child.stdout ?? ''), stderrSHA256: sha(child.stderr ?? '') };
  save(); assert.equal(child.status, 0); assert.equal(child.error, undefined); return child;
}
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  activeCheck = 'strict-linear-rbf-types';
  const { default: ts } = await import('typescript');
  const program = ts.createProgram(files.filter(file => file.endsWith('.ts')), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, types: [], lib: ['lib.es2022.d.ts'] });
  const diagnostics = ts.getPreEmitDiagnostics(program); report.typeDiagnosticCount = diagnostics.length;
  report.typeDiagnostics = diagnostics.slice(0, 128).map(item => {
    const relative = item.file && path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/');
    const position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
    return { code: item.code, ...(relative && !relative.startsWith('../') && /^[A-Za-z0-9_.@/-]{1,512}$/.test(relative) ? { file: relative } : {}),
      ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
  });
  save(); assert.equal(diagnostics.length, 0);
  activeCheck = 'existing-hosted-python-pin';
  python(['-c', "import importlib.util,json;from pathlib import Path;s=importlib.util.spec_from_file_location('cd_hybrid_host_guard',Path('data-pipeline/pipeline.py'));m=importlib.util.module_from_spec(s);s.loader.exec_module(m);p=json.loads(Path('data-pipeline/reviewed-pins.json').read_bytes());m.assert_hosted(p)"]);
  report.pythonPin = JSON.parse(readFileSync('data-pipeline/reviewed-pins.json', 'utf8')).python;
  activeCheck = 'independent-decimal90-fixture';
  const oracle = python(['tests/model-training/hybrid_oracle.py']); report.syntheticFixtureSHA256 = sha(oracle.stdout);
  const fixture = JSON.parse(oracle.stdout);
  const { runHybridChecks, runHybridParity } = await import('../tests/models/hybrid.test.ts');
  const test = async (name, work) => { assert.ok(typeof name === 'string' && /^[A-Za-z0-9 ,.:;()/-]{1,200}$/.test(name)); activeCheck = name; await work(); report.checks.push({ name, state: 'passed' }); save(); };
  await runHybridChecks(test); report.nativeGroups = report.checks.length; assert.equal(report.nativeGroups, 13);
  await runHybridParity(fixture, test); report.parityGroups = report.checks.length - report.nativeGroups; assert.equal(report.parityGroups, 1);
  report.oracleCases = fixture.cases.length; report.caseCount = report.checks.length; assert.equal(report.caseCount, 14); report.state = 'succeeded';
} catch (error) {
  report.state = 'failed'; report.failure = { check: activeCheck, ...browserErrorMetadata(error),
    ...(typeof error?.field === 'string' && /^[A-Za-z0-9_.]{1,100}$/.test(error.field) ? { field: error.field } : {}) }; process.exitCode = 1;
}
report.sourceHashes = Object.fromEntries(files.map(file => [file, sha(readFileSync(file))]));
report.dependencyHashes = Object.fromEntries(dependencies.map(file => [file, sha(readFileSync(file))])); save();
