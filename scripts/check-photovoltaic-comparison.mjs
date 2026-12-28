import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';
import { captureFileEvidence, inspectActiveWorkbenchClosure, inspectGeneratedClosure } from './photovoltaic-checker-evidence.mjs';

const sources = ['packages/applications/src/photovoltaic-comparison.ts', 'tests/applications/photovoltaic-comparison.test.ts',
  'scripts/check-photovoltaic-comparison.mjs', 'scripts/photovoltaic-checker-evidence.mjs', '.github/workflows/photovoltaic-comparison.yml'];
const dependencies = ['packages/applications/src/product-cost.ts', 'packages/economics/src/decimal.ts', 'packages/economics/src/evaluate.ts',
  'packages/economics/src/scenario.ts', 'packages/models/src/photovoltaic-candidate.ts', 'packages/models/src/admission.ts', 'packages/models/src/manifest.ts',
  'packages/models/src/features.ts', 'packages/core/src/material-flow.ts', 'packages/core/src/process.ts', 'packages/core/src/reaction.ts',
  'packages/models/src/coefficients.ts', 'packages/models/src/composition-descriptors.ts', 'packages/core/src/composition.ts', 'packages/core/src/structures.ts',
  'packages/economics/src/replan.ts', 'packages/core/src/rational.ts', 'tests/models/fixtures.ts', 'tests/models/features.test.ts',
  'tests/economics/fixtures.ts', 'tests/process/fixtures.ts', 'tests/material-flow/fixtures.ts', 'tests/reactions/fixtures.ts', 'tests/composition/fixtures.ts', 'apps/web/src/tutorial.ts',
  'packages/contracts/generated/manifest.json', 'packages/contracts/generated/dtos.d.ts', 'packages/contracts/generated/validators.mjs',
  'packages/contracts/generated/validators.d.mts', 'packages/sdk/generated/crystal.d.ts', 'packages/contracts/schemas/v1/Element.schema.json',
  'packages/contracts/registry.json', 'packages/contracts/errors.json', 'packages/contracts/units.json', 'package-lock.json',
  'scripts/acquisition.mjs', 'scripts/bootstrap-policy.mjs', 'scripts/hosted-browser.mjs', 'scripts/workflow-readiness.mjs',
  'scripts/generate-contracts.mjs', 'scripts/owned-workbench-manifest.json', 'scripts/build-owned-workbench.mjs',
  'scripts/verify-owned-workbench-build.mjs', 'scripts/verify-owned-workbench-serving.mjs', 'scripts/verify-owned-workbench-boot.mjs',
  'solver-pipeline/hosted-owned-serving/profile.json', 'solver-pipeline/hosted-owned-boot/profile.json',
  '.github/workflows/owned-workbench-serving.yml', '.github/workflows/owned-workbench-boot.yml',
  'apps/web/owned-workbench/entry.mjs', 'apps/web/owned-workbench/index.html',
  'apps/web/owned-workbench/absorber-comparison-view.mjs', 'apps/web/owned-workbench/absorber-comparison-example.mjs',
  'packages/sdk/src/absorber-comparison.mjs', 'packages/sdk/src/absorber-comparison-agent.mjs', 'packages/sdk/src/absorber-study.mjs',
  'packages/applications/src/photovoltaic-comparison-boundary.mjs', 'tests/absorber-comparison-view.test.mjs', 'tests/absorber-study.test.mjs',
  'tests/photovoltaic-checker-evidence.test.mjs'];
const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'cd060-photovoltaic-screening-comparison-cost-context', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [], typeDiagnosticCount: null, typeDiagnostics: [],
  checkStatuses: { hostedPolicy: null, strictTypes: null, generatedClosure: null, photovoltaicCases: null, activeWorkbenchClosure: null },
  generatedClosure: null, activeWorkbenchClosure: null, sourceHashes: {}, dependencyHashes: {}, firstFailure: null,
  expectedPhotovoltaicCaseNames: ['composition-only-screening-withholds-cost-and-keeps-device-scope-separate',
    'condition-mismatch-and-composition-mismatched-cost-do-not-produce-comparisons',
    'measured-module-efficiency-and-caller-watt-denominator-are-not-comparison-inputs',
    'duplicate-candidate-identities-and-extra-context-fields-reject',
    'asynchronous-input-mutation-cannot-change-screening-or-cost-basis'],
  limitations: ['All material, route, process, model and measure values in the software checker are synthetic fixtures; no CD-060 scientific or economic acceptance is established.',
    'Model outputs are obtained through the trusted CD-059 adapter. Synthetic scope stays withheld; no measured module-efficiency comparison or gain is computed.',
    'Active-layer area cost reuses an engine-issued process cost evaluation and separately supported density/thickness inputs; it is not complete device/module cost.',
    'Modeled-watt cost remains unavailable unless the exact power denominator from the same SLME reference integration is bound. No separate full-source irradiance is substituted.',
    'No local third-party execution, model/data acquisition, current price lookup or browser parity is performed.'] };
