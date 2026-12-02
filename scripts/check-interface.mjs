import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata, withHostedBrowser } from './hosted-browser.mjs';
import { checkWorkbenchInterface } from '../apps/web/tests/interface-checks.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const files = ['apps/web/src/main.tsx', 'apps/web/src/styles.css', 'apps/web/src/cost-scenario-editor.tsx', 'apps/web/src/cost-scenario-editor.css', 'apps/web/src/ui-profile.ts', 'apps/web/src/r1-tutorial.ts',
  'apps/web/src/crystal-display.ts', 'apps/web/src/crystal-view.tsx', 'apps/web/tests/crystal-display-cases.ts',
  'apps/web/src/scientific-views.tsx', 'apps/web/src/scientific-view-data.ts', 'apps/web/src/scientific-table.tsx',
  'apps/web/tests/interface-checks.mjs', 'interface-fixture/vite.config.mjs', 'interface-fixture/crystal.html', 'interface-fixture/crystal.tsx', 'interface-fixture/crystal.vite.config.mjs', 'scripts/check-interface.mjs', '.github/workflows/interface.yml'];
const report = { schema: 1, task: 'CD-045', state: 'running', startedAt: new Date().toISOString(),
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  profiles: {}, checks: [], images: [], cleanupFailures: [], intentionalLifecycleCancellations: [],
  limitations: ['Hosted Chromium production UI candidate at the repository prefix; no automatic Pages deployment or R1 public activation.',
    'Touch dispatch uses a Playwright hasTouch context, not a physical mobile/Safari/iOS claim.',
    'Fixture-only native build identity is bound to this exact source commit and generated SDK hash; it is not a published release identity.',
    'The clipboard-unavailable negative explicitly injects a missing browser API; it is not evidence of an actual browser permission denial.',
    'No source, emitted JavaScript, project export body, executable build tree or screenshot pixels are included in the JSON artifact. Pure PNGs use a separate exact-name artifact.'],
  primaryAPIs: ['https://playwright.dev/docs/api/class-browser#browser-new-context', 'https://playwright.dev/docs/api/class-browsercontext#browser-context-grant-permissions'] };
