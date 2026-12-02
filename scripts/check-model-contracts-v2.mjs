import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';
const owned = ['packages/models/src/manifest.ts', 'packages/models/src/admission.ts', 'packages/models/src/coefficients.ts',
  'packages/models/src/sklearn-onnx-adapter.ts', 'tests/models/v2.test.ts', 'tests/models/v2-fixtures.ts', 'tests/models/sklearn-onnx-adapter.test.ts',
  'docs/model-contracts-v2.md', 'scripts/check-model-contracts-v2.mjs', '.github/workflows/model-contracts-v2.yml'];
const legacy = ['packages/models/src/features.ts', 'packages/models/src/domain.ts', 'tests/models/fixtures.ts', 'tests/models/manifest.test.ts',
  'tests/models/admission.test.ts', 'tests/models/domain.test.ts', 'tests/models/features.test.ts', 'tests/models/coefficients.test.ts'];
const dependencies = ['package-lock.json', 'packages/contracts/src/json.ts', 'packages/imports/src/json.ts', 'packages/core/src/composition.ts',
  'packages/core/src/structures.ts', 'packages/core/src/rational.ts', 'packages/contracts/generated/validators.mjs', 'packages/contracts/generated/manifest.json', 'scripts/acquisition.mjs',
  'scripts/bootstrap-policy.mjs', 'scripts/hosted-browser.mjs', 'scripts/hosted-tls.mjs', 'scripts/workflow-readiness.mjs', 'scripts/generate-contracts.mjs'];
const report = { schema: 1, task: 'native-marginal-model-receipt-v2-source-preparation', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY,
  sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  checks: [], limitations: ['All admitted models, coefficients, populations, overlaps, intervals, reference errors and browser/resource receipt entries are explicitly synthetic software fixtures.',
    'Actual existing generated validators and pinned hosted Fraction execute native feature preparation; no independent real dataset, training or browser experiment is performed.',
    'Three-engine receipt fields exercise protocol gates only; fictitious synthetic entries are not measured browser parity or resource results.',
    'Source-family SG/count grouping remains a proxy; actual prototype and arbitrary structural-equivalence audits stay unresolved, never zero.',
    'Marginal procedures/artifacts cannot be pooled or selected after observing evaluation. Parsing counters and hashes is not an independent membership or scientific audit.',
    'No scientific admission, real model approval, public SDK activation, acquisition, additional dependency or source execution is supplied.',
    'ONNX checks use an injected mock runtime and three inert fixture bytes; no sklearn export, ONNX graph or actual ORT/WASM inference executes.',
    'Legacy v1 meaning and output hash preimages remain required. Metadata-only reports contain safe names/codes/positions/counts/hashes, no input/model/source bodies.'] };
let activeCheck = 'hosted-policy';
function save() { mkdirSync('model-v2-evidence', { recursive: true }); const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 262144); writeFileSync('model-v2-evidence/report.json', text); }
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save(); activeCheck = 'strict-legacy-and-versioned-native-model-source';
  const { default: ts } = await import('typescript');
  const program = ts.createProgram([...owned, ...legacy].filter(file => file.endsWith('.ts')), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] });
  const diagnostics = ts.getPreEmitDiagnostics(program); report.typeDiagnosticCount = diagnostics.length;
  report.typeDiagnostics = diagnostics.slice(0, 128).map(item => { const relative = item.file && path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/'),
    file = relative && !relative.startsWith('../') && /^[A-Za-z0-9_.@/-]{1,512}$/.test(relative) ? relative : undefined,
    position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
    return { code: item.code, ...(file ? { file } : {}), ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) }; });
  save(); assert.equal(report.typeDiagnosticCount, 0);
  activeCheck = 'actual-existing-native-services';
  const validators = await import('../packages/contracts/generated/validators.mjs'), { default: Fraction } = await import('fraction.js'), { RationalArithmetic } = await import('../packages/core/src/rational.ts');
  const hash = async text => createHash('sha256').update(text).digest('hex'), services = { contracts: { ...validators,
    elements: JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum }, createArithmetic: () => new RationalArithmetic(Fraction) };
  const { runManifestChecks } = await import('../tests/models/manifest.test.ts'), { runAdmissionChecks } = await import('../tests/models/admission.test.ts'),
    { runDomainChecks } = await import('../tests/models/domain.test.ts'), { runFeatureChecks } = await import('../tests/models/features.test.ts'),
    { runCoefficientChecks } = await import('../tests/models/coefficients.test.ts'), { runSklearnOnnxAdapterChecks } = await import('../tests/models/sklearn-onnx-adapter.test.ts'),
    { runV2PureChecks, runV2FeatureChecks } = await import('../tests/models/v2.test.ts');
  const test = async (name, work) => { assert.ok(typeof name === 'string' && name.length <= 200 && /^[A-Za-z0-9 ,.:;()/-]+$/.test(name)); activeCheck = name;
    await work(); report.checks.push({ name, state: 'passed' }); save(); };
  await runManifestChecks(hash, test); await runAdmissionChecks(hash, test); await runDomainChecks(test); await runFeatureChecks(hash, services, test); await runCoefficientChecks(hash, services, test);
  report.legacyGroups = report.checks.length; assert.equal(report.legacyGroups, 77);
  await runSklearnOnnxAdapterChecks(hash, services, test); report.onnxAdapterGroups = report.checks.length - report.legacyGroups; assert.equal(report.onnxAdapterGroups, 3);
  await runV2PureChecks(hash, test); report.v2PureGroups = report.checks.length - report.legacyGroups - report.onnxAdapterGroups; assert.equal(report.v2PureGroups, 30);
  await runV2FeatureChecks(hash, services, test); report.v2NativeFeatureGroups = report.checks.length - report.legacyGroups - report.onnxAdapterGroups - report.v2PureGroups; assert.equal(report.v2NativeFeatureGroups, 3);
  report.caseCount = report.checks.length; assert.equal(report.caseCount, 113); report.state = 'succeeded';
} catch (error) {
  report.state = 'failed'; report.failure = { check: activeCheck, ...browserErrorMetadata(error),
    ...(typeof error?.field === 'string' && /^[A-Za-z0-9_.]{1,100}$/.test(error.field) ? { field: error.field } : {}) }; process.exitCode = 1;
}
report.sourceHashes = Object.fromEntries([...owned, ...legacy].map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')]));
report.dependencyHashes = Object.fromEntries(dependencies.map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')]));
save();
