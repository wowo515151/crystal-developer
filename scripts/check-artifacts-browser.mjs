import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { withHostedBrowser } from './hosted-browser.mjs';
import { artifactSource, artifactProvenance } from '../tests/artifacts/fixtures.ts';
const report = { schema: 1, task: 'CD-017', kind: 'browser-artifact-persistence', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  limitations: ['Actual IndexedDB close/reopen at the project base; synthetic records, not project export or scientific acceptance.'] };
const save = () => { mkdirSync('artifact-browser-evidence', { recursive: true }); const text = JSON.stringify(report, null, 2) + '\n';
  assert.ok(Buffer.byteLength(text) < 2 * 1024 * 1024); writeFileSync('artifact-browser-evidence/report.json', text); };
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  const { default: ts } = await import('typescript');
  const program = ts.createProgram(['artifact-fixture/main.ts'], { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true,
    types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] });
  report.typeErrors = ts.getPreEmitDiagnostics(program).map(d => ({ code: d.code, file: d.file?.fileName, message: ts.flattenDiagnosticMessageText(d.messageText, '\n') }));
  save(); assert.deepEqual(report.typeErrors, []);
  await withHostedBrowser({ configFile: 'artifact-fixture/vite.config.mjs', dist: '.artifact-dist', port: 4178, report, save }, async ({ context, url }) => {
    const page = await context.newPage(); await page.goto(url); await page.waitForFunction(() => Boolean(window.artifactProbe));
    const result = report.observation = await page.evaluate(() => window.artifactProbe.run()); save();
    assert.equal(result.durability, 'indexeddb'); assert.equal(result.authorizations, 1); assert.equal(result.reopenedAfterDatabaseClose, true);
    assert.equal(result.summary.status, 'partial'); assert.notEqual(result.original.id, result.rebound.id);
    assert.equal(result.original.runId, 'persistence:old'); assert.equal(result.rebound.runId, 'persistence:new');
    assert.equal(result.binding.hash, result.summary.hash); assert.deepEqual(result.binding.source, artifactSource);
    assert.deepEqual(result.source, artifactSource); assert.deepEqual(result.binding.provenance, artifactProvenance);
    assert.equal(result.page.rows[0].decimal, '1234567890.00000000000000000001');
    assert.deepEqual(result.page.rows[0].unknown, { status: 'unknown', reason: 'not measured' });
    for (const name of ['staleDenied', 'bareIdDenied', 'closedDenied']) assert.equal(result[name], true);
  });
  report.state = 'passed'; save();
} catch (error) { report.state = 'failed'; report.error = { message: error.message, stack: String(error.stack).slice(0, 12000) }; save(); throw error; }
