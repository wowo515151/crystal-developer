import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';
const files = ['packages/solar/src/referenced-slme.ts', 'tests/solar/referenced-slme.test.ts', 'scripts/check-referenced-slme.mjs', 'docs/solar-referenced-slme.md', '.github/workflows/referenced-slme.yml'];
const dependencies = ['packages/solar/src/illumination.ts', 'packages/solar/src/thermal-tail.ts', 'packages/solar/src/slme.ts', 'packages/contracts/src/json.ts', 'packages/imports/src/json.ts', 'packages/spectra/src/constants.ts', 'packages/spectra/src/series.ts', 'packages/spectra/src/integrate.ts', 'tests/solar/fixtures.ts', 'tests/solar/slme.test.ts', 'tests/solar/oracles.json', 'tests/solar/oracles.py'];
const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'Referenced-SLME-v2-mathematical-foundation', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [], limits: { sourceSamplesPerSpectrum: 4096, activeReferenceSamples: 2366, evaluations: 200000, processedIntervals: 32768, depth: 20, voltageIterationsPerEndpoint: 96 }, limitations: ['Synthetic source-reference and absorption software evidence only; no actual LASP numerical adoption, pymatgen execution, published-material comparison, model/scientific admission or public activation.', 'Full-reference power comes from native exact-digest approval; active-only or arbitrary caller denominators are unsupported.', 'Finite Simpson refinement is an estimate, not certified global quadrature error. The analytic omitted thermal bound supplies only a conditional model range with the finite estimates and computed radiative fraction held fixed.', 'The source-supported UV band cannot be extrapolated. Absorption below the explicitly declared model cutoff is not sampled.', 'No raw spectra, source, emitted code, scientific/project body or arbitrary exception message/stack enters this report.', 'The unchanged finite-v1 implementation and its21 existing groups are exercised separately. Actual approved-source/browsers and original CD-058 acceptance remain pending.'] };
let activeCheck = 'hosted policy';
function save() { const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 262144); mkdirSync('slme-referenced-evidence', { recursive: true }); writeFileSync('slme-referenced-evidence/report.json', text); }
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save(); activeCheck = 'strict referenced and unchanged finite SLME source';
  const { default: ts } = await import('typescript');
  const roots = ['packages/solar/src/referenced-slme.ts', 'tests/solar/referenced-slme.test.ts', 'tests/solar/slme.test.ts'];
  const program = ts.createProgram(roots, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true, allowSyntheticDefaultImports: true, types: [], lib: ['lib.es2022.d.ts'] });
  const diagnostics = ts.getPreEmitDiagnostics(program); report.typeDiagnosticCount = diagnostics.length;
  report.typeDiagnostics = diagnostics.slice(0, 128).map(item => { const relative = item.file && path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/'), file = relative && !relative.startsWith('../') && /^[A-Za-z0-9_.@/-]{1,512}$/.test(relative) ? relative : undefined, position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined; return { code: item.code, ...(file ? { file } : {}), ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) }; });
  save(); assert.equal(diagnostics.length, 0);
  const test = async (name, work) => { assert.ok(typeof name === 'string' && name.length <= 200 && /^[A-Za-z0-9 ,.:;()/-]+$/.test(name)); activeCheck = name; await work(); report.checks.push({ name, state: 'passed' }); save(); };
  const { runReferencedSLMEChecks } = await import('../tests/solar/referenced-slme.test.ts');
  await runReferencedSLMEChecks(test, async text => sha(text)); assert.equal(report.checks.length, 19);
  const { runSLMEChecks } = await import('../tests/solar/slme.test.ts'); await runSLMEChecks(test);
  report.caseCount = report.checks.length; assert.equal(report.caseCount, 40); report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { check: activeCheck, ...browserErrorMetadata(error), ...(typeof error?.field === 'string' && /^[A-Za-z0-9_.]{1,100}$/.test(error.field) ? { field: error.field } : {}) }; process.exitCode = 1; }
report.sourceHashes = Object.fromEntries(files.map(file => [file, sha(readFileSync(file))])); report.dependencyHashes = Object.fromEntries(dependencies.map(file => [file, sha(readFileSync(file))]));
save();