let activeCheck = 'hosted-policy';
function save() { const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) < 262144); mkdirSync('photovoltaic-comparison-evidence', { recursive: true }); writeFileSync('photovoltaic-comparison-evidence/report.json', text); }
function recordFirstFailure(error) {
  if(report.firstFailure)return;
  const raw={name:typeof error?.name==='string'?error.name:'Error',message:typeof error?.message==='string'?error.message.slice(0,4000):'Unknown failure',
    ...(typeof error?.code==='string'?{code:error.code}:{})};
  report.firstFailure={check:activeCheck,raw,metadata:browserErrorMetadata(error)};
  report.failure={check:activeCheck,...browserErrorMetadata(error),rawMessage:raw.message};
}
report.generatedClosure=inspectGeneratedClosure(process.cwd());
report.activeWorkbenchClosure=inspectActiveWorkbenchClosure(process.cwd());
report.checkStatuses.generatedClosure=report.generatedClosure.state;
report.checkStatuses.activeWorkbenchClosure=report.activeWorkbenchClosure.state;
save();
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); report.checkStatuses.hostedPolicy='passed'; save();
  activeCheck='active-workbench-consumer';
  if(report.activeWorkbenchClosure.state!=='verified')throw Object.assign(new Error('Active owned-workbench consumer or serving/boot binding did not validate.'),{code:'ACTIVE_WORKBENCH_CLOSURE_REJECTED'});
  activeCheck='generated-closure';
  if(report.generatedClosure.state!=='verified')throw Object.assign(new Error('Generated contract closure is missing or its committed identity does not match.'),
    {code:report.generatedClosure.state==='missing'?'GENERATED_CLOSURE_MISSING':'GENERATED_CLOSURE_REJECTED'});
  report.checkStatuses.generatedClosure='passed'; save();
  activeCheck='strict-types';
  const { default: ts } = await import('typescript');
  const program = ts.createProgram([...sources, ...dependencies].filter(file => file.endsWith('.ts')), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true,
    resolveJsonModule: true, allowSyntheticDefaultImports: true, types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] });
  const diagnostics = ts.getPreEmitDiagnostics(program); report.typeDiagnosticCount = diagnostics.length;
  report.typeDiagnostics = diagnostics.slice(0, 128).map(item => {
    const relative = item.file && path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/'), position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
    return { code: item.code, ...(relative && !relative.startsWith('../') && /^[A-Za-z0-9_.@/-]{1,512}$/.test(relative) ? { file: relative } : {}),
      ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
  }); report.checkStatuses.strictTypes=diagnostics.length===0?'passed':'failed'; save(); assert.equal(diagnostics.length, 0);
  activeCheck = 'synthetic-trusted-model-and-cost-cases';
  report.checkStatuses.photovoltaicCases='running'; save();
  const validators = await import('../packages/contracts/generated/validators.mjs'), { default: Fraction } = await import('fraction.js'), { RationalArithmetic } = await import('../packages/core/src/rational.ts');
  const { default: Decimal } = await import('decimal.js');
  const contracts = { ...validators, elements: JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum };
  const featureServices = { contracts, createArithmetic: () => new RationalArithmetic(Fraction) };
  const { runPhotovoltaicComparisonChecks } = await import('../tests/applications/photovoltaic-comparison.test.ts');
  const check = async (name, work) => {
    assert.ok(report.expectedPhotovoltaicCaseNames.includes(name),'unexpected photovoltaic case');
    assert.ok(!report.checks.some(item=>item.name===name),'duplicate photovoltaic case');
    activeCheck = name; await work(); report.checks.push({ name, state: 'passed' }); save();
  };
  await runPhotovoltaicComparisonChecks({ hash: async value => sha(value), featureServices, Decimal, Fraction, contracts, check });
  assert.deepEqual(report.checks.map(item=>item.name),report.expectedPhotovoltaicCaseNames,'photovoltaic control coverage changed');
  report.checkStatuses.photovoltaicCases='passed'; report.state = 'succeeded';
} catch (error) {
  report.state = 'failed'; recordFirstFailure(error);
  if(activeCheck==='hosted-policy')report.checkStatuses.hostedPolicy='failed';
  else if(activeCheck==='strict-types')report.checkStatuses.strictTypes='failed';
  else if(activeCheck==='generated-closure')report.checkStatuses.generatedClosure='failed';
  else if(activeCheck==='active-workbench-consumer')report.checkStatuses.activeWorkbenchClosure='failed';
  else if(activeCheck==='synthetic-trusted-model-and-cost-cases'||report.expectedPhotovoltaicCaseNames.includes(activeCheck))report.checkStatuses.photovoltaicCases='failed';
  process.exitCode = 1;
}
report.sourceHashes=captureFileEvidence(process.cwd(),sources);
report.dependencyHashes=captureFileEvidence(process.cwd(),dependencies);
save();
console.log(JSON.stringify({ state: report.state, checks: report.checks.length, typeDiagnostics: report.typeDiagnosticCount,
  generatedClosure:report.generatedClosure.state, activeWorkbenchClosure:report.activeWorkbenchClosure.state,
  firstFailure:report.firstFailure?.raw??null }));
