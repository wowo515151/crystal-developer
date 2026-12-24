import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { assertReleaseBinding } from './release-binding.mjs';
import { tutorialStudy, tutorialStructure } from '../apps/web/src/tutorial.ts';
assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
const site = 'https://wowo515151.github.io/crystal-developer/', sha = bytes => createHash('sha256').update(bytes).digest('hex');
const report = { schema: 1, task: 'CD-023', state: 'running', kind: 'actual-pages-three-engine-readiness', startedAt: new Date().toISOString(),
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  pagesURL: process.env.PAGES_URL, engines: {}, publicFetches: [], checks: [],
  profile: { runner: 'standard GitHub-hosted Linux', viewport: { width: 1440, height: 1000 }, headless: true,
    network: 'actual hosted-runner internet; no simulated bandwidth/latency', cpu: 'unthrottled hosted runner; no physical desktop equivalence',
    cold: 'fresh isolated browser context for each mode', warm: 'normal second navigation, identical URL/page/context after completed cold study and network drain',
    routing: 'none; no request interception or HTTP-cache override', serviceWorkers: 'blocked; this release requires no service worker' },
  limitations: ['Playwright engines are Chromium/Firefox/WebKit, not branded Chrome/Edge/Safari or physical iOS/Android.',
    'Actual Safari/iOS release checks and real midrange mobile/reference desktop profiles remain unmeasured.',
    'No standalone guest-runtime/dataset-ready timestamp is exposed; actual WASM and synthetic dataset use are confirmed by the completed study.',
    'ResourceTiming covers page/navigation entries; Worker-internal fetches can be absent. Request.sizes coverage and unknown/zero values are reported separately.',
    'Gzip inventory sizes are estimates of compression, not actual browser transfer observations.', 'R0 synthetic data only; no R1/R2 scientific capability acceptance.'] };
const save = () => { mkdirSync('pages-readiness-evidence', { recursive: true }); const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 4 * 1024 * 1024); writeFileSync('pages-readiness-evidence/report.json', text); };
const selectedHeaders = headers => Object.fromEntries(['content-type', 'content-encoding', 'cache-control', 'etag', 'last-modified', 'content-length', 'age', 'vary',
  'content-security-policy', 'cross-origin-opener-policy', 'cross-origin-embedder-policy', 'cross-origin-resource-policy', 'x-content-type-options'].map(key => [key, headers[key] ?? null]));
const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
const expected = { repository: report.sourceRepository, ref: report.sourceRef, commit: process.env.EXPECTED_SOURCE_COMMIT,
  runId: process.env.EXPECTED_WORKFLOW_RUN_ID, attempt: process.env.EXPECTED_WORKFLOW_RUN_ATTEMPT,
  base: '/crystal-developer/', releaseId: process.env.EXPECTED_RELEASE_ID, releaseSHA256: process.env.EXPECTED_RELEASE_SHA256,
  inventorySHA256: process.env.EXPECTED_INVENTORY_SHA256, lockSHA256: process.env.EXPECTED_LOCK_SHA256,
  toolchain: { node: 'v' + manifest.engines.node, npm: manifest.engines.npm, vite: manifest.devDependencies.vite,
    typescript: manifest.dependencies.typescript, monaco: manifest.dependencies['monaco-editor'],
    quickjs: manifest.dependencies['quickjs-emscripten-core'], quickjsVariant: manifest.dependencies['@jitl/quickjs-wasmfile-release-sync'] } };
