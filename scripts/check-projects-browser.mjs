import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { withHostedBrowser, browserErrorMetadata } from './hosted-browser.mjs';
const files = ['project-fixture/main.ts', 'project-fixture/index.html', 'project-fixture/vite.config.mjs', 'packages/projects/src/store.ts', 'packages/projects/src/dexie.ts', 'tests/projects/cases.ts', 'scripts/check-projects-browser.mjs'];
const report = { schema: 1, task: 'CD-044', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, limitations: ['Actual hosted Chromium/Dexie persistence fixture. Physical devices, real quota exhaustion and full workbench wiring are not claimed.'] };
const save = () => { mkdirSync('project-browser-evidence', { recursive: true }); writeFileSync('project-browser-evidence/report.json', JSON.stringify(report, null, 2) + '\n'); };
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  const { default: ts } = await import('typescript');
  const program = ts.createProgram(['project-fixture/main.ts'], { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] });
  report.typeDiagnostics = ts.getPreEmitDiagnostics(program).map(row => ({ code: row.code, file: row.file?.fileName })); save(); assert.deepEqual(report.typeDiagnostics, []);
  await withHostedBrowser({ configFile: 'project-fixture/vite.config.mjs', dist: '.project-dist', port: 4184, report, save, metadataOnlyErrors: true }, async ({ context, url }) => {
    const page = await context.newPage(); await page.goto(url); await page.waitForFunction(() => Boolean(window.projectProbe));
    const first = await page.evaluate(() => window.projectProbe.prepare()); save(); assert.equal(first.closedRejected, true); assert.equal(first.state.durability, 'indexeddb'); assert.equal(first.state.unsaved, false);
    await page.reload(); await page.waitForFunction(() => Boolean(window.projectProbe));
    const second = await page.evaluate(() => window.projectProbe.reopen());
    assert.deepEqual(second.state.project, first.state.project); assert.equal(second.successes, 1); assert.equal(second.rejected, 1); assert.equal(second.after.project.revision, 3);
    assert.equal(second.state.project.runs.length, 1);
    const storedRun = second.state.project.runs[0];
    assert.equal(createHash('sha256').update(storedRun.emittedJavaScript).digest('hex'), storedRun.manifest.emittedHash);
    const doc = second.state.project.revisions[0].document;
    assert.equal(doc.input.inputs.z, '123.00000000000000000001'); assert.equal(doc.input.inputs.a.status, 'unknown');
    assert.equal(createHash('sha256').update(JSON.stringify(doc.input.inputs)).digest('hex'), doc.input.hash);
    report.observation = { actualDexie: true, actualPageReload: true, catalogueCacheCleared: true, exactProjectPreserved: true,
      source: { documentId: doc.source.documentId, revision: doc.source.revision, hash: doc.source.hash },
      input: { revision: doc.input.revision, schemaId: doc.input.schemaId, schemaVersion: doc.input.schemaVersion, schemaHash: doc.input.schemaHash, hash: doc.input.hash },
      exactDecimalPreserved: true, unknownPreserved: true, priceOverridesHash: createHash('sha256').update(JSON.stringify(doc.priceOverrides)).digest('hex'), packs: doc.packs,
      runManifestPreserved: { runId: storedRun.runId, hash: storedRun.hash, emittedHash: storedRun.manifest.emittedHash, state: storedRun.state, versions: storedRun.manifest.versions, scientificExecution: 'not-established; first-party persistence fixture only' }, durable: !second.state.unsaved, competingWrites: { succeeded: second.successes, rejected: second.rejected }, portableProjectBytes: Buffer.byteLength(second.portable) }; save();
  });
  report.sourceHashes = Object.fromEntries(files.map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')])); report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = browserErrorMetadata(error); process.exitCode = 1; }
save();
