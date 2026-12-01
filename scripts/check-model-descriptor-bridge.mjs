import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';

const sources = ['packages/models/src/manifest.ts', 'packages/models/src/features.ts', 'tests/model-descriptor-bridge/preregistration.json',
  'tests/model-descriptor-bridge/fixtures.ts', 'tests/model-descriptor-bridge/bridge.test.ts', 'docs/model-descriptor-bridge.md',
  'scripts/check-model-descriptor-bridge.mjs', '.github/workflows/model-descriptor-bridge.yml'];
const dependencies = ['packages/models/src/composition-descriptors.ts', 'model-pipeline/composition-descriptors.py', 'tests/model-training/test_composition_descriptors.py',
  'tests/models/composition-descriptors.test.ts', 'packages/models/src/admission.ts', 'packages/models/src/coefficients.ts', 'packages/models/src/native-rbf.ts', 'packages/models/src/rbf.ts',
  'tests/models/fixtures.ts', 'tests/models/v2-fixtures.ts', 'tests/models/features.test.ts', 'tests/models-rbf/fixtures.ts',
  'packages/candidates/src/proposals.ts', 'tests/candidates/fixtures.ts',
  'packages/contracts/generated/manifest.json', 'packages/contracts/generated/validators.mjs', 'packages/contracts/generated/validators.d.mts', 'packages/contracts/generated/dtos.d.ts',
  'packages/contracts/schemas/v1/Element.schema.json', 'packages/contracts/schemas/v1/Composition.schema.json', 'packages/contracts/src/json.ts', 'packages/imports/src/json.ts',
  'packages/core/src/composition.ts', 'packages/core/src/structures.ts', 'packages/core/src/rational.ts', 'package-lock.json',
  'scripts/check-composition-descriptors.mjs', 'scripts/check-model-rbf-native.mjs', 'scripts/acquisition.mjs', 'scripts/bootstrap-policy.mjs', 'scripts/hosted-browser.mjs',
  'scripts/workflow-readiness.mjs', 'scripts/generate-contracts.mjs', 'data-pipeline/pipeline.py', 'data-pipeline/reviewed-pins.json'];
const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'native-fixed-composition-descriptor-feature-bridge', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY,
  sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  checks: [], limitations: [
    'Feature-equivalence software bridge only. All admitted models, predictions, owner pins and receipt measurements in these fixtures are invented synthetic data.',
    'The existing atomic-number-stoichiometry-v1 implementation and exact accepted profile hash/order/tolerance are reused without a new descriptor derivation or atomic-property table.',
    'Actual generated Composition validation and injected RationalArithmetic normalize explicit inputs before the unchanged native profile computes its closed ratio projection.',
    'Raw profile/vector flags cannot grant authority. Existing model/feature/receipt hashes and exact owner approval pins still bind semantics and preprocessing.',
    'No real fitted model, scientific accuracy, source-volume adoption, public SDK activation, new data rights or property inference is supplied.',
    'This checker exercises native Node preparation. The preceding native-RBF checker separately repeats existing native tests in actual Chromium; it does not measure this new bridge in every browser.',
    'Only existing reviewed hosted dependencies execute. Reports retain bounded safe names, codes, positions, counts and hashes; fixture/input/model/source bodies remain transient.' ] };
