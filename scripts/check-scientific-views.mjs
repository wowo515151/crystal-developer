import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { withHostedBrowser, browserErrorMetadata } from './hosted-browser.mjs';
const files = ['apps/web/src/scientific-views.tsx', 'apps/web/src/scientific-table.tsx', 'apps/web/src/scientific-view-data.ts', 'apps/web/src/scientific-views.css', 'apps/headless/src/workbench-session.ts', 'tests/scientific-views/cases.ts', 'scientific-views-fixture/main.tsx', 'scientific-views-fixture/index.html', 'scientific-views-fixture/vite.config.mjs', 'scripts/check-scientific-views.mjs', 'scripts/hosted-browser.mjs'];
const report = { schema: 1, task: 'CD-046', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [], cleanupFailures: [], limitations: ['Candidate hosted Chromium scientific view fixture only; no public activation/deployment or physical-device claim.', 'Actual native reference descriptors and separately labeled first-party native display fixtures; no measured material or scientific accuracy claim.', 'Chart coordinates are finite Number display copies; exact retained decimal strings remain authoritative.', 'Lifecycle checks observe actual renderer destroy events/plugins, DOM and ResizeObserver cleanup; no heap/GC/GPU-reclamation claim.', 'Existing 3Dmol renderer is provided by the UI callback; this fixture proves the data-only crystal fallback, not new physical geometry.', 'No source, portable project body, compiled emission or full artifact payload is uploaded by this report.'] };
function save() { mkdirSync('scientific-view-evidence', { recursive: true }); const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024); writeFileSync('scientific-view-evidence/report.json', text); }
let activeCheck = 'hosted-policy';
function diagnosticPosition(item) {
  if (!item.file || item.start === undefined) return {};
  const position = item.file.getLineAndCharacterOfPosition(item.start), relative = path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/');
  const candidate = relative.startsWith('../') || relative.startsWith('node_modules/') ? path.basename(item.file.fileName) : relative;
  const file = candidate.length <= 512 && /^(?:[A-Za-z0-9_.@-]+\/)*[A-Za-z0-9_.@-]+\.(?:[cm]?[jt]sx?)$/.test(candidate) ? candidate : 'withheld';
  return { file, line: position.line + 1, column: position.character + 1, fileSHA256: createHash('sha256').update(item.file.fileName).digest('hex') };
}
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  const { default: ts } = await import('typescript');
  activeCheck = 'strict-types';
  const program = ts.createProgram(['scientific-views-fixture/main.tsx', 'tests/scientific-views/cases.ts'], { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true, allowSyntheticDefaultImports: true, jsx: ts.JsxEmit.ReactJSX, types: ['vite/client', 'react', 'react-dom'], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] });
  report.typeDiagnostics = ts.getPreEmitDiagnostics(program).map(item => ({ code: item.code, ...diagnosticPosition(item) })); save(); assert.deepEqual(report.typeDiagnostics, []);
  activeCheck = 'build-and-browser';
  await withHostedBrowser({ configFile: 'scientific-views-fixture/vite.config.mjs', dist: '.scientific-views-dist', port: 4187, report, save, metadataOnlyErrors: true }, async ({ context, url }) => {
    const page = await context.newPage(); let primary;
    const pass = name => { assert.ok(typeof name === 'string' && name.length <= 200 && /^[A-Za-z0-9 ,.:;()/-]+$/.test(name)); report.checks.push({ name, state: 'passed' }); save(); };
    try {
      activeCheck = 'native-reference-and-data-preparation'; await page.goto(url); await page.waitForFunction(() => Boolean(window.scientificProbe)); report.preparation = await page.evaluate(() => window.scientificProbe.prepare());
      for (const name of report.preparation.checks) pass(name);
      activeCheck = 'table-paging-151-and-keyboard-selection'; await page.evaluate(() => window.scientificProbe.show('paged-table')); await page.getByText('123.00000000000000000001', { exact: true }).first().waitFor();
      for (let i = 0; i < 3; i++) { await page.getByRole('button', { name: 'Next page', exact: true }).click(); await page.waitForFunction(expected => document.querySelector('caption')?.textContent?.includes(expected), i === 2 ? '151–151 of 151' : i === 0 ? '51–100 of 151' : '101–150 of 151'); }
      await page.getByRole('button', { name: 'Select fixture:row:150', exact: true }).press('Enter'); assert.equal((await page.evaluate(() => window.scientificProbe.selection())).rowId, 'fixture:row:150'); pass('TanStack actual paged151-row table preserves exact decimal and keyboard selection');
      activeCheck = 'complete-exact-table-export'; report.export = await page.evaluate(() => window.scientificProbe.exportCheck()); assert.equal(report.export.rows, 151); assert.equal(report.export.allExactDecimalsPreserved, true); pass('UI export uses every immutable row rather than visible page');
      for (const kind of ['routes', 'scatter', 'line', 'costs']) { activeCheck = 'renderer-and-keyboard-selection-' + kind; await page.evaluate(kind => window.scientificProbe.show(kind), kind); await page.waitForSelector(kind === 'routes' ? '[data-renderer="cytoscape"]' : '[data-renderer="chartjs"]');
        await page.getByRole('button', { name: /^Select / }).first().press('Enter'); const selection = await page.evaluate(() => window.scientificProbe.selection()); assert.ok(selection.rowId || selection.routeId || selection.evaluationId); pass('actual ' + kind + ' renderer and keyboard-linked selection'); }
      activeCheck = 'legacy-preview-incomplete'; await page.evaluate(() => window.scientificProbe.show('preview')); await page.getByText(/Retained preview only/).waitFor(); assert.equal(await page.getByRole('button', { name: /Download exact complete/ }).count(), 0); pass('legacy preview explicitly incomplete with no exhaustive export claim');
      activeCheck = 'crystal-data-only-fallback'; await page.evaluate(() => window.scientificProbe.show('crystal-fallback')); await page.getByText(/WebGL renderer unavailable/).waitFor(); pass('data-only crystal fallback retains exact structure without invented geometry');
      activeCheck = 'canvas-data-only-fallback'; await page.evaluate(() => window.scientificProbe.fallback()); await page.getByText(/Canvas 2D is unavailable/).waitFor(); await page.getByTestId('scientific-table').first().waitFor(); await page.evaluate(() => window.scientificProbe.restoreCanvas()); pass('canvas-unavailable plot fallback retains accessible exact data');
      for (let i = 0; i < 5; i++) for (const kind of ['routes', 'scatter', 'costs']) { activeCheck = 'lifecycle-cycle-' + i + '-' + kind; await page.evaluate(kind => window.scientificProbe.show(kind), kind); await page.waitForSelector(kind === 'routes' ? '[data-renderer="cytoscape"]' : '[data-renderer="chartjs"]'); await page.evaluate(() => window.scientificProbe.clear()); await page.getByTestId('unmounted').waitFor(); }
      activeCheck = 'balanced-renderer-observer-and-dom-cleanup'; report.lifecycle = await page.evaluate(() => window.scientificProbe.counts()); assert.equal(report.lifecycle.created, report.lifecycle.destroyed); assert.equal(report.lifecycle.graphCreated, report.lifecycle.graphDestroyed); assert.equal(report.lifecycle.chartCreated, report.lifecycle.chartDestroyed); assert.equal(report.lifecycle.activeResizeObservers, 0); assert.equal(report.lifecycle.liveCanvases, 0); pass('repeated graph/chart mount disposal balances actual destroy callbacks observers and DOM canvases');
    } catch (error) { primary = error; }
    finally {
      try { await page.evaluate(() => window.scientificProbe?.close()); } catch (error) { report.cleanupFailures.push({ phase: 'probe.close', ...browserErrorMetadata(error, 'cleanup') }); }
      try { await page.close(); } catch (error) { report.cleanupFailures.push({ phase: 'page.close', ...browserErrorMetadata(error, 'cleanup') }); } save();
    }
    if (primary) throw primary; activeCheck = 'explicit-page-cleanup'; assert.deepEqual(report.cleanupFailures, []);
  });
  report.sourceHashes = Object.fromEntries(files.map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')])); report.caseCount = report.checks.length; report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { check: activeCheck, ...browserErrorMetadata(error) }; process.exitCode = 1; }
save();
