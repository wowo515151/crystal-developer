import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { withHostedBrowser, browserErrorMetadata } from './hosted-browser.mjs';
import { installCanvasPresentationObserver } from './canvas-presentation-observer.mjs';
const sha = value => createHash('sha256').update(value).digest('hex');
const files = ['renderer-binding-fixture/index.html', 'renderer-binding-fixture/main.ts', 'renderer-binding-fixture/vite.config.mjs',
  'scripts/check-renderer-binding.mjs', '.github/workflows/renderer-binding.yml', 'docs/renderer-binding.md',
  'scripts/canvas-presentation-observer.mjs', 'scripts/canvas-presentation-observer.test.mjs',
  'apps/web/index.html', 'apps/web/src/crystal-view.tsx', 'apps/web/src/crystal-display.ts', 'packages/core/src/structures.ts',
  'packages/contracts/generated/manifest.json', 'scripts/hosted-browser.mjs', 'scripts/hosted-tls.mjs', 'package-lock.json'];
const report = { schema: 1, kind: 'actual-library-owned-canvas-binding-diagnostic', state: 'running', engine: 'chromium',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [],
  limitations: ['Synthetic two-marker fixture, not a material/phase/property or native scientific workflow.',
    'Required Chromium baseline only. Firefox/WebKit are unmeasured by this bounded diagnostic.',
    'Loopback HTTPS with context-scoped fixture certificate trust; no deployment, public-PKI or actual-origin acceptance.',
    'Raw public 3Dmol viewer/getRenderer/getContext and standard WebGL.canvas observations; no third-party patch or substitute canvas.',
    'The actual imported CrystalView component is inspected separately. Its private owned context is not exposed and its context-loss result is not inferred from DOM markers.',
    'External standard presentation calls may identify an actual source context. This proves recorded object lineage, not GPU completion, source pixel correctness or coverage of the full displayed canvas.',
    'Only latest successful recorded presentation/write is eligible. Unrecognized later sources, clears and observed 2D writes/resizes invalidate older provenance. No general compositor/recursive copy matcher is provided.',
    'DOM/owned-canvas equality is observed, not assumed. This diagnostic does not mount/replace a production canvas or waive existing R1 graphics/byte gates.'] };
