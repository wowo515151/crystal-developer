import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { plannerMethods, plannerProfile } from '../packages/planner/src/index.ts';
import { runPlannerChecks } from '../tests/planner/cases.mjs';
const files = ['packages/planner/src/index.ts', 'packages/planner/src/search.ts', 'tests/planner/fixtures.ts', 'tests/planner/cases.mjs', 'scripts/check-planner.mjs'];
const sha = source => createHash('sha256').update(source).digest('hex');
const report = { schema: 1, tasks: ['CD-030', 'CD-031', 'CD-032'], state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  sourceHashes: Object.fromEntries(files.map(file => [file, sha(readFileSync(file))])), methods: plannerMethods, profile: plannerProfile, checks: [], limitations: ['Finite hand-authored synthetic catalogue and expected route sets; no universal reaction discovery, experimental synthesis validation or global optimality claim.', 'Actual generated validators, reaction/process native checks and independent material-flow evaluation; financial status remains unknown.', 'One producer per exact material state with finite stock/offer combinations; no recycle, electron profile, or nonunit shared coproduct recovery/acceptance.', 'Cooperative first-party async search in this probe; no claim of Worker CPU isolation or measured application/device performance.'] };
const save = () => { const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 512 * 1024); mkdirSync('planner-evidence', { recursive: true }); writeFileSync('planner-evidence/report.json', text); };
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save(); const { default: ts } = await import('typescript'); assert.equal(ts.version, '5.9.3');
  const program = ts.createProgram(files.filter(file => file.endsWith('.ts')), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, types: [], lib: ['lib.es2022.d.ts'] });
  report.typeErrors = ts.getPreEmitDiagnostics(program).map(item => ({ code: item.code, file: item.file?.fileName, ...(item.file && item.start !== undefined ? (() => { const p = item.file.getLineAndCharacterOfPosition(item.start); return { line: p.line + 1, column: p.character + 1 }; })() : {}), message: ts.flattenDiagnosticMessageText(item.messageText, '\n') })); save(); assert.deepEqual(report.typeErrors, [], 'strict planner/typed fixture semantics');
  const { default: Fraction } = await import('fraction.js'), validators = await import('../packages/contracts/generated/validators.mjs');
  const contracts = { validateComposition: validators.validateComposition, validateProvenance: validators.validateProvenance, elements: JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum };
  const checks = await runPlannerChecks(contracts, Fraction, async source => sha(source), check => { report.checks.push(check); save(); }); assert.equal(checks.length, report.checks.length); report.caseCount = checks.length; report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { message: String(error.message).slice(0, 8192), stack: String(error.stack).slice(0, 16384) }; console.error(error); process.exitCode = 1; }
save();
