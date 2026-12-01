import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';
const files = ['packages/ceramics/src/elastic.ts', 'tests/ceramics/elastic.test.ts', 'tests/ceramics/reference.json', 'scripts/check-ceramics.mjs', 'docs/ceramic-derivations.md', '.github/workflows/ceramic-derivations.yml'];
const dependencies = ['packages/contracts/src/json.ts', 'packages/imports/src/json.ts', 'scripts/acquisition.mjs', 'scripts/bootstrap-policy.mjs', 'scripts/hosted-browser.mjs'];
const report = { schema: 1, task: 'CD-065-native-ceramic-algebra-preparation', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY,
  sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  checks: [], limitations: ['Synthetic analytic software preparation only; no measured material benchmark, fitted model, scientific admission or public SDK activation.',
    'Closed declared context is not independently verified source truth. Voigt/Reuss/Hill and form labels remain explicit without inferred conversion.',
    'No unrelaxed volume, porosity correction, strength, product geometry/form or manufacturing cost qualification is supplied.',
    'Independent hand/Decimal references and scaled native arithmetic are separate; no experimental uncertainty or rigorous floating error certificate is inferred.',
    'No data, executable model, dependency source or external benchmark acquisition. Only existing reviewed hosted TypeScript executes after host guards.',
    'Evidence contains bounded fixed check names/codes/positions/counts/hashes; no input bodies, exception text or source dumps.'] };
let activeCheck = 'hosted-policy';
function save() { mkdirSync('ceramic-derivation-evidence', { recursive: true }); const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 262144); writeFileSync('ceramic-derivation-evidence/report.json', text); }
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  activeCheck = 'strict-native-ceramic-source-and-fixtures';
  const { default: ts } = await import('typescript');
  const program = ts.createProgram(files.filter(file => file.endsWith('.ts')), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, types: [], lib: ['lib.es2022.d.ts'] });
  const diagnostics = ts.getPreEmitDiagnostics(program); report.typeDiagnosticCount = diagnostics.length;
  report.typeDiagnostics = diagnostics.slice(0, 128).map(item => { const relative = item.file && path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/'),
    file = relative && !relative.startsWith('../') && /^[A-Za-z0-9_.@/-]{1,512}$/.test(relative) ? relative : undefined,
    position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
    return { code: item.code, ...(file ? { file } : {}), ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) }; });
  save(); assert.equal(report.typeDiagnosticCount, 0);
  const hash = async text => createHash('sha256').update(text).digest('hex'), { runCeramicChecks } = await import('../tests/ceramics/elastic.test.ts');
  const test = async (name, work) => { assert.ok(typeof name === 'string' && name.length <= 200 && /^[A-Za-z0-9 ,.:;()/-]+$/.test(name)); activeCheck = name;
    await work(); report.checks.push({ name, state: 'passed' }); save(); };
  await runCeramicChecks(hash, JSON.parse(readFileSync('tests/ceramics/reference.json', 'utf8')), test);
  report.caseCount = report.checks.length; assert.equal(report.caseCount, 32);
  report.state = 'succeeded';
} catch (error) {
  report.state = 'failed'; report.failure = { check: activeCheck, ...browserErrorMetadata(error),
    ...(typeof error?.field === 'string' && /^[A-Za-z0-9_.]{1,100}$/.test(error.field) ? { field: error.field } : {}) }; process.exitCode = 1;
}
report.sourceHashes = Object.fromEntries(files.map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')]));
report.dependencyHashes = Object.fromEntries(dependencies.map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')]));
save();
