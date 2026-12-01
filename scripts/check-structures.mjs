import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { runStructureChecks } from '../tests/structures/cases.ts';
import { structureMethods, structureProfile } from '../packages/core/src/structures.ts';

const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'CD-025', kind: 'bounded-structural-identity', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  checks: [], methods: structureMethods, profile: structureProfile,
  limitations: ['Independent mathematical and synthetic identity fixtures; no experimental phase or measured-property validation.',
    'Positive diagonal supercells only; no shear/general integer transformation, CIF/symmetry expansion, relaxation, substitution or disorder-resolution algorithm.',
    'Floating-point geometric tolerances are numerical checks, not experimental uncertainty or a blanket precision claim.',
    'Complete loaded identity graphs are checked locally; IDs and source provenance are not independently authenticated catalog authority.'] };
const save = () => {
  const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 256 * 1024);
  mkdirSync('structures-evidence', { recursive: true }); writeFileSync('structures-evidence/report.json', text);
};
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  const { default: ts } = await import('typescript'); assert.equal(ts.version, '5.9.3');
  const program = ts.createProgram(['packages/core/src/structures.ts', 'tests/structures/cases.ts'], {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true,
    allowSyntheticDefaultImports: true, lib: ['lib.es2022.d.ts'], types: [],
  });
  report.typeErrors = ts.getPreEmitDiagnostics(program).map(item => ({ code: item.code, file: item.file?.fileName,
    ...(item.file && item.start !== undefined ? (() => { const p = item.file.getLineAndCharacterOfPosition(item.start); return { line: p.line + 1, column: p.character + 1 }; })() : {}),
    message: ts.flattenDiagnosticMessageText(item.messageText, '\n') })); save();
  assert.deepEqual(report.typeErrors, [], 'strict structural core/fixture semantic check');
  const validators = await import(pathToFileURL(path.resolve('packages/contracts/generated/validators.mjs')).href);
  report.sourceHashes = Object.fromEntries(['packages/core/src/structures.ts', 'tests/structures/cases.ts', 'tests/structures/reference-fixture.json', 'scripts/check-structures.mjs'].map(name => [name, sha(readFileSync(name))]));
  report.reference = JSON.parse(readFileSync('tests/structures/reference-fixture.json', 'utf8'));
  const checks = runStructureChecks(validators, name => { report.checks.push({ name, state: 'passed' }); save(); });
  assert.equal(checks.length, report.checks.length); report.caseCount = checks.length;
  report.state = 'succeeded';
} catch (error) {
  report.state = 'failed'; report.failure = { message: String(error.message).slice(0, 8192), stack: String(error.stack).slice(0, 16384) };
  console.error(error); process.exitCode = 1;
}
save();