let activeCheck = 'hosted-policy';
function save() { mkdirSync('model-descriptor-bridge-evidence', { recursive: true }); const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 262144); writeFileSync('model-descriptor-bridge-evidence/report.json', text); }
function python(args) {
  const child = spawnSync('/usr/bin/python3', ['-I', '-B', ...args], { timeout: 60000, maxBuffer: 262144, encoding: 'utf8', windowsHide: true });
  report.lastPython = { status: child.status, stdoutBytes: Buffer.byteLength(child.stdout ?? ''), stderrBytes: Buffer.byteLength(child.stderr ?? ''), stdoutSHA256: sha(child.stdout ?? ''), stderrSHA256: sha(child.stderr ?? '') }; save();
  assert.equal(child.status, 0); assert.equal(child.error, undefined); return child;
}
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save(); activeCheck = 'manifest-bound-generated-contracts';
  const generated = JSON.parse(readFileSync('packages/contracts/generated/manifest.json', 'utf8'));
  report.generatedArtifacts = Object.fromEntries(['packages/contracts/generated/validators.mjs', 'packages/contracts/generated/validators.d.mts', 'packages/contracts/generated/dtos.d.ts'].map(file => {
    const value = sha(readFileSync(file)); assert.equal(value, generated.outputHashes[file]); return [file, { sha256: value, manifestBound: true }];
  }));
  activeCheck = 'strict-native-composition-descriptor-bridge'; const { default: ts } = await import('typescript');
  const program = ts.createProgram(sources.filter(file => file.endsWith('.ts')), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] });
  const diagnostics = ts.getPreEmitDiagnostics(program); report.typeDiagnosticCount = diagnostics.length;
  report.typeDiagnostics = diagnostics.slice(0, 128).map(item => {
    const relative = item.file && path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/'), file = relative && !relative.startsWith('../') && /^[A-Za-z0-9_.@/-]{1,512}$/.test(relative) ? relative : undefined,
      position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
    return { code: item.code, ...(file ? { file } : {}), ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
  }); save(); assert.equal(diagnostics.length, 0);
  activeCheck = 'reviewed-hosted-python-image';
  python(['-c', "import importlib.util,json;from pathlib import Path;s=importlib.util.spec_from_file_location('cd_bridge_host_guard',Path('data-pipeline/pipeline.py'));m=importlib.util.module_from_spec(s);s.loader.exec_module(m);m.assert_hosted(json.loads(Path('data-pipeline/reviewed-pins.json').read_bytes()))"]);
  const fixtureText = python(['tests/model-training/test_composition_descriptors.py', '--export']).stdout; assert.ok(Buffer.byteLength(fixtureText) <= 65536);
  const parity = JSON.parse(fixtureText), preregText = readFileSync('tests/model-descriptor-bridge/preregistration.json', 'utf8'), prereg = JSON.parse(preregText);
  report.syntheticFixtureSHA256 = sha(fixtureText); report.preregistrationSHA256 = sha(preregText); report.profileSHA256 = prereg.profileSHA256;
  assert.equal(prereg.profileTolerance, 2e-13); assert.deepEqual(parity.featureNames, prereg.featureNames); assert.equal(parity.profileSHA256, prereg.profileSHA256);
  assert.deepEqual(prereg.acceptedAtomicCountBases, ['atom-count-ratio', 'fully expanded ordered cell site counts']);
  const hash = async text => sha(text), elementText = readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8');
  const test = async (name, work) => { assert.ok(typeof name === 'string' && name.length <= 200 && /^[A-Za-z0-9 ,.:;()/-]+$/.test(name)); activeCheck = name; await work(); report.checks.push({ name, state: 'passed' }); save(); };
  const { runDescriptorBridgePureChecks, runDescriptorBridgeNativeChecks } = await import('../tests/model-descriptor-bridge/bridge.test.ts');
  await runDescriptorBridgePureChecks(hash, test); report.pureGroups = report.checks.length; assert.equal(report.pureGroups, 4);
  activeCheck = 'actual-generated-validator-and-native-rational-services';
  const validators = await import('../packages/contracts/generated/validators.mjs'), { default: Fraction } = await import('fraction.js'), { RationalArithmetic } = await import('../packages/core/src/rational.ts');
  const services = { contracts: { ...validators, elements: JSON.parse(elementText).enum }, Fraction, createArithmetic: () => new RationalArithmetic(Fraction) };
  await runDescriptorBridgeNativeChecks(hash, elementText, services, parity, test); report.nativeGroups = report.checks.length - report.pureGroups; assert.equal(report.nativeGroups, 9);
  report.caseCount = report.checks.length; assert.equal(report.caseCount, 13); report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { check: activeCheck, ...browserErrorMetadata(error),
  ...(typeof error?.field === 'string' && /^[A-Za-z0-9_.]{1,100}$/.test(error.field) ? { field: error.field } : {}) }; process.exitCode = 1; }
report.sourceHashes = Object.fromEntries(sources.map(file => [file, sha(readFileSync(file))])); report.dependencyHashes = Object.fromEntries(dependencies.map(file => [file, sha(readFileSync(file))])); save();
