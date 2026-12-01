import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
const report = { schema: 1, tasks: ['CD-041', 'CD-042'], state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA,
  sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, startedAt: new Date().toISOString(), checks: [],
  limitations: ['Named finite synthetic native pack fixtures with actual generated/core validators and PackLoader; not deployed fetch or real material quality evidence.', 'Native cooperative budgets/yielding do not establish Worker CPU isolation or activate public SDK capabilities.'] };
const save = () => { const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024); mkdirSync('data-query-evidence', { recursive: true }); writeFileSync('data-query-evidence/report.json', text); };
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  const { default: ts } = await import('typescript'); assert.equal(ts.version, '5.9.3');
  const roots = ['packages/data/src/catalogue.ts', 'packages/data/src/query.ts'];
  const program = ts.createProgram(roots, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], types: [] });
  report.typeDiagnostics = ts.getPreEmitDiagnostics(program).slice(0, 64).map(item => ({ code: item.code, file: item.file?.fileName,
    ...(item.file && item.start !== undefined ? (() => { const p = item.file.getLineAndCharacterOfPosition(item.start); return { line: p.line + 1, column: p.character + 1 }; })() : {}), message: ts.flattenDiagnosticMessageText(item.messageText, '\n') })); save(); assert.deepEqual(report.typeDiagnostics, []);
  const validators = await import('../packages/contracts/generated/validators.mjs'), { default: Fraction } = await import('fraction.js');
  const { RationalArithmetic } = await import('../packages/core/src/rational.ts');
  const { runDataQueryCases } = await import('../tests/data-query/cases.mjs');
  const contracts = { ...validators, elements: JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum };
  await runDataQueryCases(contracts, () => new RationalArithmetic(Fraction), row => { report.checks.push(row); save(); });
  report.caseCount = report.checks.length; report.state = 'succeeded';
  report.sourceHashes = Object.fromEntries([...roots, 'tests/data-query/cases.mjs', 'scripts/check-data-query.mjs', 'packages/core/src/derive.ts', 'packages/data/src/pack.ts',
    'packages/economics/src/scenario.ts', 'recipe-pipeline/semantic-review.ts'].map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')]));
} catch (error) { report.state = 'failed'; report.failure = { code: error?.code ?? 'DATA_QUERY_REJECTED', message: String(error?.message ?? '').slice(0, 4096), stack: String(error?.stack ?? '').slice(0, 8192) }; process.exitCode = 1; }
report.finishedAt = new Date().toISOString(); save();
