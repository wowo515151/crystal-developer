import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { materialFlowMethods, materialFlowProfile } from '../packages/core/src/material-flow.ts';
import { runMaterialFlowChecks } from '../tests/material-flow/cases.mjs';
const sources = ['packages/core/src/material-flow.ts', 'tests/material-flow/fixtures.ts', 'tests/material-flow/cases.mjs', 'tests/material-flow/mass-reference.json', 'scripts/check-material-flow.mjs'];
const report = { schema: 1, task: 'CD-029', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA,
  sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  sourceHashes: Object.fromEntries(sources.map(name => [name, createHash('sha256').update(readFileSync(name)).digest('hex')])), methods: materialFlowMethods, profile: materialFlowProfile, checks: [],
  limitations: ['Finite synthetic independent forward-accounting fixtures, not experimental synthesis or route-search validation.', 'Canonical mol ledger; kg/g requires explicit matching supplied kg/mol model. Electron ledgers, recycle, automatic purchase and financial valuation/credits unsupported.', 'Declared nominal mass closure is separate from exact atom/charge conservation and measured accuracy; source uncertainty is retained, not statistically propagated.', 'One actual validated process step per operation. Known values are conditional nominal values; uncertainty/evidence is not converted into experimental certainty.', 'Runtime imports of pinned Fraction.js, TypeScript and generated validators occur only after hosted environment/security guards.'] };
const save = () => { const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 512 * 1024); mkdirSync('material-flow-evidence', { recursive: true }); writeFileSync('material-flow-evidence/report.json', text); };
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  const { default: ts } = await import('typescript'); assert.equal(ts.version, '5.9.3');
  const program = ts.createProgram(sources.filter(name => name.endsWith('.ts')), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, types: [], lib: ['lib.es2022.d.ts'] });
  report.typeErrors = ts.getPreEmitDiagnostics(program).map(item => ({ code: item.code, file: item.file?.fileName,
    ...(item.file && item.start !== undefined ? (() => { const p = item.file.getLineAndCharacterOfPosition(item.start); return { line: p.line + 1, column: p.character + 1 }; })() : {}), message: ts.flattenDiagnosticMessageText(item.messageText, '\n') })); save(); assert.deepEqual(report.typeErrors, [], 'strict material-flow core/fixture semantics');
  const { default: Fraction } = await import('fraction.js'), validators = await import('../packages/contracts/generated/validators.mjs');
  const contracts = { validateComposition: validators.validateComposition, validateProvenance: validators.validateProvenance, elements: JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum };
  const cases = runMaterialFlowChecks(contracts, Fraction, observation => { report.checks.push(observation); save(); }); assert.equal(cases.length, report.checks.length); report.caseCount = cases.length; report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { message: String(error.message).slice(0, 8192), stack: String(error.stack).slice(0, 16384) }; console.error(error); process.exitCode = 1; }
save();
