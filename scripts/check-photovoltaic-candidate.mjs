import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';

const sources = ['packages/models/src/photovoltaic-candidate.ts', 'tests/models/photovoltaic-candidate.test.ts', 'scripts/check-photovoltaic-candidate.mjs', '.github/workflows/photovoltaic-candidate.yml'];
const dependencies = ['packages/models/src/admission.ts', 'packages/models/src/manifest.ts', 'packages/models/src/features.ts', 'packages/models/src/coefficients.ts',
  'packages/models/src/domain.ts', 'tests/models/fixtures.ts', 'tests/models/features.test.ts', 'packages/core/src/composition.ts', 'packages/core/src/structures.ts',
  'packages/contracts/generated/manifest.json', 'packages/contracts/generated/validators.mjs', 'packages/contracts/schemas/v1/Element.schema.json', 'package-lock.json', 'scripts/acquisition.mjs', 'scripts/bootstrap-policy.mjs',
  'scripts/hosted-browser.mjs', 'scripts/workflow-readiness.mjs'];
const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'cd059-photovoltaic-result-adapter-contract', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY,
  sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  checks: [], limitations: ['All admitted model/data/receipt values are synthetic software fixtures; no result is scientifically supported.',
    'Composition-input model results cannot distinguish polymorphs, crystal structures, morphology or orientation-dependent behavior.',
    'No independent model exists to exercise positive calibrated interval display. Synthetic calibration metadata is retained while the interval and value remain withheld.',
    'No local third-party execution, model artifact acquisition, training, or browser scientific parity is performed.'] };
let activeCheck = 'hosted-policy';
function save() { mkdirSync('photovoltaic-candidate-evidence', { recursive: true }); const raw = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(raw) < 262144); writeFileSync('photovoltaic-candidate-evidence/report.json', raw); }
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save(); activeCheck = 'strict-pv-types';
  const { default: ts } = await import('typescript');
  const program = ts.createProgram([...sources, ...dependencies].filter(file => file.endsWith('.ts')), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true,
    resolveJsonModule: true, allowSyntheticDefaultImports: true, types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] });
  const diagnostics = ts.getPreEmitDiagnostics(program); report.typeDiagnosticCount = diagnostics.length;
  report.typeDiagnostics = diagnostics.slice(0, 128).map(item => {
    const relative = item.file && path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/'), position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
    return { code: item.code, ...(relative && !relative.startsWith('../') && /^[A-Za-z0-9_.@/-]{1,512}$/.test(relative) ? { file: relative } : {}),
      ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
  }); save(); assert.equal(diagnostics.length, 0);
  activeCheck = 'native-trusted-feature-and-model-result-consumption';
  const validators = await import('../packages/contracts/generated/validators.mjs'), { default: Fraction } = await import('fraction.js'), { RationalArithmetic } = await import('../packages/core/src/rational.ts');
  const services = { contracts: { ...validators, elements: JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum }, createArithmetic: () => new RationalArithmetic(Fraction) };
  const { runPhotovoltaicCandidateChecks } = await import('../tests/models/photovoltaic-candidate.test.ts');
  const test = async (name, work) => { assert.ok(typeof name === 'string' && /^[A-Za-z0-9 ,.:;()/-]{1,200}$/.test(name)); activeCheck = name; await work(); report.checks.push({ name, state: 'passed' }); save(); };
  await runPhotovoltaicCandidateChecks(async value => sha(value), services, test); assert.equal(report.checks.length, 9); report.state = 'succeeded';
} catch (error) {
  report.state = 'failed'; report.failure = { check: activeCheck, ...browserErrorMetadata(error), ...(typeof error?.field === 'string' && /^[A-Za-z0-9_.]{1,100}$/.test(error.field) ? { field: error.field } : {}) }; process.exitCode = 1;
}
report.sourceHashes = Object.fromEntries(sources.map(file => [file, sha(readFileSync(file))]));
report.dependencyHashes = Object.fromEntries(dependencies.map(file => [file, sha(readFileSync(file))])); save();
