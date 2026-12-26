import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';

const sources = ['packages/applications/src/product-form-cost-context.ts', 'tests/applications/product-form-cost-context.test.ts',
  'scripts/check-product-form-cost-context.mjs', '.github/workflows/product-form-cost-context.yml', 'docs/discovery-contracts.md',
  'packages/candidates/src/terminal-hypotheses.ts'];
const dependencies = ['packages/applications/src/product-cost.ts', 'packages/applications/src/wafer-lot.ts',
  'packages/economics/src/decimal.ts', 'packages/economics/src/evaluate.ts',
  'packages/economics/src/scenario.ts', 'packages/economics/src/replan.ts', 'packages/core/src/material-flow.ts', 'packages/core/src/process.ts',
  'packages/core/src/reaction.ts', 'packages/core/src/rational.ts', 'packages/core/src/composition.ts', 'packages/core/src/species.ts',
  'packages/contracts/src/json.ts', 'packages/contracts/generated/manifest.json', 'packages/contracts/generated/validators.mjs',
  'packages/contracts/schemas/v1/Element.schema.json', 'tests/economics/fixtures.ts', 'tests/material-flow/fixtures.ts',
  'tests/reactions/fixtures.ts', 'tests/composition/fixtures.ts', 'tests/process/fixtures.ts', 'package-lock.json',
  'scripts/acquisition.mjs', 'scripts/bootstrap-policy.mjs', 'scripts/hosted-browser.mjs', 'scripts/workflow-readiness.mjs'];
const sha = value => createHash('sha256').update(value).digest('hex');
const snapshot = files => Object.fromEntries(files.map(file => [file, sha(readFileSync(file))]));
const report = { schema: 1, task: 'cd066-product-form-and-accepted-cost-context', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [], typeDiagnosticCount: null,
  typeDiagnostics: [], limitations: ['All cost/route evidence in this checker is synthetic software fixture data; no CD-066 application or manufacturing acceptance is established.',
    'Product-cost results reuse the issued native economics evaluation. This adapter does not validate scientific candidate properties; pairing remains unavailable.',
    'The thermoelectric-leg profile is one declared route template: exact thermoelectric-leg form with densification and cutting on every target-withdrawal producer ancestry. Other forms and process routes remain unknown.',
    'The film-growth, dense-ceramic densification and thermoelectric-leg templates are bounded software mappings, not universal manufacturing requirements. No yield, current quote, device cost, or market claim is made.'] };
let activeCheck = 'hosted-policy';
function save() { const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) < 262144); mkdirSync('product-form-cost-context-evidence', { recursive: true }); writeFileSync('product-form-cost-context-evidence/report.json', text); }
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  activeCheck = 'input-hashes';
  report.sourceHashes = snapshot(sources);
  report.dependencyHashes = snapshot(dependencies);
  save(); activeCheck = 'strict-types';
  const { default: ts } = await import('typescript');
  const program = ts.createProgram([...sources, ...dependencies].filter(file => file.endsWith('.ts')), { target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false,
    allowImportingTsExtensions: true, resolveJsonModule: true, allowSyntheticDefaultImports: true, types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] });
  const diagnostics = ts.getPreEmitDiagnostics(program); report.typeDiagnosticCount = diagnostics.length;
  report.typeDiagnostics = diagnostics.slice(0, 128).map(item => {
    const relative = item.file && path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/'), position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
    return { code: item.code, ...(relative && !relative.startsWith('../') && /^[A-Za-z0-9_.@/-]{1,512}$/.test(relative) ? { file: relative } : {}),
      ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
  }); save(); assert.equal(diagnostics.length, 0);
  activeCheck = 'synthetic-native-route-and-cost-cases';
  const validators = await import('../packages/contracts/generated/validators.mjs'), { default: Fraction } = await import('fraction.js');
  const { default: Decimal } = await import('decimal.js');
  const contracts = { ...validators, elements: JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum };
  const { runProductFormCostContextChecks } = await import('../tests/applications/product-form-cost-context.test.ts');
  const check = async (name, work) => { assert.ok(/^[A-Za-z0-9 ,.:;()/-]{1,200}$/.test(name)); activeCheck = name; await work(); report.checks.push({ name, state: 'passed' }); save(); };
  await runProductFormCostContextChecks({ Decimal, Fraction, contracts, check });
  assert.equal(report.checks.length, 5);
  activeCheck = 'input-stability';
  assert.deepEqual(snapshot(sources), report.sourceHashes);
  assert.deepEqual(snapshot(dependencies), report.dependencyHashes);
  report.state = 'succeeded';
} catch (error) {
  report.state = 'failed'; report.failure = { check: activeCheck, ...browserErrorMetadata(error), ...(typeof error?.field === 'string' && /^[A-Za-z0-9_.]{1,100}$/.test(error.field) ? { field: error.field } : {}) }; process.exitCode = 1;
}
save();
console.log(JSON.stringify({ state: report.state, checks: report.checks.length, typeDiagnostics: report.typeDiagnosticCount }));
