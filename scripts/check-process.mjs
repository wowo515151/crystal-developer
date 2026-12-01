import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { RationalArithmetic } from '../packages/core/src/rational.ts';
import { validateReaction } from '../packages/core/src/reaction.ts';
import { runProcessCases } from '../tests/process/cases.ts';
import { conditionalFractionBasis } from '../packages/core/src/process.ts';
const sources = ['packages/core/src/process.ts', 'tests/process/cases.ts', 'tests/process/fixtures.ts', 'scripts/check-process.mjs', 'docs/process.md'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const report = { schema: 1, task: 'CD-028', kind: 'native-process-product-core', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY,
  sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID,
  workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, startedAt: new Date().toISOString(), cases: [], checks: [],
  limitations: ['Native metadata only; no public Process/Product DTO or SDK service activation, executable synthesis procedure or real equipment capability claim.',
    'Process/model evidence is caller-supplied bounded provenance; schema review does not establish source truth or experimental validation.',
    'Selected conditional fractions stay distinct; this task does not compute global yield, material streams, batch rounding, capacity scheduling or financial totals.',
    'Accepted quantity remains explicitly unproven until independent CD029 forward material-flow evaluation; R1 recycle loops are unsupported.',
    'Physical unit comparisons use finite numerical conversion tolerance; entered purity thresholds compare exact decimal strings.'] };
const save = () => { const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024); mkdirSync('process-evidence', { recursive: true }); writeFileSync('process-evidence/report.json', text); };
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  const { default: ts } = await import('typescript');
  const program = ts.createProgram(['packages/core/src/process.ts', 'tests/process/cases.ts', 'tests/process/fixtures.ts'], {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, allowSyntheticDefaultImports: true,
    lib: ['lib.es2022.d.ts'], types: [] });
  report.typeDiagnostics = ts.getPreEmitDiagnostics(program).map(item => ({ code: item.code, file: item.file?.fileName,
    ...(item.file && item.start !== undefined ? { line: item.file.getLineAndCharacterOfPosition(item.start).line + 1, column: item.file.getLineAndCharacterOfPosition(item.start).character + 1 } : {}),
    message: ts.flattenDiagnosticMessageText(item.messageText, '\n') })).slice(0, 60); save(); assert.deepEqual(report.typeDiagnostics, []);
  const [{ default: Fraction }, validators] = await Promise.all([import('fraction.js'), import('../packages/contracts/generated/validators.mjs')]);
  const elements = JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum;
  const reactionContracts = { elements, validateComposition: validators.validateComposition, validateProvenance: validators.validateProvenance };
  let actualReactionRecomputations = 0;
  const contracts = { validateProvenance: validators.validateProvenance,
    validateReaction: record => { actualReactionRecomputations++; return validateReaction(record, reactionContracts, new RationalArithmetic(Fraction)); } };
  runProcessCases(contracts, row => { report.cases.push(row); save(); });
  report.actualReactionRecomputations = actualReactionRecomputations; assert.ok(actualReactionRecomputations > 20);
  report.fractionDefinitions = conditionalFractionBasis;
  report.sourceHashes = Object.fromEntries([...sources, 'packages/core/src/reaction.ts', 'packages/core/src/properties.ts', 'packages/contracts/generated/manifest.json'].map(name => [name, sha(readFileSync(name))]));
  report.checks = ['strict ES2022 semantic checks with skipLibCheck:false', 'actual generated provenance validation and full reaction recomputation, not caller status certificates',
    'explicit state transitions, every linked reactant/product and phase/composition identity fenced', 'separate phase/form/grade/conditions/equipment/capacity/product-quality outcomes',
    'powder-only and unsupported named growth cannot satisfy single-crystal requirement', 'conversion/recovery/acceptance/purity definitions and exact decimal purity comparison',
    'condition intervals, equipment envelopes and quantity bases preserved', 'acyclic dependency order; explicit unsupported recycle loops', 'independent material-flow requirement retained'];
  report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.error = { name: error.name, message: String(error.message).slice(0, 8192), stack: String(error.stack).slice(0, 16384) }; process.exitCode = 1; }
report.finishedAt = new Date().toISOString(); save(); console.log(JSON.stringify({ state: report.state, cases: report.cases.length, typeDiagnostics: report.typeDiagnostics?.length }));
