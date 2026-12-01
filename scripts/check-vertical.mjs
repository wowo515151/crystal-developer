import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { withHostedBrowser } from './hosted-browser.mjs';
import { tutorialStudy, tutorialStructure } from '../apps/web/src/tutorial.ts';
const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'CD-018', kind: 'complete-r0-vertical-path', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, modes: {},
  limitations: ['Synthetic two-site tutorial only; not a material property, stability, synthesis or cost claim.',
    'Localhost production build at repository base; actual Pages acceptance is a separate gate.'] };
const save = () => { mkdirSync('vertical-evidence', { recursive: true }); const text = JSON.stringify(report, (key, value) =>
  key === 'emitted' && value?.javascript !== undefined ? { javascriptHash: sha(value.javascript), sourceMapHash: sha(value.sourceMap),
    javascriptBytes: Buffer.byteLength(value.javascript), sourceMapBytes: Buffer.byteLength(value.sourceMap) } : value, 2) + '\n';
  assert.ok(Buffer.byteLength(text) <= 4 * 1024 * 1024); writeFileSync('vertical-evidence/report.json', text); };
const study = body => 'import type { StudyContext } from "@crystal/sdk";\nexport default async function main(ctx: StudyContext): Promise<void> {\n' + body + '\n}\n';
async function execute(page, source, options) {
  return page.evaluate(async ({ source, options }) => {
    const session = window.crystalWorkbench; session.setSource(source); await session.run(options);
    const result = session.latestResult;
    const artifacts = [];
    for (const artifact of session.snapshot.artifacts) artifacts.push(await session.readArtifact(artifact.id));
    return { snapshot: session.snapshot, result, artifacts };
  }, { source, options });
}
function resultChecks(observed, source, expectedState) {
  assert.equal(observed.snapshot.state, expectedState); assert.equal(observed.snapshot.busy, false);
  assert.equal(observed.result.state, expectedState); assert.equal(observed.result.run.source.source, source);
  assert.equal(observed.result.run.source.hash, sha(source)); assert.equal(observed.snapshot.sourceHash, sha(source));
  const states = observed.result.events.filter(event => event.type === 'state').map(event => event.payload.state);
  assert.equal(states.filter(state => ['succeeded', 'failed', 'cancelled', 'timed_out'].includes(state)).length, 1);
  assert.ok(observed.result.events.every((event, index) => event.runId === observed.result.run.runId && event.sequence === index + 1));
  assert.equal(observed.result.cleanup.nativeDrained, true);
}
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  const { default: ts } = await import('typescript');
  const common = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true,
    allowSyntheticDefaultImports: true, jsx: ts.JsxEmit.ReactJSX,
    // Pinned 3dmol3.0.0 publishes bare sibling imports in its declarations.
    // Resolve only those exact published type names; runtime imports stay unchanged.
    baseUrl: process.cwd(), paths: Object.fromEntries(['colors', 'GLViewer', 'GLShape', 'Label', 'specs', 'GLModel', 'WebGL', 'WebGL/*']
      .map(name => [name, ['node_modules/3dmol/build/types/' + name]])) };
  report.typeErrors = [];
  for (const check of [
    { name: 'web-and-session', files: ['apps/web/src/main.tsx', 'apps/headless/src/workbench-session.ts'],
      lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'], types: ['vite/client', 'react', 'react-dom'] },
    { name: 'production-runtime-worker', files: ['apps/headless/src/r0-runtime.worker.ts', 'tests/runtime/build-assets.d.ts'],
      lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.webworker.d.ts'], types: [] },
  ]) {
    const program = ts.createProgram(check.files, { ...common, lib: check.lib, types: check.types });
    report.typeErrors.push(...ts.getPreEmitDiagnostics(program).map(d => ({ program: check.name, file: d.file?.fileName,
      code: d.code, message: ts.flattenDiagnosticMessageText(d.messageText, '\n') })));
  }
  save(); assert.deepEqual(report.typeErrors, [], 'production web/worker strict semantic checks');
  await withHostedBrowser({ configFile: 'apps/web/vite.config.mjs', dist: 'dist', port: 4179, report, save,
    existingArtifact: process.argv.includes('--existing-artifact') }, async ({ context, url }) => {
    let baseline;
    for (const mode of ['monaco', 'standalone', 'headless']) {
      const firstResponse = report.responses.length, firstUseStarted = Date.now();
      const page = await context.newPage(); await page.goto(url + '?mode=' + mode);
      await page.waitForFunction(() => window.crystalWorkbench?.snapshot.ready, null, { timeout: 60000 });
      const record = report.modes[mode] = {};
      const observed = record.tutorial = await execute(page, tutorialStudy);
      resultChecks(observed, tutorialStudy, 'succeeded');
      assert.equal(observed.result.compilation.compilerVersion, '5.9.3');
      assert.equal(observed.result.runtime.stats.disposed, true); assert.equal(observed.result.runtime.stats.workerTerminated, true);
      assert.equal(observed.snapshot.durability, 'indexeddb');
      const table = observed.artifacts.find(item => item.value?.kind === 'table');
      const crystal = observed.artifacts.find(item => item.value?.kind === 'crystal');
      assert.ok(table && crystal, 'both committed descriptors required');
      assert.deepEqual(crystal.value.structure, tutorialStructure);
      assert.equal(table.value.table.rows[0].sites, 2); assert.equal(table.value.table.rows[0].origin, 'synthetic_fixture');
      assert.ok(observed.artifacts.every(item => item.summary.status === 'complete'));
      assert.equal(crystal.summary.provenance.origin, 'synthetic_fixture');
      assert.equal(table.summary.provenance.origin, 'user_input');
      const underlying = { table: table.value.table, structure: crystal.value.structure,
        output: observed.artifacts.find(item => item.summary.name === 'cell-summary.json').value,
        javascriptHash: sha(observed.result.compilation.emitted.javascript), sourceMapHash: sha(observed.result.compilation.emitted.sourceMap) };
      if (baseline) assert.deepEqual(underlying, baseline, 'rich/plain/headless underlying data and emission parity'); else baseline = underlying;
      record.underlying = underlying; save();
      let firstUseElapsedMs = Date.now() - firstUseStarted;
      if (mode !== 'headless') {
        await page.getByRole('tab', { name: 'Crystal', exact: true }).click();
        await page.waitForSelector('[data-testid="crystal-view"][data-render-status="rendered"]', { timeout: 30000 });
        record.render = await page.locator('[data-testid="crystal-view"]').first().evaluate(element => ({ atoms: element.dataset.atomCount, webgl: element.dataset.webgl }));
        firstUseElapsedMs = Date.now() - firstUseStarted;
        assert.equal(record.render.atoms, '2'); assert.equal(record.render.webgl, 'true');
        if (mode === 'monaco') {
          const png = await page.screenshot({ fullPage: true });
          record.visual = { kind: 'desktop-crystal', sha256: sha(png), pngBase64: png.toString('base64') }; save();
        }
        await page.getByRole('tab', { name: 'Table', exact: true }).click();
        await page.waitForSelector('[data-testid="table-view"]');
        if (mode === 'standalone') {
          await page.setViewportSize({ width: 390, height: 844 });
          const png = await page.screenshot({ fullPage: true });
          record.visual = { kind: 'narrow-table', sha256: sha(png), pngBase64: png.toString('base64') }; save();
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'narrow layout overflows horizontally');
          await page.setViewportSize({ width: 1440, height: 1000 });
        }
      }
      const paths = [...new Set(report.responses.slice(firstResponse).map(response => new URL(response.url).pathname.slice('/crystal-developer/'.length) || 'index.html'))];
      record.firstUse = { profile: 'hosted Chromium localhost, unthrottled; not physical-device or network-profile timing',
        elapsedMs: firstUseElapsedMs, requestedFiles: paths,
        compressedCodeBytes: report.assets.filter(asset => paths.includes(asset.path) && /\.(?:js|css|html|wasm|ttf|woff2?)$/.test(asset.path)).reduce((sum, asset) => sum + asset.gzipBytes, 0),
        compression: 'sum of actual per-file gzip level9 lengths for the observed first-use request set' };
      const runtimeErrorSource = study('  await Promise.resolve();\n  throw new Error("mapped vertical fixture");');
      const failed = record.runtimeError = await execute(page, runtimeErrorSource); resultChecks(failed, runtimeErrorSource, 'failed');
      const mapped = failed.snapshot.diagnostics.find(value => value.rawStack?.includes('research.js'));
      assert.ok(mapped, 'bounded raw guest stack retained'); assert.equal(mapped.line, 4);
      // QuickJS may expose only a line. A column is neither required nor fabricated.
      if (mapped.column !== undefined) assert.ok(Number.isSafeInteger(mapped.column) && mapped.column >= 1);
      const invalidSource = study('  const invalid: number = "wrong";');
      const invalid = record.invalid = await execute(page, invalidSource); resultChecks(invalid, invalidSource, 'failed');
      assert.equal(invalid.result.runtime, undefined); assert.deepEqual(invalid.result.artifacts, []);
      const loopSource = study('  while (true) {}');
      const cancelled = record.cancelled = await page.evaluate(async source => {
        const session = window.crystalWorkbench; session.setSource(source); const pending = session.run();
        const deadline = performance.now() + 30000;
        while (session.snapshot.state !== 'running' && session.snapshot.busy && performance.now() < deadline)
          await new Promise(resolve => setTimeout(resolve, 5));
        if (session.snapshot.state !== 'running') throw new Error('Loop never reached running phase');
        const stoppedAt = performance.now(); await session.stop(); const stopAcknowledgementMs = performance.now() - stoppedAt; await pending;
        return { snapshot: session.snapshot, result: session.latestResult, stopAcknowledgementMs, stopElapsedMs: performance.now() - stoppedAt };
      }, loopSource);
      resultChecks(cancelled, loopSource, 'cancelled'); assert.ok(cancelled.stopElapsedMs < 5000);
      const timeout = record.timeout = await execute(page, loopSource, { budget: { wallTimeMs: 1000 } });
      resultChecks(timeout, loopSource, 'timed_out');
      const logSource = study('  const event = await ctx.log({level:"info",message:"ordered native log"});\n  if (event.sequence <= 1) throw new Error("log sequence not global");');
      const logged = record.nativeLog = await execute(page, logSource); resultChecks(logged, logSource, 'succeeded');
      assert.equal(logged.result.events.filter(event => event.type === 'log').length, 1);
      assert.equal(logged.snapshot.logs[0].message, 'ordered native log');
      const recovery = record.recovery = await execute(page, tutorialStudy); resultChecks(recovery, tutorialStudy, 'succeeded');
      assert.equal(recovery.result.runtime.stats.disposed, true); save(); await page.close();
    }
    const editedSource = tutorialStudy + '\n// document edit while compiler startup is pending\n';
    const editing = await context.newPage();
    await editing.addInitScript(source => {
      const OriginalWorker = globalThis.Worker;
      let changed = false;
      globalThis.Worker = new Proxy(OriginalWorker, { construct(target, args) {
        const worker = Reflect.construct(target, args);
        if (!changed && String(args[0]).includes('standalone.worker')) {
          changed = true; queueMicrotask(() => window.crystalWorkbench.setSource(source));
        }
        return worker;
      } });
      window.restoreStartupWorker = () => { globalThis.Worker = OriginalWorker; return changed; };
    }, editedSource);
    await editing.goto(url + '?mode=standalone');
    await editing.waitForFunction(() => window.crystalWorkbench?.snapshot.ready, null, { timeout: 60000 });
    await editing.waitForSelector('[data-testid="study-editor"] textarea');
    report.startupEdit = await editing.evaluate(() => ({ changedDuringWorkerStartup: window.restoreStartupWorker(),
      source: window.crystalWorkbench.snapshot.source,
      editor: document.querySelector('[data-testid="study-editor"] textarea').value }));
    assert.equal(report.startupEdit.changedDuringWorkerStartup, true);
    assert.equal(report.startupEdit.source, editedSource); assert.equal(report.startupEdit.editor, editedSource);
    await editing.close(); save();
  });
  report.state = 'passed'; save();
} catch (error) { report.state = 'failed'; report.error = { message: error.message, stack: String(error.stack).slice(0, 16000) }; save(); throw error; }
