import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { financialPolicy } from '../packages/economics/src/decimal.ts';
import { runEconomicCases } from '../tests/economics/cases.mjs';
const sources = ['packages/economics/src/decimal.ts', 'packages/economics/src/scenario.ts', 'packages/economics/src/evaluate.ts', 'packages/economics/src/replan.ts', 'packages/applications/src/product-cost.ts', 'tests/applications/product-cost.test.ts', 'tests/economics/fixtures.ts', 'tests/economics/cases.mjs', 'scripts/check-economics.mjs', 'docs/economics.md'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const report = { schema: 1, task: 'CD-033-035', kind: 'native-versioned-manufacturing-economics', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, startedAt: new Date().toISOString(), cases: [], stages: {}, policy: financialPolicy,
  references: [{ url: 'https://mikemcl.github.io/decimal.js/', verification: 'Public string constructor, independent clone,80-digit half-even precision, arithmetic/comparison and unrounded toFixed() vs explicit display places verified2026-12-01.' },
    { url: 'https://www.acquisition.gov/far/31.201-1', verification: 'Conceptual direct/indirect cost sum minus allocated credits; not a claim of government-contract allowability.' },
    { url: 'https://www.acquisition.gov/far/31.201-4', verification: 'Conceptual explicit allocation to the relevant cost objective; original engineering scenario definitions govern implementation.' },
    { url: 'https://goldbook.iupac.org/terms/view/E02283/1000', verification: 'Indexed primary extent relation verified2026-12-01. Reverse selected-DAG demands divide by stoichiometric/conditional factors, sum shared inputs and use maximum coproduct extent; actual forward flow remains authoritative.' }],
  limitations: ['Synthetic literal money/flow fixtures only; no current quotes, investment advice, physical synthesis validation or public SDK activation.',
    '80-digit half-even arithmetic is finite precision; only explicit currency display rounds to minor units. Physical uncertainty and model evidence remain separate.',
    'Selected-DAG backward demands aggregate shared inputs and use coproduct max extents; serial batch expansion is bounded to64 operations/512 lots and preserves existing binding proportions. No OR choice, supply optimization or general scheduling.',
    'Known conditional monetary totals and strict physical/rank compatibility are separate; incomplete/unknown estimates never become complete cheap alternatives.'] };
const save = () => { const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024); mkdirSync('economics-evidence', { recursive: true }); writeFileSync('economics-evidence/report.json', text); };
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  const { default: ts } = await import('typescript'); assert.equal(ts.version, '5.9.3');
  const program = ts.createProgram(sources.filter(name => name.endsWith('.ts')), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, allowSyntheticDefaultImports: true,
    types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] });
  report.typeDiagnostics = ts.getPreEmitDiagnostics(program).map(item => ({ code: item.code, file: item.file?.fileName,
    ...(item.file && item.start !== undefined ? (() => { const p = item.file.getLineAndCharacterOfPosition(item.start); return { line: p.line + 1, column: p.character + 1 }; })() : {}), message: ts.flattenDiagnosticMessageText(item.messageText, '\n') })); save(); assert.deepEqual(report.typeDiagnostics, []);
  assert.equal(JSON.parse(readFileSync('node_modules/decimal.js/package.json', 'utf8')).version, '10.6.0');
  assert.equal(JSON.parse(readFileSync('node_modules/fraction.js/package.json', 'utf8')).version, '5.3.4');
  const [{ default: Decimal }, { default: Fraction }, validators] = await Promise.all([import('decimal.js'), import('fraction.js'), import('../packages/contracts/generated/validators.mjs')]);
  const contracts = { elements: JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum, validateComposition: validators.validateComposition, validateProvenance: validators.validateProvenance };
  await runEconomicCases({ Decimal, Fraction, contracts, observe: row => { report.cases.push(row); save(); }, stage: (task, state) => { report.stages[task] = state; save(); } });
  report.sourceHashes = Object.fromEntries([...sources, 'packages/core/src/material-flow.ts', 'packages/core/src/process.ts', 'packages/contracts/generated/manifest.json', 'package-lock.json'].map(name => [name, sha(readFileSync(name))]));
  assert.deepEqual(report.stages, { 'CD-033': 'passed', 'CD-034': 'passed', 'CD-035': 'passed' }); report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.error = { name: error.name, message: String(error.message).slice(0, 8192), stack: String(error.stack).slice(0, 16384) }; process.exitCode = 1; }
report.finishedAt = new Date().toISOString(); save(); console.log(JSON.stringify({ state: report.state, cases: report.cases.length, stages: report.stages, typeDiagnostics: report.typeDiagnostics?.length }));
