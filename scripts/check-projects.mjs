import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
const files = ['packages/projects/src/store.ts', 'packages/projects/src/dexie.ts', 'tests/projects/cases.ts', 'apps/headless/src/project-session.ts', 'apps/headless/src/project-manifest.ts', 'tests/projects/session-cases.ts'];
const report = { schema: 1, task: 'CD-044', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [], limitations: ['Native project semantics only. Actual Dexie reload, browser cache eviction and workbench integration need separate browser verification.'] };
function save() { mkdirSync('project-evidence', { recursive: true }); writeFileSync('project-evidence/report.json', JSON.stringify(report, null, 2) + '\n'); }
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  const { default: ts } = await import('typescript');
  const program = ts.createProgram(files, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] });
  report.typeDiagnostics = ts.getPreEmitDiagnostics(program).map(row => ({ code: row.code, file: row.file?.fileName, message: ts.flattenDiagnosticMessageText(row.messageText, '\n') })); save(); assert.deepEqual(report.typeDiagnostics, []);
  const validators = await import('../packages/contracts/generated/validators.mjs');
  const { runProjectCases } = await import('../tests/projects/cases.ts');
  await runProjectCases({ hash: async value => createHash('sha256').update(value).digest('hex'), timestamp: () => '2026-12-01T06:00:00.000Z', contracts: validators }, name => { report.checks.push(name); save(); });
  const { runProjectSessionCases } = await import('../tests/projects/session-cases.ts');
  await runProjectSessionCases({ hash: async value => createHash('sha256').update(value).digest('hex'), timestamp: () => '2026-12-01T06:00:00.000Z', contracts: validators }, name => { report.checks.push(name); save(); });
  report.sourceHashes = Object.fromEntries([...files, 'scripts/check-projects.mjs'].map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')])); report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { message: String(error.message).slice(0, 8192), stack: String(error.stack).slice(0, 8192) }; process.exitCode = 1; }
save();
