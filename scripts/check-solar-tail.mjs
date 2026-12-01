import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';
const files = ['packages/solar/src/thermal-tail.ts', 'tests/solar/thermal-tail.test.ts', 'tests/solar/thermal-tail-oracles.py',
  'tests/solar/thermal-tail-oracles.json', 'scripts/check-solar-tail.mjs', '.github/workflows/solar-tail.yml', 'docs/solar-thermal-tail.md'];
const dependencies = ['packages/contracts/src/json.ts', 'packages/imports/src/json.ts', 'package-lock.json', 'scripts/acquisition.mjs',
  'scripts/bootstrap-policy.mjs', 'scripts/hosted-browser.mjs', 'scripts/workflow-readiness.mjs', 'data-pipeline/pipeline.py', 'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json'];
const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'exact-rational-coarse-thermal-tail-foundation', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY,
  sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  checks: [], limitations: ['Coarse analytic omitted front-vacuum-hemisphere Planck-tail current upper only, for absorptivity between0and1.',
    'Exact SI constants and supplied binary64 input values interpreted exactly; BigInt proof and least outward finite binary64 conversion.',
    'No entire SLME interval, finite quadrature certificate, experimental uncertainty, spectrum permission, source adoption or public activation.',
    'Independent high precision Decimal series are numerical cross-checks, not the basis of the exact analytic proof.',
    'Only existing hosted TypeScript and first-party Python/builtins execute; no source/data acquisition, dependency addition or algorithm adoption.',
    'Metadata only: fixed names/codes/positions/counts/hashes, no source/input/oracle bodies or exception messages/stacks.'] };
let activeCheck = 'hosted-policy';
function save() { mkdirSync('solar-tail-evidence', { recursive: true }); const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 262144); writeFileSync('solar-tail-evidence/report.json', text); }
function python(args) { const child = spawnSync('/usr/bin/python3', ['-I', '-B', ...args], { timeout: 60000, maxBuffer: 65536, encoding: 'utf8', windowsHide: true });
  report.lastPython = { status: child.status, stdoutBytes: Buffer.byteLength(child.stdout ?? ''), stderrBytes: Buffer.byteLength(child.stderr ?? ''), stdoutSHA256: sha(child.stdout ?? ''), stderrSHA256: sha(child.stderr ?? '') };
  save(); assert.equal(child.error, undefined); assert.equal(child.status, 0); }
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save(); activeCheck = 'strict-native-thermal-tail-source';
  const { default: ts } = await import('typescript');
  const program = ts.createProgram(files.filter(file => file.endsWith('.ts')), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, types: [], lib: ['lib.es2022.d.ts'] });
  const diagnostics = ts.getPreEmitDiagnostics(program); report.typeDiagnosticCount = diagnostics.length;
  report.typeDiagnostics = diagnostics.slice(0, 128).map(item => { const relative = item.file && path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/'),
    file = relative && !relative.startsWith('../') && /^[A-Za-z0-9_.@/-]{1,512}$/.test(relative) ? relative : undefined,
    point = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
    return { code: item.code, ...(file ? { file } : {}), ...(point ? { line: point.line + 1, column: point.character + 1 } : {}) }; });
  save(); assert.equal(diagnostics.length, 0);
  activeCheck = 'existing-reviewed-python-image';
  python(['-c', "import importlib.util,json;from pathlib import Path;s=importlib.util.spec_from_file_location('cd_tail_host',Path('data-pipeline/pipeline.py'));m=importlib.util.module_from_spec(s);s.loader.exec_module(m);m.assert_hosted(json.loads(Path('data-pipeline/reviewed-pins.json').read_bytes()))"]);
  report.pythonPin = JSON.parse(readFileSync('data-pipeline/reviewed-pins.json', 'utf8')).python;
  activeCheck = 'independent-decimal-fraction-oracle-regeneration'; python(['tests/solar/thermal-tail-oracles.py', '--check']);
  const { runThermalTailChecks } = await import('../tests/solar/thermal-tail.test.ts');
  const test = async (name, work) => { assert.ok(typeof name === 'string' && name.length <= 200 && /^[A-Za-z0-9 ,.:;()/-]+$/.test(name)); activeCheck = name; await work(); report.checks.push({ name, state: 'passed' }); save(); };
  await runThermalTailChecks(JSON.parse(readFileSync('tests/solar/thermal-tail-oracles.json', 'utf8')), test);
  report.caseCount = report.checks.length; assert.equal(report.caseCount, 13); report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { check: activeCheck, ...browserErrorMetadata(error),
  ...(typeof error?.field === 'string' && /^[A-Za-z0-9_.]{1,100}$/.test(error.field) ? { field: error.field } : {}) }; process.exitCode = 1; }
report.sourceHashes = Object.fromEntries(files.map(file => [file, sha(readFileSync(file))])); report.dependencyHashes = Object.fromEntries(dependencies.map(file => [file, sha(readFileSync(file))])); save();
