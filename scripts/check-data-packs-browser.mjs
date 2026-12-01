import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { withHostedBrowser } from './hosted-browser.mjs';
const files = ['packages/data/src/cache.ts', 'packages/data/src/pack.ts', 'tests/data-packs/browser-probe.ts', 'data-packs-fixture/main.ts', 'data-packs-fixture/index.html', 'data-packs-fixture/vite.config.mjs', 'scripts/check-data-packs-browser.mjs'];
const report = { schema: 1, task: 'CD-041', kind: 'browser-science-cache-preservation', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  limitations: ['Synthetic fixture at hosted Chromium localhost, actual dedicated cache and artifact IndexedDB databases. Real immutable packs, actual Pages fetch, full project-manager integration and real quota exhaustion remain pending.'] };
const save = () => { const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024); mkdirSync('data-packs-browser-evidence', { recursive: true }); writeFileSync('data-packs-browser-evidence/report.json', text); };
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  const { default: ts } = await import('typescript'); assert.equal(ts.version, '5.9.3');
  const program = ts.createProgram(['data-packs-fixture/main.ts'], { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] });
  report.typeDiagnostics = ts.getPreEmitDiagnostics(program).map(item => ({ code: item.code, file: item.file?.fileName, message: ts.flattenDiagnosticMessageText(item.messageText, '\n') })); save(); assert.deepEqual(report.typeDiagnostics, []);
  await withHostedBrowser({ configFile: 'data-packs-fixture/vite.config.mjs', dist: '.data-packs-dist', port: 4183, report, save }, async ({ context, url }) => {
    const page = await context.newPage(); await page.goto(url); await page.waitForFunction(() => Boolean(window.packCacheProbe));
    const result = report.observation = await page.evaluate(() => window.packCacheProbe.run()); save();
    for (const field of ['artifactDatabaseDistinct', 'cacheEvicted', 'invalidKeyRejected', 'closedRejected', 'artifactHashPreserved']) assert.equal(result[field], true);
    assert.equal(result.cacheReopenedText, '[{"id":"synthetic:cache"}]'); assert.equal(result.artifactSummary.status, 'partial');
    const expectedSource = 'const retainedStudy = "survives catalogue cache eviction";\n';
    assert.equal(result.source.source, expectedSource); assert.equal(result.source.hash, createHash('sha256').update(expectedSource).digest('hex')); assert.equal(result.source.revision, 1);
    assert.equal(result.page.rows[0].decimal, '123.00000000000000000001'); assert.equal(result.page.rows[0].unknown.status, 'unknown');
  });
  report.sourceHashes = Object.fromEntries(files.map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')])); report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { message: String(error.message).slice(0, 8192) }; process.exitCode = 1; }
save();
