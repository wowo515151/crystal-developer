import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata, withHostedBrowser } from './hosted-browser.mjs';

const sources = ['packages/models/src/native-rbf.ts', 'packages/models/src/manifest.ts', 'packages/models/src/admission.ts',
  'packages/models/src/features.ts', 'packages/models/src/coefficients.ts', 'packages/models/src/rbf.ts',
  'tests/models-rbf/fixtures.ts', 'tests/models-rbf/deployment.test.ts', 'tests/models-rbf/oracles.py', 'tests/models-rbf/tolerances.json',
  'tests/models-rbf/browser.ts', 'tests/models-rbf/index.html', 'tests/models-rbf/vite.config.mjs',
  'docs/model-rbf.md', 'scripts/check-model-rbf-native.mjs', 'scripts/check-model-rbf.mjs', '.github/workflows/model-rbf-native.yml'];
const legacy = ['tests/models/fixtures.ts', 'tests/models/manifest.test.ts', 'tests/models/admission.test.ts', 'tests/models/domain.test.ts',
  'tests/models/features.test.ts', 'tests/models/coefficients.test.ts', 'tests/models/v2-fixtures.ts', 'tests/models/v2.test.ts'];
const dependencies = ['package-lock.json', 'packages/models/src/domain.ts', 'packages/contracts/generated/manifest.json', 'packages/contracts/generated/validators.mjs',
  'packages/contracts/generated/validators.d.mts', 'packages/contracts/generated/dtos.d.ts',
  'packages/contracts/schemas/v1/Element.schema.json', 'packages/contracts/src/json.ts', 'packages/imports/src/json.ts', 'packages/core/src/composition.ts',
  'packages/core/src/structures.ts', 'packages/core/src/rational.ts', 'model-pipeline/rbf.py', 'model-pipeline/ridge.py', 'tests/model-training/test_rbf.py',
  'scripts/acquisition.mjs', 'scripts/bootstrap-policy.mjs', 'scripts/hosted-browser.mjs', 'scripts/hosted-tls.mjs', 'scripts/generate-contracts.mjs',
  'scripts/workflow-readiness.mjs', 'data-pipeline/pipeline.py', 'data-pipeline/reviewed-pins.json'];
const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'synthetic-native-landmark-rbf-deployment', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY,
  sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  checks: [], limitations: [
    'Every model coefficient, descriptor, target, training/split/source declaration and admission receipt is synthetic software fixture data.',
    'The existing owner authority and opaque tokens are exercised; no real model, source mapping, data rights or scientific accuracy is admitted.',
    'Synthetic receipt browser/resource entries remain fictional protocol fixtures. This report separately records one actual Chromium fixture run.',
    'One scalar output and 32 dimensions/16 landmarks maximum. Browser algebra parity does not validate an equilibrium property or physical model.',
    'Training hashes bind declarations; no membership, target, landmark selection or fitted-training provenance is independently audited here.',
    'Public SDK activation and scientific acceptance stay unavailable. Failed Pchem/source-volume campaigns are unchanged.',
    'Only existing reviewed hosted dependencies execute. No dataset acquisition, new dependency, local browser or local third-party execution.',
    'Report contains safe fixed names, codes, positions, counts and hashes; fixture/model/input/receipt/source bodies remain transient.' ] };