let phase = 'hosted-policy';
function save() {
  // The shared host keeps asset paths in memory for immutable inventory checks;
  // this diagnostic persists path digests instead of generated chunk names.
  const projected = { ...report, ...(report.assets ? { assets: report.assets.map(({ path: file, ...metadata }) => ({ pathSHA256: sha(file), ...metadata })) } : {}) };
  const text = JSON.stringify(projected, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 256 * 1024);
  mkdirSync('renderer-binding-evidence', { recursive: true }); writeFileSync('renderer-binding-evidence/report.json', text);
}
function pass(name) { report.checks.push({ name, state: 'passed' }); save(); }
function deadline(action, code) {
  return new Promise((resolve, reject) => { const timer = setTimeout(() => reject(Object.assign(new Error(), { code })), 30000);
    Promise.resolve().then(action).then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); }); });
}
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); assert.equal(process.argv.length, 2);
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch'); assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer'); assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  report.sourceHashes = Object.fromEntries(files.map(file => [file, sha(readFileSync(file))])); save();
  phase = 'production-csp-and-generated-bindings';
  const csp = file => { const matches = [...readFileSync(file, 'utf8').matchAll(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/g)]; assert.equal(matches.length, 1); return matches[0][1]; };
  assert.equal(csp('renderer-binding-fixture/index.html'), csp('apps/web/index.html')); report.productionCSPMatches = true;
  const generated = JSON.parse(readFileSync('packages/contracts/generated/manifest.json', 'utf8')); report.generatedArtifacts = {};
  for (const file of ['packages/contracts/generated/dtos.d.ts', 'packages/contracts/generated/validators.mjs', 'packages/contracts/generated/validators.d.mts']) {
    const body = readFileSync(file); assert.ok(body.length > 0 && body.length <= 16 * 1024 * 1024); const digest = sha(body);
    assert.equal(digest, generated.outputHashes[file]); report.generatedArtifacts[file] = { bytes: body.length, sha256: digest, matchesTrackedManifest: true };
  }
  for (const [name, version] of [['3dmol', '3.0.0'], ['react', '19.3.1'], ['react-dom', '19.3.1'], ['vite', '8.4.0']]) assert.equal(JSON.parse(readFileSync('node_modules/' + name + '/package.json', 'utf8')).version, version);
  report.versions = { '3dmol': '3.0.0', react: '19.3.1', 'react-dom': '19.3.1', vite: '8.4.0' }; save();
  phase = 'strict-firstparty-and-actual-component-types';
  const { default: ts } = await import('typescript'); assert.equal(ts.version, '5.9.3');
  const program = ts.createProgram(['renderer-binding-fixture/main.ts'], { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.ReactJSX, strict: true, noEmit: true, skipLibCheck: false,
    allowImportingTsExtensions: true, allowSyntheticDefaultImports: true, types: ['vite/client'],
    lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'], baseUrl: process.cwd(),
    paths: Object.fromEntries(['colors', 'GLViewer', 'GLShape', 'Label', 'specs', 'GLModel', 'WebGL', 'WebGL/*'].map(name => [name, ['node_modules/3dmol/build/types/' + name]])) });
  const diagnostics = ts.getPreEmitDiagnostics(program); report.typeDiagnosticCount = diagnostics.length;
  report.typeDiagnostics = diagnostics.slice(0, 64).map(item => {
    const relative = item.file && path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/');
    const point = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
    return { code: item.code, ...(relative && !relative.startsWith('../') && /^[A-Za-z0-9_@./+-]{1,512}$/.test(relative) ? { file: relative } : {}),
      ...(point ? { line: point.line + 1, column: point.character + 1 } : {}) };
  }); save(); assert.equal(diagnostics.length, 0); pass('strict-actual-library-and-component-types');
  phase = 'actual-hosted-renderer-binding';
  await withHostedBrowser({ configFile: 'renderer-binding-fixture/vite.config.mjs', dist: 'dist-renderer-binding', port: 4184,
    report, save, secureFixture: true, metadataOnlyErrors: true }, async ({ context, url }) => {
    const page = await context.newPage(); let rawNeedsCleanup = false, reactNeedsCleanup = false, observer, rawKnown;
    const ownedHandles = new Set();
    const keep = handle => { assert.ok(ownedHandles.size < 128); ownedHandles.add(handle); return handle; };
    report.presentation = { scope: 'external-standard-API-object-lineage-only; no-pixel-read-or-GPU-completion-claim' };
    const read = async () => { const text = await page.locator('#receipt').textContent(); assert.ok(text && Buffer.byteLength(text) <= 32768);
      const receipt = JSON.parse(text); assert.equal(receipt.schema, 1); assert.equal(receipt.sampleKind, 'synthetic-two-markers'); assert.equal(receipt.sampleCount, 2);
      report.binding = receipt; save();
      if (receipt.failure) throw Object.assign(new Error(), { code: typeof receipt.failure.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(receipt.failure.code) ? receipt.failure.code : 'FIXTURE_OPERATION_FAILED' });
      return receipt; };
    async function action(button, stage) {
      await page.locator('#' + button).click();
      await page.waitForFunction(stage => { const text = document.getElementById('receipt')?.textContent; if (!text) return false; const receipt = JSON.parse(text); return Boolean(receipt.stages?.[stage] || receipt.failure); }, stage, { timeout: 90000 });
      const value = await read(); report.binding = value; save(); return value.stages[stage];
    }
    async function inspectCanvases(selector, label, known, capture = false) {
      const canvases = page.locator(selector + ' canvas'), count = await canvases.count(); assert.ok(count <= 8);
      const views = [], contexts = [];
      for (let index = 0; index < count; index++) {
        const element = await canvases.nth(index).elementHandle(); assert.ok(element); const canvas = keep(element);
        const captured = keep(await deadline(() => observer.evaluateHandle((observer, html) => observer.capture(html), canvas), 'PRESENTATION_HANDLE_TIMEOUT'));
        const metadata = await deadline(() => captured.evaluate(captured => captured.metadata), 'PRESENTATION_INSPECTION_TIMEOUT');
        assert.equal(metadata.statistics.methodsIntact, true); assert.equal(metadata.statistics.recordingError, false);
        const matchesKnownRawRendererContext = known ? await deadline(() => captured.evaluate((captured, known) => Boolean(captured.context && captured.context === known), known), 'PRESENTATION_INSPECTION_TIMEOUT') : null;
        const view = { ...metadata, matchesKnownRawRendererContext }; views.push(view);
        if (capture && metadata.nativeWebGLInstance) {
          const source = keep(await deadline(() => captured.evaluateHandle(captured => captured.context), 'PRESENTATION_HANDLE_TIMEOUT'));
          const exactHandle = await deadline(() => captured.evaluate((captured, source) => Boolean(captured.context && captured.context === source), source), 'PRESENTATION_INSPECTION_TIMEOUT');
          assert.equal(exactHandle, true); contexts.push({ handle: source, canvasIndex: index, lossSupported: metadata.lossSupported });
        }
        view.captureStillLatest = await deadline(() => captured.evaluate(captured => captured.isCurrent()), 'PRESENTATION_INSPECTION_TIMEOUT');
        if (contexts.at(-1)?.canvasIndex === index) contexts.at(-1).captureWasLatestAtInspection = view.captureStillLatest;
      }
      report.presentation[label] = { domCanvasCount: count, views, capturedSourceContexts: contexts.length,
        componentPrivateGetRendererRead: false }; save(); return contexts;
    }
    async function inspectLoss(contexts, label) {
      const values = [];
      for (const item of contexts) values.push({ canvasIndex: item.canvasIndex, lossSupported: item.lossSupported,
        captureWasLatestAtInspection: item.captureWasLatestAtInspection,
        actualSourceContextLost: await deadline(() => item.handle.evaluate(context => context.isContextLost()), 'PRESENTATION_LOSS_INSPECTION_TIMEOUT') });
      report.presentation[label] = values; save();
    }
    try {
      const key = '__cd_canvas_presentation_' + randomBytes(16).toString('hex');
      await deadline(() => page.addInitScript(installCanvasPresentationObserver, { bridgeKey: key }), 'PRESENTATION_INIT_TIMEOUT');
      await page.goto(url, { waitUntil: 'networkidle' });
      observer = await deadline(() => page.evaluateHandle(key => {
        const descriptor = Object.getOwnPropertyDescriptor(globalThis, key), value = descriptor?.value;
        if (value?.kind !== 'external-canvas-presentation-observer' || value.schema !== 1) throw Object.assign(new Error(), { code: 'PRESENTATION_OBSERVER_MISSING' });
        if (!Reflect.deleteProperty(globalThis, key)) throw Object.assign(new Error(), { code: 'PRESENTATION_BRIDGE_RETAINED' });
        return value;
      }, key), 'PRESENTATION_CLAIM_TIMEOUT');
      report.presentation.temporaryObserverBridgeRemoved = true;
      rawNeedsCleanup = true; const initialized = await action('raw-start', 'rawInitialized');
      assert.equal(initialized.nativeWebGLInstance, true); assert.equal(initialized.contextLive, true);
      rawKnown = keep(await deadline(() => page.evaluateHandle(() => {
        const host = document.getElementById('raw-host'), descriptor = host && Object.getOwnPropertyDescriptor(host, '__rendererBindingRawOwnedContext');
        if (!descriptor?.value || !Reflect.deleteProperty(host, '__rendererBindingRawOwnedContext')) throw Object.assign(new Error(), { code: 'RAW_PROBE_CONTEXT_BRIDGE_MISSING' });
        return descriptor.value;
      }), 'RAW_PROBE_CONTEXT_HANDLE_TIMEOUT'));
      report.presentation.rawOwnedContextBridgeRemoved = true;
      assert.equal(await deadline(() => rawKnown.evaluate(context => !context.isContextLost()), 'RAW_PROBE_CONTEXT_INSPECTION_TIMEOUT'), true);
      await inspectCanvases('#raw-host', 'rawInitialized', rawKnown);
      phase = 'actual-two-marker-rendered-owned-binding'; const rendered = await action('raw-render', 'rawRendered');
      assert.equal(rendered.nativeWebGLInstance, true); assert.equal(rendered.contextLive, true); assert.equal(rendered.contextIdentityPreserved, true); assert.equal(rendered.selectedMarkerCount, 2);
      // Connectivity/equality are the unknown being measured, not a condition
      // silently forced by replacing, cloning or probing another canvas.
      assert.ok(['webgl1', 'webgl2'].includes(rendered.contextType)); assert.ok(rendered.domCanvasCount <= 8);
      const rawSources = await inspectCanvases('#raw-host', 'rawRendered', rawKnown, true);
      pass('actual-owned-context-and-dom-binding-observed');
      phase = 'raw-owned-context-cleanup'; const cleanup = await action('raw-cleanup', 'rawCleanup'); rawNeedsCleanup = false;
      assert.equal(cleanup.lossSupported, true); assert.equal(cleanup.lossObserved, true);
      assert.ok(['html-canvas', 'offscreen-canvas'].includes(rendered.contextCanvasType));
      assert.equal(cleanup.ownedCanvasDisconnected, rendered.contextCanvasType === 'html-canvas' ? true : null);
      assert.equal(cleanup.hostChildren, 0); assert.equal(cleanup.domCanvasCount, 0);
      report.presentation.actualRawOwnedContextLost = await deadline(() => rawKnown.evaluate(context => context.isContextLost()), 'RAW_PROBE_CONTEXT_INSPECTION_TIMEOUT');
      save(); assert.equal(report.presentation.actualRawOwnedContextLost, true); await inspectLoss(rawSources, 'rawPresentationSourceLossAfterCleanup');
      pass('actual-owned-context-loss-and-raw-dom-drain');
      phase = 'actual-imported-crystal-component'; reactNeedsCleanup = true; await action('react-start', 'reactMounted');
      await page.waitForFunction(() => ['rendered', 'failed'].includes(document.querySelector('#react-host [data-testid="crystal-view"]')?.dataset.renderStatus ?? ''), undefined, { timeout: 90000 });
      const react = await action('react-inspect', 'reactRendered'); assert.equal(react.status, 'rendered'); assert.equal(react.nativeWebGLMarker, true);
      assert.equal(react.originalFixtureIdentityMatches, true); assert.equal(react.displayedMarkers, 2); assert.match(react.geometrySHA256, /^[a-f0-9]{64}$/); assert.ok(react.domCanvasCount > 0 && react.domCanvasCount <= 8);
      const componentSources = await inspectCanvases('#react-host', 'componentRendered', null, true);
      pass('actual-crystal-component-rendered-with-private-binding-unclaimed');
      phase = 'actual-component-unmount'; const reactCleanup = await action('react-cleanup', 'reactCleanup'); reactNeedsCleanup = false;
      assert.equal(reactCleanup.hostChildren, 0); assert.equal(reactCleanup.domCanvasCount, 0); assert.equal(reactCleanup.heldDomCanvasesDisconnected, true);
      await inspectLoss(componentSources, 'componentPresentationSourceLossAfterUnmount');
      pass('actual-component-unmount-and-dom-drain');
    } finally {
      report.fixtureCleanupFailures = [];
      for (const [needed, button, stage] of [[rawNeedsCleanup, 'raw-cleanup', 'rawCleanup'], [reactNeedsCleanup, 'react-cleanup', 'reactCleanup']]) {
        if (needed) { try { await action(button, stage); } catch (error) { report.fixtureCleanupFailures.push(browserErrorMetadata(error, 'cleanup')); } }
      }
      if (observer) {
        try {
          report.presentation.finalStatistics = await deadline(() => observer.evaluate(observer => observer.status()), 'PRESENTATION_FINAL_STATISTICS_TIMEOUT'); save();
          report.presentation.observerCleanup = await deadline(() => observer.evaluate(observer => observer.dispose()), 'PRESENTATION_OBSERVER_CLOSE_TIMEOUT'); save();
          assert.equal(report.presentation.finalStatistics.methodsIntact, true); assert.equal(report.presentation.finalStatistics.recordingError, false);
          assert.equal(report.presentation.observerCleanup.conflicts, 0); assert.equal(report.presentation.observerCleanup.restored, report.presentation.finalStatistics.patchedDescriptors);
        } catch (error) { report.fixtureCleanupFailures.push(browserErrorMetadata(error, 'cleanup')); }
        try { await deadline(() => observer.dispose(), 'PRESENTATION_OBSERVER_HANDLE_CLOSE_TIMEOUT'); } catch (error) { report.fixtureCleanupFailures.push(browserErrorMetadata(error, 'cleanup')); }
      }
      for (const handle of ownedHandles) { try { await deadline(() => handle.dispose(), 'PRESENTATION_OWNED_HANDLE_CLOSE_TIMEOUT'); } catch (error) { report.fixtureCleanupFailures.push(browserErrorMetadata(error, 'cleanup')); } }
      try { await deadline(() => page.close(), 'FIXTURE_PAGE_CLOSE_TIMEOUT'); } catch (error) { report.fixtureCleanupFailures.push(browserErrorMetadata(error, 'cleanup')); }
      save(); assert.deepEqual(report.fixtureCleanupFailures, []);
    }
  });
  phase = 'owned-https-fixture-cleanup'; assert.equal(report.testCertificateRemoved, true); assert.deepEqual(report.hostedCleanupFailures, []);
  pass('owned-browser-and-test-certificate-cleanup'); assert.equal(report.checks.length, 6); report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { phase, ...browserErrorMetadata(error) }; process.exitCode = 1; }
save();
