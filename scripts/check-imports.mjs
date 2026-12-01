import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';
import { ImportError } from '../packages/imports/src/json.ts';
const files = ['packages/imports/src/types.ts', 'packages/imports/src/json.ts', 'packages/imports/src/services.ts', 'packages/imports/src/hypothesis.ts', 'packages/imports/src/experiment.ts', 'packages/imports/src/ledger.ts', 'tests/imports/fixtures.ts', 'tests/imports/cases.ts', 'scripts/check-imports.mjs'];
const report = { schema: 1, task: 'CD-050', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [], limitations: ['Actual generated/native structure/property/reaction/process/scenario/project/artifact validators with pinned hosted arithmetic; no imported schema compilation, code execution or remote fetch.', 'Synthetic data-only saved-run fixture reconstructs the production resolver API; it does not claim actual experimental validation or VM execution.', 'Every imported source remains user_input/unreviewed/quarantined; no planner/native eligibility or model update is issued.', 'No UI, SDK, public protocol or CIF normalization activation. Experimental evidence never replaces prior predictions.', 'Reports contain names/codes/positions/counts/hashes only; no source, emitted code, note/attachment body or scientific file payload.'] };
let activeCheck = 'hosted-policy';
function save() { mkdirSync('imports-evidence', { recursive: true }); const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 512 * 1024); writeFileSync('imports-evidence/report.json', text); }
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save(); activeCheck = 'strict-imports-and-native-fixtures';
  const { default: ts } = await import('typescript');
  const program = ts.createProgram(files.filter(file => file.endsWith('.ts')), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] });
  report.typeDiagnostics = ts.getPreEmitDiagnostics(program).map(item => { const relative = item.file && path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/'), file = relative && !relative.startsWith('../') && /^[A-Za-z0-9_.@/-]{1,512}$/.test(relative) ? relative : undefined, position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined; return { code: item.code, ...(file ? { file } : {}), ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) }; });
  save(); assert.deepEqual(report.typeDiagnostics, []);
  activeCheck = 'actual-native-validator-setup';
  const validators = await import('../packages/contracts/generated/validators.mjs'), { default: Fraction } = await import('fraction.js'), { default: Decimal } = await import('decimal.js');
  const { EconomicsEngine } = await import('../packages/economics/src/evaluate.ts'), { RationalArithmetic } = await import('../packages/core/src/rational.ts'), { runImportChecks } = await import('../tests/imports/cases.ts');
  const contracts = { ...validators, elements: JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum };
  const services = { contracts, createRational: () => new RationalArithmetic(Fraction), economics: new EconomicsEngine(Decimal, Fraction, contracts),
    hash: async text => createHash('sha256').update(text).digest('hex'), timestamp: () => '2026-12-01T10:00:00.000Z' };
  await runImportChecks(services, validators, name => { report.checks.push({ name, state: 'passed' }); save(); }, name => { assert.ok(typeof name === 'string' && name.length <= 200 && /^[A-Za-z0-9 ,.:;()/-]+$/.test(name)); activeCheck = name; });
  report.caseCount = report.checks.length; assert.equal(report.caseCount, 26); report.sourceHashes = Object.fromEntries(files.map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')])); report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { check: activeCheck, ...browserErrorMetadata(error), ...(error instanceof ImportError ? { name: 'ImportError' } : {}), ...(typeof error?.field === 'string' && /^[A-Za-z0-9_.]{1,100}$/.test(error.field) ? { field: error.field } : {}) }; process.exitCode = 1; }
save();