let activeCheck = 'hosted-policy';
function save() { mkdirSync('model-rbf-native-evidence', { recursive: true }); const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 524288); writeFileSync('model-rbf-native-evidence/report.json', text); }
function python(args) {
  const child = spawnSync('/usr/bin/python3', ['-I', '-B', ...args], { timeout: 60000, maxBuffer: 262144, encoding: 'utf8', windowsHide: true });
  report.lastPython = { status: child.status, stdoutBytes: Buffer.byteLength(child.stdout ?? ''), stderrBytes: Buffer.byteLength(child.stderr ?? ''), stdoutSHA256: sha(child.stdout ?? ''), stderrSHA256: sha(child.stderr ?? '') }; save();
  assert.equal(child.status, 0); assert.equal(child.error, undefined); return child;
}
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save(); activeCheck = 'strict-native-and-legacy-source';
  const { default: ts } = await import('typescript');
  const program = ts.createProgram([...sources, ...legacy].filter(file => file.endsWith('.ts')), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true,
    resolveJsonModule: true, allowSyntheticDefaultImports: true, types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] });
  const diagnostics = ts.getPreEmitDiagnostics(program); report.typeDiagnosticCount = diagnostics.length;
  report.typeDiagnostics = diagnostics.slice(0, 128).map(item => {
    const relative = item.file && path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/'), file = relative && !relative.startsWith('../') && /^[A-Za-z0-9_.@/-]{1,512}$/.test(relative) ? relative : undefined,
      position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
    return { code: item.code, ...(file ? { file } : {}), ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
  }); save(); assert.equal(diagnostics.length, 0);
  activeCheck = 'existing-reviewed-python-image';
  python(['-c', "import importlib.util,json;from pathlib import Path;s=importlib.util.spec_from_file_location('cd_rbf_native_guard',Path('data-pipeline/pipeline.py'));m=importlib.util.module_from_spec(s);s.loader.exec_module(m);m.assert_hosted(json.loads(Path('data-pipeline/reviewed-pins.json').read_bytes()))"]);
  report.pythonPin = JSON.parse(readFileSync('data-pipeline/reviewed-pins.json', 'utf8')).python;
  activeCheck = 'independent-decimal90-oracle-tests'; const unit = python(['tests/models-rbf/oracles.py']); assert.match(unit.stderr, /Ran 3 tests/); report.pythonGroups = 3;
  const dataText = python(['tests/models-rbf/oracles.py', '--export']).stdout; assert.ok(Buffer.byteLength(dataText) <= 131072); const data = JSON.parse(dataText);
  report.fixtureSHA256 = sha(dataText); const tolerancesText = readFileSync('tests/models-rbf/tolerances.json', 'utf8'), tolerances = JSON.parse(tolerancesText);
  report.tolerances = tolerances; report.tolerancesSHA256 = sha(tolerancesText);
  const hash = async text => sha(text), test = async (name, work) => { assert.ok(typeof name === 'string' && name.length <= 200 && /^[A-Za-z0-9 ,.:;()/-]+$/.test(name)); activeCheck = name; await work(); report.checks.push({ name, state: 'passed' }); save(); };
  activeCheck = 'actual-generated-native-services';
  const validators = await import('../packages/contracts/generated/validators.mjs'), { default: Fraction } = await import('fraction.js'), { RationalArithmetic } = await import('../packages/core/src/rational.ts');
  const services = { contracts: { ...validators, elements: JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum }, createArithmetic: () => new RationalArithmetic(Fraction) };
  const { runManifestChecks } = await import('../tests/models/manifest.test.ts'), { runAdmissionChecks } = await import('../tests/models/admission.test.ts'), { runDomainChecks } = await import('../tests/models/domain.test.ts'),
    { runFeatureChecks } = await import('../tests/models/features.test.ts'), { runCoefficientChecks } = await import('../tests/models/coefficients.test.ts'), { runV2PureChecks, runV2FeatureChecks } = await import('../tests/models/v2.test.ts');
  await runManifestChecks(hash, test); await runAdmissionChecks(hash, test); await runDomainChecks(test); await runFeatureChecks(hash, services, test); await runCoefficientChecks(hash, services, test);
  await runV2PureChecks(hash, test); await runV2FeatureChecks(hash, services, test); report.legacyGroups = report.checks.length; assert.equal(report.legacyGroups, 110);
  const { runNativeRbfPureChecks, runNativeRbfParityChecks, runNativeRbfFeatureChecks } = await import('../tests/models-rbf/deployment.test.ts');
  await runNativeRbfPureChecks(hash, test); await runNativeRbfParityChecks(data, tolerances, test); await runNativeRbfFeatureChecks(hash, services, data, tolerances, test);
  report.nativeGroups = report.checks.length - report.legacyGroups; assert.equal(report.nativeGroups, 13);
  activeCheck = 'actual-hosted-chromium-synthetic-fixture';
  await withHostedBrowser({ configFile: 'tests/models-rbf/vite.config.mjs', dist: 'dist-model-rbf-native', port: 43189, report, save,
    metadataOnlyErrors: true, secureFixture: true }, async ({ context, url }) => {
      const page = await context.newPage(); await page.goto(url); await page.waitForFunction(() => typeof window.runNativeRbfFixture === 'function');
      const result = await page.evaluate(async ({ data, tolerances }) => window.runNativeRbfFixture(data, tolerances), { data, tolerances });
      assert.equal(result.groups, 13); assert.equal(result.scope, 'synthetic-native-deployment-only-no-scientific-admission');
      assert.deepEqual(result.checks, report.checks.slice(report.legacyGroups).map(item => item.name)); report.chromium = { groups: result.groups, state: 'passed', fixtureSHA256: report.fixtureSHA256, tolerancesSHA256: report.tolerancesSHA256 };
    });
  report.caseCount = report.pythonGroups + report.checks.length + report.chromium.groups; assert.equal(report.caseCount, 139); report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { check: activeCheck, ...browserErrorMetadata(error),
  ...(typeof error?.field === 'string' && /^[A-Za-z0-9_.]{1,100}$/.test(error.field) ? { field: error.field } : {}) }; process.exitCode = 1; }
report.sourceHashes = Object.fromEntries(sources.map(file => [file, sha(readFileSync(file))]));
report.dependencyHashes = Object.fromEntries([...legacy, ...dependencies].map(file => [file, sha(readFileSync(file))])); save();