function save() {
  mkdirSync('interface-evidence', { recursive: true });
  const text = JSON.stringify(report, null, 2) + '\n';
  assert.ok(Buffer.byteLength(text) <= 4 * 1024 * 1024, 'bounded interface evidence');
  writeFileSync('interface-evidence/report.json', text);
}
let stage = 'preflight';
const imageNames = new Set(['r0-desktop.png', 'r1-desktop.png', 'r1-touch.png']);
async function captureImage(page, name, profile, touch) {
  assert.ok(imageNames.has(name) && !report.images.some(image => image.path === name));
  stage = profile + ':visual:' + name;
  const activate = locator => touch ? locator.tap() : locator.click();
  await activate(page.getByRole('button', { name: 'Focus results', exact: true }));
  assert.equal(await page.locator('#source-pane').isVisible(), false, 'source body is excluded from result-focused visual evidence');
  await page.evaluate(async () => { await document.fonts.ready; window.scrollTo(0, 0); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
  const bytes = await page.screenshot({ type: 'png', fullPage: true });
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.ok(bytes.length <= 8 * 1024 * 1024);
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  assert.ok(width > 0 && width <= 2000 && height > 0 && width * height <= 32 * 1024 * 1024);
  mkdirSync('interface-images', { recursive: true }); writeFileSync('interface-images/' + name, bytes);
  report.images.push({ path: name, bytes: bytes.length, sha256: sha(bytes), width, height, profile, touch }); save();
  await activate(page.getByRole('button', { name: 'Restore split', exact: true }));
}
function diagnostic(ts, item, program) {
  const position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
  const relative = item.file ? path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/') : undefined;
  const file = relative && !relative.startsWith('/') && relative.split('/').every(part => /^[A-Za-z0-9_@.+-]+$/.test(part) && part !== '.' && part !== '..') ? relative : undefined;
  return { program, code: item.code, file, ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
}
function observe(context, origin, record, rawFailures) {
  context.on('page', page => {
    page.on('pageerror', error => { record.pageErrors.push(browserErrorMetadata(error, 'page')); save(); });
    page.on('console', message => { if (message.type() === 'error') { record.consoleErrors.push({ ...browserErrorMetadata(undefined, 'console'), argumentCount: message.args().length }); save(); } });
    page.on('requestfailed', request => { rawFailures.push({ url: request.url(), failure: request.failure() }); record.requestFailures.push({ category: 'request', code: 'REQUEST_FAILED', urlSHA256: sha(request.url()) }); save(); });
    page.on('response', response => { record.responses.push({ urlSHA256: sha(response.url()), status: response.status() }); });
  });
  return context.route('**/*', route => {
    const url = route.request().url();
    if (/^https?:/.test(url) && !url.startsWith(origin + '/crystal-developer/')) { record.externalRequests.push({ urlSHA256: sha(url) }); return route.abort('blockedbyclient'); }
    return route.continue();
  });
}
function classifyCancellations(record, rawFailures, start, phase, origin) {
  const candidates = rawFailures.slice(start);
  for (const failure of candidates) {
    const url = new URL(failure.url), relative = url.pathname.slice('/crystal-developer/'.length);
    assert.equal(url.origin, origin);
    assert.ok(record.assets.some(asset => asset.path === relative) && /\.(?:js|wasm)$/.test(relative), 'cancelled request must be a known owned executable asset');
    assert.equal(failure.failure?.errorText, 'net::ERR_ABORTED', 'only observed lifecycle aborts are classified');
    report.intentionalLifecycleCancellations.push({ phase, path: relative, failure: failure.failure.errorText });
    const index = record.requestFailures.findIndex(value => value.urlSHA256 === sha(failure.url));
    assert.ok(index >= 0); record.requestFailures.splice(index, 1);
  }
}
async function checkpoint(page) {
  return page.evaluate(() => {
    const value = window.crystalWorkbench?.snapshot;
    if (!value) return { available: false };
    return { available: true, ready: value.ready, busy: value.busy, state: value.state, revision: value.revision, runId: value.runId ?? null,
      artifacts: value.artifacts.length, diagnosticCodes: value.diagnostics.map(item => typeof item.code === 'number' && Number.isFinite(item.code) ? item.code :
        typeof item.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(item.code) ? item.code : 'UNCLASSIFIED') };
  });
}

try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/); save();
  stage = 'strict-semantics';
  const { default: ts } = await import('typescript');
  const common = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true,
    allowSyntheticDefaultImports: true, jsx: ts.JsxEmit.ReactJSX, baseUrl: process.cwd(),
    paths: Object.fromEntries(['colors', 'GLViewer', 'GLShape', 'Label', 'specs', 'GLModel', 'WebGL', 'WebGL/*'].map(name => [name, ['node_modules/3dmol/build/types/' + name]])) };
  report.typeDiagnostics = [];
  for (const program of [
    { name: 'actual-ui-and-both-native-profiles', files: ['apps/web/src/main.tsx', 'interface-fixture/crystal.tsx'], types: ['vite/client', 'react', 'react-dom'], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] },
    { name: 'r0-worker', files: ['apps/headless/src/r0-runtime.worker.ts', 'tests/runtime/build-assets.d.ts'], types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.webworker.d.ts'] },
    { name: 'r1-worker', files: ['apps/headless/src/r1-runtime.worker.ts', 'tests/runtime/build-assets.d.ts'], types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.webworker.d.ts'] },
  ]) {
    const checked = ts.createProgram(program.files, { ...common, types: program.types, lib: program.lib });
    report.typeDiagnostics.push(...ts.getPreEmitDiagnostics(checked).map(item => diagnostic(ts, item, program.name)));
  }
  save(); assert.deepEqual(report.typeDiagnostics, [], 'actual UI and Worker strict semantics');
  for (const profile of ['r0', 'r1']) {
    process.env.CRYSTAL_INTERFACE_FIXTURE_PROFILE = profile;
    stage = profile + '-build-and-browser';
    const record = report.profiles[profile] = { cases: {}, pageErrors: [], consoleErrors: [], requestFailures: [], externalRequests: [], responses: [] };
    const rawFailures = []; // Ephemeral local matching only, never serialized.
    await withHostedBrowser({ configFile: 'interface-fixture/vite.config.mjs', dist: '.interface-dist-' + profile, port: profile === 'r0' ? 4188 : 4189, report: record, save, metadataOnlyErrors: true }, async ({ browser, context, url }) => {
      const origin = new URL(url).origin;
      context.on('page', page => { page.on('requestfailed', request => rawFailures.push({ url: request.url(), failure: request.failure() })); });
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
      const cases = profile === 'r0' ? ['standalone', 'monaco', 'headless'] : ['standalone', 'monaco'];
      const run = async (selectedContext, mode, touch, name, expectedClipboardFallback) => {
        stage = profile + ':' + name + ':navigation';
        const page = await selectedContext.newPage(); let start = 0;
        try {
          await page.goto(url + '?mode=' + mode + (profile === 'r1' ? '&profile=r1' : ''));
          const result = await checkWorkbenchInterface(page, { profile, mode, touch, r1Enabled: profile === 'r1', onVisual: async visual => {
            if (visual === 'r0-tutorial' && profile === 'r0' && mode === 'standalone') {
              await page.getByRole('tab', { name: 'Crystal', exact: true }).click();
              await page.waitForSelector('[data-testid="crystal-view"][data-render-status="rendered"]');
              await captureImage(page, 'r0-desktop.png', profile, false);
              await page.getByRole('tab', { name: 'Table', exact: true }).click();
            } else if (visual === 'r1-costs' && profile === 'r1' && mode === 'standalone' && !touch) await captureImage(page, 'r1-desktop.png', profile, false);
            else if (visual === 'r1-table' && touch) await captureImage(page, 'r1-touch.png', profile, true);
          }, onPhase: async phase => {
            stage = profile + ':' + name + ':' + phase;
            report.progress = { profile, case: name, phase, checkpoint: await checkpoint(page) }; save();
            if (phase === 'intentional-stop') start = rawFailures.length;
            if (phase === 'stop-complete') classifyCancellations(record, rawFailures, start, name + ':intentional-stop', origin);
          } });
          const clipboard = result.checks.find(item => item.name === 'clipboard-or-labelled-fallback');
          assert.equal(clipboard.copyFallback, expectedClipboardFallback); assert.equal(clipboard.pasteFallback, expectedClipboardFallback);
          record.cases[name] = result; report.checks.push({ name: profile + ':' + name, state: 'passed', checks: result.checks.length }); save();
        } catch (error) {
          try { record.failureCheckpoint = await checkpoint(page); }
          catch (checkpointError) { record.failureCheckpoint = browserErrorMetadata(checkpointError, 'check'); }
          save(); throw error;
        } finally {
          const cleanupStart = rawFailures.length;
          try { await page.evaluate(async () => { await window.crystalWorkbench?.dispose(); }); }
          catch (error) { report.cleanupFailures.push({ case: name, phase: 'session.dispose', ...browserErrorMetadata(error, 'cleanup') }); }
          try { await page.close(); classifyCancellations(record, rawFailures, cleanupStart, name + ':owned-session-cleanup', origin); }
          catch (error) { report.cleanupFailures.push({ case: name, phase: 'page.close', ...browserErrorMetadata(error, 'cleanup') }); }
          save();
        }
      };
      for (const mode of cases) await run(context, mode, false, mode + '-keyboard-pointer', false);
      if (profile === 'r0') {
        const page = await context.newPage();
        try { await page.goto(url + '?profile=r1&mode=standalone'); await page.waitForFunction(() => window.crystalWorkbench?.snapshot.ready); assert.notEqual(await page.evaluate(() => window.crystalWorkbench.snapshot.profile), 'r1'); report.checks.push({ name: 'disabled-native-flag-cannot-be-enabled-by-url', state: 'passed' }); }
        finally { await page.evaluate(async () => { await window.crystalWorkbench?.dispose(); }); await page.close(); }
      } else {
        const touchContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
        try {
          await observe(touchContext, origin, record, rawFailures);
          await touchContext.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); });
          await run(touchContext, 'standalone', true, 'narrow-touch-api-unavailable-injected', true);
        } finally { await touchContext.close(); }
      }
      assert.deepEqual(report.cleanupFailures, []);
    });
  }
  stage = 'bounded-crystal-display';
  const geometry = report.geometry = { checks: [], pageErrors: [], consoleErrors: [], requestFailures: [], externalRequests: [], responses: [] };
  await withHostedBrowser({ configFile: 'interface-fixture/crystal.vite.config.mjs', dist: '.interface-crystal-dist', port: 4190,
    report: geometry, save, metadataOnlyErrors: true }, async ({ context, url }) => {
    const page = await context.newPage();
    try {
      await page.goto(url + 'crystal.html'); await page.waitForFunction(() => Boolean(window.crystalDisplayProbe));
      geometry.native = await page.evaluate(() => window.crystalDisplayProbe.nativeChecks());
      assert.equal(geometry.native.repeatedSites, 16); assert.equal(geometry.native.maximumDisplaySites, 5000);
      await page.evaluate(() => window.crystalDisplayProbe.show('ordered', [2, 2, 2]));
      await page.waitForSelector('[data-testid="crystal-view"][data-render-status="rendered"]');
      geometry.actualRepeated = await page.getByTestId('crystal-view').evaluate(element => ({ sites: Number(element.dataset.atomCount), webgl: element.dataset.webgl === 'true',
        repeat: element.dataset.repeat, originalId: element.dataset.originalId, displayId: element.dataset.displayId,
        geometrySHA256: element.dataset.geometryHash, markerBounds: JSON.parse(element.dataset.markerBounds) }));
      assert.equal(geometry.actualRepeated.sites, 16); assert.equal(geometry.actualRepeated.webgl, true);
      assert.equal(geometry.actualRepeated.repeat, '2,2,2'); assert.notEqual(geometry.actualRepeated.displayId, geometry.actualRepeated.originalId);
      assert.match(geometry.actualRepeated.geometrySHA256, /^[a-f0-9]{64}$/);
      for (const [min, max] of geometry.actualRepeated.markerBounds) { assert.equal(min, 0); assert.ok(Math.abs(max - 6.15) <= 1e-12); }
      assert.match(await page.getByTestId('crystal-display-identity').innerText(), /repeat 2 × 2 × 2/);
      geometry.checks.push({ name: 'actual-3dmol-sixteen-native-marker-coordinates-and-explicit-display-identity', state: 'passed' }); save();
      for (const kind of ['disordered', 'nonperiodic']) {
        await page.evaluate(kind => window.crystalDisplayProbe.show(kind, [2, 2, 2]), kind);
        await page.waitForSelector('[data-testid="crystal-view"][data-render-status="failed"]');
        assert.equal(await page.getByTestId('crystal-view').locator('canvas').count(), 0);
        geometry.checks.push({ name: kind + '-fallback-has-no-substitute-marker-canvas', state: 'passed' });
      }
      await page.evaluate(() => window.crystalDisplayProbe.show('ordered', [1, 1, 1]));
      await page.waitForSelector('[data-testid="crystal-view"][data-render-status="rendered"]');
      assert.equal(await page.getByTestId('crystal-view').getAttribute('data-atom-count'), '2');
      await page.evaluate(() => window.crystalDisplayProbe.clear()); await page.getByTestId('crystal-unmounted').waitFor();
      assert.equal(await page.locator('canvas').count(), 0);
      geometry.checks.push({ name: 'original-cell-recovery-and-owned-view-unmount', state: 'passed' }); save();
    } finally {
      try { await page.evaluate(() => window.crystalDisplayProbe?.close()); }
      catch (error) { report.cleanupFailures.push({ phase: 'crystal-root.close', ...browserErrorMetadata(error, 'cleanup') }); }
      await page.close();
    }
  });
  assert.deepEqual(report.cleanupFailures, []);
  assert.deepEqual(report.images.map(image => image.path).sort(), [...imageNames].sort(), 'all three exact image identities required');
  report.sourceHashes = Object.fromEntries(files.map(file => [file, sha(readFileSync(file))]));
  report.caseCount = report.checks.length; report.state = 'succeeded';
} catch (error) {
  report.state = 'failed'; report.failure = { stage, ...browserErrorMetadata(error, 'check') };
  process.exitCode = 1;
}
report.finishedAt = new Date().toISOString(); save();
