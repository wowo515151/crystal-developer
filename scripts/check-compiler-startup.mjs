import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { withHostedBrowser } from './hosted-browser.mjs';

const report = { schema: 1, task: 'CD-016', kind: 'compiler-startup-abort', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  startedAt: new Date().toISOString(), typeChecks: [], observations: [], checks: [],
  limitations: ['Actual hosted Chromium Worker startup/cleanup regression; this probe does not execute emitted study code.',
    'Abort is queued by actual compiler Worker construction, rather than a timer-only simulation. Full accepted compiler corpora remain separate evidence.'] };
const save = () => {
  const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024);
  mkdirSync('compiler-startup-evidence', { recursive: true }); writeFileSync('compiler-startup-evidence/report.json', text);
};
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  const { default: ts } = await import('typescript'); assert.equal(ts.version, '5.9.3');
  for (const check of [
    { name: 'browser-startup-fixture', files: ['compiler-fixture/main.ts', 'packages/compiler/src/monaco-adapter.ts', 'packages/compiler/src/standalone-adapter.ts', 'packages/compiler/src/monaco-policy-extension.ts'],
      lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], types: ['vite/client'] },
    { name: 'standalone-worker', files: ['packages/compiler/src/standalone.worker.ts', 'tests/compiler/worker-build.d.ts'],
      lib: ['lib.es2022.d.ts', 'lib.webworker.d.ts'], types: [] },
  ]) {
    const program = ts.createProgram(check.files, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false,
      allowImportingTsExtensions: true, lib: check.lib, types: check.types });
    const diagnostics = ts.getPreEmitDiagnostics(program).map(value => ({ code: value.code, file: value.file?.fileName,
      message: ts.flattenDiagnosticMessageText(value.messageText, '\n') }));
    if (diagnostics.length) { report.typeDiagnostics = diagnostics.slice(0, 40); save(); }
    assert.deepEqual(diagnostics, [], check.name); report.typeChecks.push({ name: check.name, state: 'passed' }); save();
  }
  await withHostedBrowser({ configFile: 'compiler-fixture/vite.config.mjs', dist: '.compiler-dist', port: 4179, report, save }, async ({ context, url }) => {
    const intentionallyTerminatedWorkerUrls = new Set();
    for (const mode of ['monaco', 'standalone']) {
      const page = await context.newPage(), firstResponse = report.responses.length;
      try {
        await page.goto(url + '?mode=' + mode, { waitUntil: 'networkidle' });
        await page.waitForFunction(() => window.compilerProbe?.ready || Boolean(window.compilerProbe?.error), null, { timeout: 60000 });
        const initial = await page.evaluate(() => ({ ready: window.compilerProbe.ready, error: window.compilerProbe.error, version: window.compilerProbe.compilerVersion }));
        assert.ok(initial.ready && !initial.error, mode + ' initial startup: ' + initial.error); assert.equal(initial.version, '5.9.3');
        const observation = await page.evaluate(() => window.compilerProbe.startupAbort());
        report.observations.push(observation); save();
        assert.equal(observation.failure, undefined, mode + ': ' + observation.failure);
        assert.equal(observation.mode, mode); assert.equal(observation.restoredWorkerConstructor, true);
        assert.ok(observation.preaborted && observation.activeAbort && observation.recovery);
        assert.equal(observation.preaborted.rejected, true); assert.equal(observation.preaborted.code, 'COMPILER_CANCELLED');
        assert.equal(observation.preaborted.created, 0); assert.equal(observation.preaborted.terminated, 0);
        assert.equal(observation.activeAbort.rejected, true); assert.equal(observation.activeAbort.code, 'COMPILER_CANCELLED');
        assert.equal(observation.activeAbort.triggeredByCompilerConstruction, true);
        assert.ok(observation.activeAbort.created >= 1); assert.equal(observation.activeAbort.terminated, observation.activeAbort.created);
        for (const field of ['editorNodesRestored', 'publicDefaultsRestored', 'environmentRestored']) assert.equal(observation.activeAbort[field], true, mode + ' cancelled ' + field);
        for (const workerUrl of observation.activeAbort.workerUrls) intentionallyTerminatedWorkerUrls.add(workerUrl);
        assert.equal(observation.recovery.accepted, true); assert.equal(observation.recovery.compilerVersion, '5.9.3'); assert.equal(observation.recovery.diagnostics, 0);
        assert.equal(observation.recovery.revision, 1000); assert.match(observation.recovery.hash, /^[a-f0-9]{64}$/);
        assert.match(observation.recovery.javascriptHash, /^[a-f0-9]{64}$/); assert.match(observation.recovery.sourceMapHash, /^[a-f0-9]{64}$/);
        assert.ok(observation.recovery.created >= 1); assert.equal(observation.recovery.terminated, observation.recovery.created);
        for (const field of ['editorNodesRestored', 'publicDefaultsRestored', 'environmentRestored']) assert.equal(observation.recovery[field], true, mode + ' recovered ' + field);
        await page.waitForLoadState('networkidle');
        const responses = report.responses.slice(firstResponse);
        if (mode === 'monaco') {
          assert.ok(responses.some(item => /ts\.worker/.test(item.url)));
          assert.ok(!responses.some(item => /standalone\.worker/.test(item.url)));
        } else {
          assert.ok(responses.some(item => /standalone\.worker/.test(item.url)));
          assert.ok(!responses.some(item => /monaco-adapter|editor\.api|tsMode|\/ts\.worker/.test(item.url)));
        }
      } finally { await page.close(); }
    }
    const [monaco, standalone] = report.observations;
    assert.equal(monaco.recovery.javascriptHash, standalone.recovery.javascriptHash, 'fresh-session JS parity');
    assert.equal(monaco.recovery.sourceMapHash, standalone.recovery.sourceMapHash, 'fresh-session map parity');
    // Hard termination during construction may abort that exact owned Worker URL.
    // Retain those observations explicitly; every unrelated request failure stays fatal.
    report.expectedAbortRequestFailures = report.requestFailures.filter(item => intentionallyTerminatedWorkerUrls.has(item.url) && item.failure?.errorText === 'net::ERR_ABORTED');
    report.requestFailures = report.requestFailures.filter(item => !report.expectedAbortRequestFailures.includes(item));
  });
  report.checks = ['strict semantic browser/Worker checks', 'pre-aborted startup owns no Worker',
    'actual compiler Worker construction queues abort and returns COMPILER_CANCELLED', 'all instrumented owned Workers terminated',
    'editor/model/defaults/environment cleanup and Worker constructor restoration', 'fresh actual TypeScript 5.9.3 session compiles after cancellation',
    'fresh-session JS/map parity and selected-mode-only requests'];
  report.state = 'succeeded';
} catch (error) {
  report.state = 'failed'; report.failure = { message: String(error.message).slice(0, 8192), stack: String(error.stack).slice(0, 16384) };
  console.error(error); process.exitCode = 1;
}
report.finishedAt = new Date().toISOString(); save();
