import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { failureEvidence, observationEvidence } from '../tests/r1-native/evidence.mjs';

const report = {
  schema: 1, task: 'CD-043-native-R1-candidate', kind: 'actual-source-controller-QuickJS-native-profile',
  state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY,
  sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  startedAt: new Date().toISOString(), checks: [], referenceExecuted: false,
  limitations: [
    'Candidate local native profile only. Global registry/public activation is unchanged.',
    'Actual first-party synthetic source JSON, native validators/planner/flow/economics/ranking and pinned TypeScript/QuickJS run on the approved hosted runner.',
    'Hosted in-process controller/QuickJS execution does not establish browser Worker hard-stop isolation, concrete UI rendering or current deployed-origin behavior.',
    'Prior artifacts retain immutable data/provenance but never acquire private eligibility sources merely from DTO flags or hashes.',
  ],
};
const files = [
  'apps/headless/src/r1-contracts.ts', 'apps/headless/src/r1-state.ts',
  'apps/headless/src/r1-process.ts', 'apps/headless/src/r1-science.ts',
  'apps/headless/src/r1-native.ts', 'packages/runner/src/bridge.ts',
  'tests/r1-native/fixture.mjs', 'tests/r1-native/cases.mjs', 'tests/r1-native/evidence.mjs',
  'tests/r1-native/view-cases.mjs',
  'tests/contracts/r1-reference.ts', 'tests/contracts/r1-reference.json',
  'scripts/check-r1-native.mjs', 'docs/r1-native.md',
];
const save = () => {
  const text = JSON.stringify(report, null, 2) + '\n';
  assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024);
  mkdirSync('r1-native-evidence', { recursive: true });
  writeFileSync('r1-native-evidence/report.json', text);
};
try {
  report.phase = 'guards';
  assertHostedEnvironment();
  assertNoRootExtensions(process.cwd());
  save();
  // No dependency/generated executable is imported before both environment/root guards.
  const { default: ts } = await import('typescript');
  report.phase = 'strict';
  assert.equal(ts.version, '5.9.3');
  const roots = files.filter(file => file.endsWith('.ts') && !file.includes('r1-reference'));
  const program = ts.createProgram(roots, {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false,
    allowImportingTsExtensions: true, resolveJsonModule: true,
    allowSyntheticDefaultImports: true, types: [],
    lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'],
  });
  report.typeDiagnostics = ts.getPreEmitDiagnostics(program).slice(0, 100).map(item => ({
    code: item.code, file: item.file?.fileName,
    ...(item.file && item.start !== undefined ? {
      line: item.file.getLineAndCharacterOfPosition(item.start).line + 1,
      column: item.file.getLineAndCharacterOfPosition(item.start).character + 1,
    } : {}),
    message: ts.flattenDiagnosticMessageText(item.messageText, '\n'),
  }));
  save();
  assert.deepEqual(report.typeDiagnostics, []);
  report.phase = 'hosted-native-fixtures';
  const validators = await import('../packages/contracts/generated/validators.mjs');
  const { default: Fraction } = await import('fraction.js');
  const { default: Decimal } = await import('decimal.js');
  const { newQuickJSWASMModuleFromVariant } = await import('quickjs-emscripten-core');
  const { default: variant } = await import('@jitl/quickjs-wasmfile-release-sync');
  const { loadCompilerPolicyInputs } = await import('./check-compiler-policy.mjs');
  const compiler = await loadCompilerPolicyInputs();
  const { runR1NativeCases } = await import('../tests/r1-native/cases.mjs');
  const contracts = {
    ...validators,
    elements: JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum,
  };
  await runR1NativeCases({
    validators: contracts, Fraction, Decimal, ...compiler,
    createVM: () => newQuickJSWASMModuleFromVariant(variant),
    onCaseStart: name => { report.currentCase = name; delete report.currentCheckpoint; },
    onCheckpoint: name => {
      if (!/^[a-z0-9-]{1,100}$/.test(name)) throw new Error('Invalid checkpoint metadata');
      report.currentCheckpoint = name;
    },
  }, row => {
    report.checks.push(observationEvidence(row));
    if (row.name === 'exact-original-reference-real-typescript-controller-quickjs-native-broker') {
      report.referenceExecuted = true;
    }
    save();
  });
  assert.equal(report.referenceExecuted, true);
  report.sourceHashes = Object.fromEntries(files.map(file => [file,
    createHash('sha256').update(readFileSync(file)).digest('hex')]));
  report.caseCount = report.checks.length;
  report.state = 'succeeded';
} catch (error) {
  report.state = 'failed';
  report.failure = failureEvidence(error);
  process.exitCode = 1;
}
report.finishedAt = new Date().toISOString();
save();
console.log(JSON.stringify({ state: report.state, cases: report.checks.length,
  strictDiagnostics: report.typeDiagnostics?.length, referenceExecuted: report.referenceExecuted }));
