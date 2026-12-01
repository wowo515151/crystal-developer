import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { rankingMethods, rankingProfile } from '../packages/ranking/src/ranking.ts';
import { FinancialArithmetic, financialPolicy } from '../packages/economics/src/decimal.ts';
import { EconomicsEngine } from '../packages/economics/src/evaluate.ts';
import { RationalArithmetic } from '../packages/core/src/rational.ts';
import { runRankingChecks } from '../tests/ranking/cases.mjs';
const files = ['packages/ranking/src/ranking.ts', 'packages/ranking/src/specimen-processing.ts', 'tests/ranking/fixtures.ts', 'tests/ranking/cases.mjs', 'scripts/check-ranking.mjs'];
const sha = source => createHash('sha256').update(source).digest('hex');
const report = { schema: 1, task: 'CD-036', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, sourceHashes: Object.fromEntries(files.map(file => [file, sha(readFileSync(file))])), methods: rankingMethods, profile: rankingProfile, decimalPolicy: financialPolicy, checks: [],
  limitations: ['Finite synthetic scalar property/phase/Specimen and declared engineering-economic records; no experimental accuracy, global optimum or arbitrary first-row preference claim.', 'Actual generated/property/flow/economic/producer validators recomputed from source; no caller feasible/financial-status certificate accepted.', 'Specimen identity and exact ordered source processing history are explicit; no Phase/other-Specimen/history transfer is inferred.', 'Nominal objective comparisons preserve source uncertainty; reported-interval constraint policy never assumes an unknown interval has zero width.', 'Unknown/incompatible/financial-partial/conditional rows remain separated; no implicit zero, currency conversion, thermodynamic-to-money blend or hidden equal weights.', 'Hosted probe only; no local dependency execution or public SDK activation.'] };
const save = () => { const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 512 * 1024); mkdirSync('ranking-evidence', { recursive: true }); writeFileSync('ranking-evidence/report.json', text); };
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save(); const { default: ts } = await import('typescript'); assert.equal(ts.version, '5.9.3');
  const program = ts.createProgram(files.filter(file => file.endsWith('.ts')), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] });
  report.typeErrors = ts.getPreEmitDiagnostics(program).map(item => ({ code: item.code, file: item.file?.fileName, ...(item.file && item.start !== undefined ? (() => { const p = item.file.getLineAndCharacterOfPosition(item.start); return { line: p.line + 1, column: p.character + 1 }; })() : {}), message: ts.flattenDiagnosticMessageText(item.messageText, '\n') })); save(); assert.deepEqual(report.typeErrors, [], 'strict ranking/typed fixture semantics');
  const { default: Fraction } = await import('fraction.js'), { default: Decimal } = await import('decimal.js'), validators = await import('../packages/contracts/generated/validators.mjs');
  const contracts = { validateComposition: validators.validateComposition, validateProvenance: validators.validateProvenance, validatePhase: validators.validatePhase, validateStructure: validators.validateStructure, validateSpecimen: validators.validateSpecimen, elements: JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum };
  const services = { contracts, createMoney: () => new FinancialArithmetic(Decimal), createRational: () => new RationalArithmetic(Fraction), economics: new EconomicsEngine(Decimal, Fraction, contracts) };
  const checks = await runRankingChecks(services, check => { report.checks.push(check); save(); }); assert.equal(checks.length, report.checks.length); report.caseCount = checks.length; report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { message: String(error.message).slice(0, 8192), stack: String(error.stack).slice(0, 16384) }; console.error(error); process.exitCode = 1; }
save();