async function publicBytes(relative, limit) {
  assert.match(relative, /^[A-Za-z0-9_./@+ -]+$/); assert.ok(relative.split('/').every(part => part && part !== '.' && part !== '..'));
  const url = new URL(relative, site); assert.ok(url.href.startsWith(site));
  const response = await fetch(url, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30000) });
  assert.equal(response.status, 200, relative); assert.equal(response.url, url.href);
  const parts = []; let length = 0;
  for await (const part of response.body) { length += part.length; assert.ok(length <= limit, 'public response byte bound'); parts.push(part); }
  const bytes = Buffer.concat(parts); report.publicFetches.push({ path: relative, bytes: bytes.length, sha256: sha(bytes), status: response.status, headers: selectedHeaders(Object.fromEntries(response.headers)) }); return bytes;
}
async function boundMetadata() {
  const releaseBytes = await publicBytes('release.json', 4 * 1024 * 1024), inventoryBytes = await publicBytes('asset-inventory.json', 4 * 1024 * 1024);
  return assertReleaseBinding({ releaseBytes, inventoryBytes }, expected);
}
function summarySizes(requests) {
  const completed = requests.filter(item => item.state === 'finished'), known = completed.filter(item => item.sizes !== null);
  return { requests: requests.length, completed: completed.length, sizesAvailable: known.length, sizesUnavailable: completed.length - known.length,
    reportedEncodedResponseBodyBytes: known.reduce((sum, item) => sum + item.sizes.responseBodySize, 0),
    reportedResponseHeaderBytes: known.reduce((sum, item) => sum + item.sizes.responseHeadersSize, 0),
    zeroBodyObservations: known.filter(item => item.sizes.responseBodySize === 0).length,
    interpretation: 'Playwright reported encoded response sizes. Cache/engine behavior can make zero or cached sizes ambiguous; these are not substituted for missing ResourceTiming transferSize.' };
}
let browser, context;
try {
  save(); assert.equal(report.pagesURL, site); assert.equal(expected.commit, report.sourceCommit);
  assert.equal(expected.runId, report.workflowRunId); assert.equal(expected.attempt, report.workflowRunAttempt);
  assert.match(process.env.EXPECTED_PAGES_ARTIFACT_ID, /^[1-9][0-9]*$/);
  const { release, inventory } = await boundMetadata();
  report.expectedBuild = { ...expected, pagesArtifactId: process.env.EXPECTED_PAGES_ARTIFACT_ID };
  const knownFiles = new Map(inventory.files.map(file => [file.path, file]));
  const seenAssets = new Set();
  const playwrightMetadata = JSON.parse(readFileSync('node_modules/playwright/package.json', 'utf8'));
  assert.equal(playwrightMetadata.version, manifest.devDependencies['@playwright/test']); report.playwright = playwrightMetadata.version;
  const provisionStarted = Date.now();
  const provision = spawnSync(process.execPath, ['node_modules/playwright/cli.js', 'install', '--with-deps', 'chromium', 'firefox', 'webkit'], { stdio: 'inherit', timeout: 900000 });
  report.provision = { exitCode: provision.status, elapsedMs: Date.now() - provisionStarted }; save(); assert.equal(provision.status, 0, 'hosted three-engine provisioning');
  const playwright = await import('@playwright/test');
  const requiredWebGL = (process.env.PAGES_REQUIRE_WEBGL_ENGINES ?? 'chromium').split(',').filter(Boolean);
  assert.ok(requiredWebGL.every(name => ['chromium', 'firefox', 'webkit'].includes(name)));
  let baseline;
  for (const engineName of ['chromium', 'firefox', 'webkit']) {
    browser = await playwright[engineName].launch({ headless: true });
    const engine = report.engines[engineName] = { version: browser.version(), launch: 'passed', modes: {}, checks: [] }; save();
    for (const mode of ['monaco', 'standalone', 'headless']) {
      context = await browser.newContext({ viewport: report.profile.viewport, serviceWorkers: 'block' });
      const record = engine.modes[mode] = { passes: {}, requests: [], pageErrors: [], consoleErrors: [], lifecycle: [] };
      let phase = 'cold-startup'; const pending = new Set(), work = [], requestRecords = new WeakMap();
      const track = promise => { work.push(promise.catch(error => { record.observerError = String(error.message).slice(0, 1000); })); };
      context.on('request', request => {
        if (record.requests.length >= 1000) { record.observerError = 'browser request-count bound exceeded'; void page.close().catch(() => {}); return; }
        const item = { phase, url: request.url(), method: request.method(), type: request.resourceType(), startedAt: Date.now(), state: 'pending', sizes: null };
        record.requests.push(item); requestRecords.set(request, item); pending.add(request);
      });
      context.on('requestfinished', request => {
        pending.delete(request); const item = requestRecords.get(request); if (!item) return;
        item.state = 'finished'; item.finishedAt = Date.now();
        track((async () => {
          try { const sizes = await request.sizes(); if (Object.values(sizes).every(value => Number.isFinite(value) && value >= 0)) item.sizes = sizes; else item.sizesUnavailable = 'engine returned invalid/unavailable values'; }
          catch (error) { item.sizesUnavailable = String(error.message).slice(0, 300); }
          const response = await request.response(); if (response) { item.status = response.status(); item.headers = selectedHeaders(await response.allHeaders()); }
          try { item.timing = request.timing(); } catch { item.timing = null; }
        })());
      });
      context.on('requestfailed', request => { pending.delete(request); const item = requestRecords.get(request); if (item) { item.state = 'failed'; item.failure = request.failure()?.errorText ?? 'unknown'; item.failurePhase = phase; } });
      const page = await context.newPage(); page.setDefaultTimeout(60000);
      page.on('pageerror', error => record.pageErrors.push({ phase, message: error.message.slice(0, 4000) }));
      page.on('console', message => { if (message.type() === 'error') record.consoleErrors.push({ phase, message: message.text().slice(0, 4000) }); });
      for (const temperature of ['cold', 'warm']) {
        phase = temperature + '-startup'; const requestStart = record.requests.length;
        const observed = record.passes[temperature] = { state: 'running', cacheContext: temperature === 'cold' ? 'fresh-context' : 'same-context-normal-navigation', milestones: {} }; save();
        const began = performance.now();
        const navigation = await page.goto(site + '?profile=r0&mode=' + mode, { waitUntil: 'domcontentloaded', timeout: 60000 });
        assert.ok(navigation); assert.equal(navigation.status(), 200); observed.milestones.domContentLoadedMs = performance.now() - began;
        await page.waitForFunction(() => [...document.querySelectorAll('.source-panel textarea')].some(element => !element.disabled && !element.readOnly && element.isConnected));
        observed.milestones.shellEditableMs = performance.now() - began;
        observed.shell = await page.evaluate(() => { const area = [...document.querySelectorAll('.source-panel textarea')].find(element => !element.disabled && !element.readOnly); return { tag: area?.tagName, id: area?.id ?? '', readOnly: area?.readOnly ?? null, disabled: area?.disabled ?? null, hasWorkbench: !!window.crystalWorkbench }; });
        await page.waitForFunction(() => window.crystalWorkbench?.snapshot.ready && !window.crystalWorkbench.snapshot.busy);
        observed.milestones.sessionReadyMs = performance.now() - began;
        observed.milestones.editorCompilerReadyMs = mode === 'headless' ? null : observed.milestones.sessionReadyMs;
        observed.milestones.guestRuntimeReadyMs = null;
        phase = temperature + '-capabilities';
        observed.capabilities = await page.evaluate(() => {
          const probe = type => {
            // Each context belongs to this probe only, never to the 3Dmol viewer.
            const canvas = document.createElement('canvas'); let gl;
            const detail = { available: false, ownedSeparateCanvas: true, version: null, contextLossExtension: false, lossRequested: false, lossObservedImmediately: null };
            try { gl = canvas.getContext(type); } catch (error) { return { ...detail, creationError: String(error.message).slice(0, 300) }; }
            if (!gl) return detail;
            detail.available = true;
            try { detail.version = String(gl.getParameter(gl.VERSION)); detail.contextAlreadyLost = gl.isContextLost(); }
            catch (error) { detail.inspectionError = String(error.message).slice(0, 300); }
            try { const loss = gl.getExtension('WEBGL_lose_context'); detail.contextLossExtension = !!loss; if (loss) { loss.loseContext(); detail.lossRequested = true; } detail.lossObservedImmediately = gl.isContextLost(); }
            catch (error) { detail.releaseError = String(error.message).slice(0, 300); }
            // A returned context remains evidence of availability even if inspection or cleanup failed.
            return detail;
          };
          const webgl2 = probe('webgl2'), webgl1 = probe('webgl');
          return { worker: typeof Worker === 'function', wasm: typeof WebAssembly === 'object', bigint: typeof BigInt === 'function', cryptoSubtle: !!crypto.subtle,
            webgl: webgl1.available || webgl2.available, webgl1, webgl2, secureContext: isSecureContext,
            crossOriginIsolated, sharedArrayBuffer: typeof SharedArrayBuffer === 'function', userAgent: navigator.userAgent,
            hardwareConcurrency: navigator.hardwareConcurrency, deviceMemory: navigator.deviceMemory ?? null };
        });
        assert.equal(observed.capabilities.worker, true); assert.equal(observed.capabilities.wasm, true); assert.equal(observed.capabilities.bigint, true); assert.equal(observed.capabilities.secureContext, true);
        phase = temperature + '-study';
        observed.study = await page.evaluate(async source => {
          const session = window.crystalWorkbench, began = performance.now(), states = [];
          const unsubscribe = session.subscribe(snapshot => { if (states.at(-1)?.state !== snapshot.state) states.push({ state: snapshot.state, elapsedMs: performance.now() - began }); });
          try {
            session.setSource(source); await session.run(); const result = session.latestResult, artifacts = [];
            for (const artifact of session.snapshot.artifacts) artifacts.push(await session.readArtifact(artifact.id));
            const hash = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))).map(value => value.toString(16).padStart(2, '0')).join('');
            return { elapsedMs: performance.now() - began, state: session.snapshot.state, mode: session.snapshot.mode, busy: session.snapshot.busy, ready: session.snapshot.ready,
              sourceHash: session.snapshot.sourceHash, revision: result.run.source.revision, diagnostics: session.snapshot.diagnostics,
              compilerVersion: result.compilation?.compilerVersion, javascriptSHA256: await hash(result.compilation.emitted.javascript), sourceMapSHA256: await hash(result.compilation.emitted.sourceMap),
              runtime: { state: result.runtime?.state, stats: result.runtime?.stats }, states,
              artifacts: artifacts.map(item => ({ summary: item.summary, sourceHash: item.source.hash, sourceRevision: item.source.revision, value: item.value })) };
          } finally { unsubscribe(); }
        }, tutorialStudy);
        observed.milestones.studySettledMs = performance.now() - began;
        const study = observed.study; assert.equal(study.state, 'succeeded'); assert.equal(study.busy, false); assert.equal(study.ready, true);
        assert.equal(study.sourceHash, sha(tutorialStudy)); assert.equal(study.compilerVersion, expected.toolchain.typescript);
        assert.equal(study.runtime.stats.disposed, true); assert.equal(study.runtime.stats.workerTerminated, true);
        assert.ok(study.artifacts.every(item => item.summary.status === 'complete' && item.sourceHash === sha(tutorialStudy)));
        const table = study.artifacts.find(item => item.value?.kind === 'table'), crystal = study.artifacts.find(item => item.value?.kind === 'crystal'), output = study.artifacts.find(item => item.summary.name === 'cell-summary.json');
        assert.ok(table && crystal && output); assert.deepEqual(crystal.value.structure, tutorialStructure); assert.equal(table.value.table.rows[0].sites, 2);
        assert.equal(crystal.summary.provenance.origin, 'synthetic_fixture');
        const comparable = { table: table.value.table, structure: crystal.value.structure, output: output.value, javascriptSHA256: study.javascriptSHA256, sourceMapSHA256: study.sourceMapSHA256 };
        if (baseline) assert.deepEqual(comparable, baseline, 'cross-engine/editor/cold-warm data+emit/map parity'); else baseline = comparable;
        observed.dataParitySHA256 = sha(JSON.stringify(comparable));
        phase = temperature + '-inspection';
        observed.retainedInspection = { afterVMDisposal: true, artifacts: study.artifacts.length, tableRows: table.value.table.rows.length, structureSites: crystal.value.structure.sites.length };
        observed.milestones.crystalReadyMs = null;
        if (mode !== 'headless' && observed.capabilities.webgl) {
          phase = temperature + '-render'; await page.getByRole('tab', { name: 'Crystal', exact: true }).click();
          await page.waitForSelector('[data-testid="crystal-view"][data-render-status="rendered"]', { timeout: 60000 });
          observed.render = await page.locator('[data-testid="crystal-view"]').evaluate(element => ({ atoms: element.dataset.atomCount, webgl: element.dataset.webgl, canvas: !!element.querySelector('canvas') }));
          assert.equal(observed.render.webgl, 'true'); assert.equal(observed.render.atoms, '2'); assert.equal(observed.render.canvas, true);
          observed.milestones.crystalReadyMs = performance.now() - began;
        } else {
          observed.render = { state: 'not-requested', reason: mode === 'headless' ? 'data-only headless profile' : 'actual browser WebGL unavailable', dataInspectionSucceeded: true };
          if (mode !== 'headless' && requiredWebGL.includes(engineName)) assert.fail('WebGL required in this declared engine profile');
        }
        await page.waitForFunction(() => window.crystalWorkbench?.snapshot.ready && !window.crystalWorkbench.snapshot.busy);
        observed.metaCSP = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
        assert.ok(observed.metaCSP.includes("script-src 'self' 'wasm-unsafe-eval'")); assert.ok(!observed.metaCSP.includes("'unsafe-eval'")); assert.ok(observed.metaCSP.includes("connect-src 'self'"));
        observed.performance = await page.evaluate(() => {
          const fields = item => ({ name: item.name, initiatorType: item.initiatorType ?? 'navigation', startTime: item.startTime, responseEnd: item.responseEnd, duration: item.duration,
            transferSize: Number.isFinite(item.transferSize) ? item.transferSize : null, encodedBodySize: Number.isFinite(item.encodedBodySize) ? item.encodedBodySize : null,
            decodedBodySize: Number.isFinite(item.decodedBodySize) ? item.decodedBodySize : null, nextHopProtocol: item.nextHopProtocol ?? null, deliveryType: item.deliveryType ?? null });
          return { navigation: performance.getEntriesByType('navigation').map(fields), resources: performance.getEntriesByType('resource').map(fields), measuredAtMs: performance.now() };
        });
        // Drain real outstanding requests before navigation/teardown; this wait is not a readiness milestone.
        const drainDeadline = Date.now() + 30000;
        while (pending.size && Date.now() < drainDeadline) await new Promise(resolve => setTimeout(resolve, 25));
        assert.equal(pending.size, 0, 'positive phase still has unfinished requests before navigation'); await Promise.all(work);
        observed.network = summarySizes(record.requests.slice(requestStart));
        const timed = [...observed.performance.navigation, ...observed.performance.resources];
        observed.resourceTiming = { coverage: 'navigation/page entries; Worker-internal fetch coverage incomplete', entries: timed.length,
          reportedTransferBytes: timed.filter(item => item.transferSize !== null).reduce((sum, item) => sum + item.transferSize, 0),
          unavailableTransferEntries: timed.filter(item => item.transferSize === null).length,
          cacheCompatibleZeroTransfers: timed.filter(item => item.transferSize === 0 && item.decodedBodySize > 0).length };
        observed.targets = { profileApplicable: false, reason: 'Unthrottled hosted runner differs from declared reference desktop and real mobile',
          proposedShellMs: 2500, shellWithinProposedTime: observed.milestones.shellEditableMs <= 2500, proposedDesktopFirstUseMs: 8000,
          studyWithinProposedTime: observed.milestones.studySettledMs <= 8000, shellCompressedTargetBytes: 350 * 1024,
          desktopFirstUseCompressedTargetBytes: 6 * 1024 * 1024, simpleFirstUseCompressedTargetBytes: 3 * 1024 * 1024,
          byteTargetEvaluation: 'ResourceTiming and Request.sizes observations are retained; no invented complete transfer total substitutes for engine/Worker gaps.' };
        observed.state = 'passed'; save();
      }
      const positives = record.requests.filter(item => item.phase !== 'teardown');
      assert.deepEqual(record.pageErrors, []); assert.deepEqual(record.consoleErrors, []); assert.equal(record.observerError, undefined);
      assert.deepEqual(positives.filter(item => item.state === 'failed'), [], 'unexpected positive request failure');
      for (const item of positives.filter(value => /^https?:/.test(value.url))) {
        assert.ok(item.url.startsWith(site), 'request left published project prefix'); assert.equal(item.method, 'GET');
        assert.ok(item.status === 200 || item.status === 304, 'unexpected actual asset response status');
        const relative = new URL(item.url).pathname.slice(new URL(site).pathname.length) || 'index.html';
        assert.ok(knownFiles.has(relative), 'browser requested asset absent from trusted inventory: ' + relative); seenAssets.add(relative);
        if (relative.endsWith('.wasm')) assert.match(item.headers?.['content-type'] ?? '', /^application\/wasm\b/i);
        if (relative.endsWith('.js')) assert.match(item.headers?.['content-type'] ?? '', /(?:text|application)\/javascript/i);
      }
      phase = 'teardown'; await context.close(); await Promise.all(work); record.lifecycle.push({ phase: 'teardown', intent: 'Completed positive profiles closed after real readiness/network drain', failures: record.requests.filter(item => item.failurePhase === 'teardown').length }); context = undefined; save();
    }
    engine.checks.push('all rich/plain/headless cold/warm studies and cross-engine data+emit/map parity');
    await browser.close(); browser = undefined; await boundMetadata(); save();
  }
  const responseBaseline = inventory.files.filter(file => file.path === 'index.html' || /\.wasm$|worker.*\.js$/.test(file.path)).map(file => file.path);
  for (const name of [...new Set([...seenAssets, ...responseBaseline])].sort()) {
    const file = knownFiles.get(name), bytes = await publicBytes(name, file.bytes + 1); assert.equal(bytes.length, file.bytes); assert.equal(sha(bytes), file.sha256, 'actual public browser asset changed');
  }
  report.verifiedRequestedAssets = [...seenAssets].sort(); report.requiredResponseBaseline = responseBaseline;
  report.responsePolicyObservation = 'Selected HTML/Worker/WASM security headers are observed values, null when absent. Browser crossOriginIsolated and SharedArrayBuffer presence are recorded independently. HTML meta CSP does not establish Worker-response CSP, COOP/COEP/CORP, or arbitrary configured response headers.';
  report.inventoryPayloadBytes = inventory.files.reduce((sum, file) => sum + file.bytes, 0);
  report.inventorySelfBytes = report.publicFetches.find(file => file.path === 'asset-inventory.json').bytes;
  report.publishedBytes = report.inventoryPayloadBytes + report.inventorySelfBytes;
  report.releaseBudget = { shellGzipEstimate: release.budget.shell.gzipBytes, publishedTargetBytes: release.budget.staticSite.targetBytes, note: 'Build compression estimates are distinct from recorded actual browser transfer observations.' };
  report.checks.push('trusted build/source/release/inventory binding before and throughout matrix', 'actual Pages non-root JS/Worker/WASM identities and MIME types', 'no request routing/cache disablement', 'three engines, three modes, cold/warm completed studies, retained data and supported rendering');
  report.state = 'passed-r0-deployed-browser-matrix'; report.finishedAt = new Date().toISOString(); save();
} catch (error) { report.state = 'failed'; report.finishedAt = new Date().toISOString(); report.error = { name: error.name, message: error.message, stack: String(error.stack).slice(0, 16000) }; save(); throw error; }
finally { await context?.close().catch(() => {}); await browser?.close().catch(() => {}); }
