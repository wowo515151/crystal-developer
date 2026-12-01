import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { runPackCases } from '../tests/data-packs/cases.mjs';
const files = ['packages/data/src/pack.ts', 'packages/data/src/cache.ts', 'tests/data-packs/cases.mjs', 'scripts/check-data-packs.mjs'];
const report = { schema: 1, tasks: ['CD-040', 'CD-041'], state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  checks: [], limitations: ['Native manifest and cache boundary fixtures only. Real normalized packs, concrete browser cache storage and live browser quota/eviction integration are pending; these checks alone do not accept CD040/041.'] };
const save = () => { mkdirSync('data-packs-evidence', { recursive: true }); writeFileSync('data-packs-evidence/report.json', JSON.stringify(report, null, 2) + '\n'); };
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  const { default: ts } = await import('typescript'); assert.equal(ts.version, '5.9.3');
  const program = ts.createProgram(files.filter(file => file.endsWith('.ts')), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] });
  report.typeDiagnostics = ts.getPreEmitDiagnostics(program).map(item => ({ code: item.code, file: item.file?.fileName, message: ts.flattenDiagnosticMessageText(item.messageText, '\n') })); save(); assert.deepEqual(report.typeDiagnostics, []);
  await runPackCases(check => { report.checks.push(check); save(); });
  report.sourceHashes = Object.fromEntries(files.map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')])); report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { message: String(error.message).slice(0, 8192) }; process.exitCode = 1; }
save();
