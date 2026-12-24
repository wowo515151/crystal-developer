import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { tutorialStudy, tutorialStructure } from '../apps/web/src/tutorial.ts';
import { assertReleaseBinding } from './release-binding.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';
import { publicationFetch, PublicationFetchError } from './publication-fetch.mjs';
const expectedURL = 'https://wowo515151.github.io/crystal-developer/';
const frameBoundaryTarget = { sourceCommit: 'e30a1204735b954ab3e319a6eb49501094c76a78', runId: '51440325522', pagesArtifactId: '17708556861' };
const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'CD-020', state: 'running', kind: 'actual-pages-origin',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  pagesURL: process.env.PAGES_URL, expectedBuild: { sourceCommit: process.env.EXPECTED_SOURCE_COMMIT,
    runId: process.env.EXPECTED_WORKFLOW_RUN_ID, attempt: process.env.EXPECTED_WORKFLOW_RUN_ATTEMPT,
    pagesArtifactId: process.env.EXPECTED_PAGES_ARTIFACT_ID },
  checks: [], fetchedFiles: [], httpRetries: [], cleanupFailures: [], pageErrors: [], consoleErrors: [], externalRequests: [], requestFailures: [], responses: [],
  limitations: ['Hosted Chromium against the actual Pages origin; not physical mobile or a full browser/device matrix.',
    'Meta CSP is observed and tested; GitHub Pages custom response headers are not assumed.',
    'Synthetic tutorial only; public scientific/data/model capabilities remain unavailable.'] };
const save = () => { mkdirSync('deployed-evidence', { recursive: true }); const text = JSON.stringify(report, null, 2) + '\n';
  assert.ok(Buffer.byteLength(text) <= 4 * 1024 * 1024); writeFileSync('deployed-evidence/report.json', text); };
async function bytes(relative, limit = 4 * 1024 * 1024) {
  assert.match(relative, /^[A-Za-z0-9_./@+-]+$/); assert.ok(!relative.split('/').some(part => part === '.' || part === '..'));
  const url = new URL(relative, expectedURL); assert.ok(url.href.startsWith(expectedURL));
  const response = await publicationFetch(url.href + '?verify=' + process.env.EXPECTED_SOURCE_COMMIT, relative, retry => { report.httpRetries.push(retry); save(); });
  assert.equal(response.status, 200, relative); assert.equal(new URL(response.url).origin, new URL(expectedURL).origin);
  const chunks = []; let length = 0;
  for await (const chunk of response.body) { length += chunk.length; assert.ok(length <= limit, 'response exceeds declared bound'); chunks.push(chunk); }
  const body = Buffer.concat(chunks), type = response.headers.get('content-type') ?? '';
  report.fetchedFiles.push({ path: relative, bytes: body.length, sha256: sha(body), type,
    contentEncoding: response.headers.get('content-encoding'), etag: response.headers.get('etag'),
    responsePolicy: Object.fromEntries(['content-security-policy', 'cross-origin-opener-policy', 'cross-origin-embedder-policy',
      'cross-origin-resource-policy', 'x-content-type-options'].map(name => [name, response.headers.get(name)])) });
  return { body, type };
}
async function json(relative, limit) { const result = await bytes(relative, limit); assert.match(result.type, /application\/json/i); return JSON.parse(result.body); }
async function observeFrameBoundary() {
  const server = createServer((request, response) => {
    if (request.method !== 'GET' || request.url !== '/') { response.writeHead(404); response.end(); return; }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; frame-src https://wowo515151.github.io; object-src 'none'; base-uri 'none'",
      'x-content-type-options': 'nosniff' });
    response.end('<!doctype html><html><head><meta charset="utf-8"><title>CD-079 boundary host</title></head><body></body></html>');
  });
  let context;
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const address = server.address(); assert.ok(address && typeof address === 'object' && Number.isInteger(address.port));
    context = await browser.newContext({ viewport: { width: 800, height: 600 } });
    const framePage = await context.newPage(), targetURL = expectedURL + '?cd079-frame=' + frameBoundaryTarget.sourceCommit;
    const observation = { sourceCommit: frameBoundaryTarget.sourceCommit, project: 'first-party ephemeral loopback page to public project origin',
      targetStatus: null, targetResponsePolicy: null, frameLoadEvent: false, targetFrameLocationObserved: false,
      browserPolicyDiagnostic: null, result: 'unclassified' };
    let resolveTargetFrame;
    const targetFrameSeen = new Promise(resolve => { resolveTargetFrame = resolve; });
    framePage.on('response', response => {
      if (response.url() !== targetURL) return;
      const headers = response.headers();
      observation.targetStatus = response.status();
      observation.targetResponsePolicy = Object.fromEntries(['content-security-policy', 'x-frame-options', 'cross-origin-opener-policy',
        'cross-origin-embedder-policy', 'cross-origin-resource-policy', 'x-content-type-options'].map(name => [name, headers[name] ?? null]));
      save();
    });
    framePage.on('console', message => {
      if (message.type() !== 'error') return;
      const value = message.text();
      if (/x-frame-options/i.test(value)) observation.browserPolicyDiagnostic = 'X_FRAME_OPTIONS_BLOCK';
      else if (/frame-ancestors/i.test(value)) observation.browserPolicyDiagnostic = 'CSP_FRAME_ANCESTORS_BLOCK';
      if (observation.browserPolicyDiagnostic) save();
    });
    await framePage.exposeFunction('__cd079RecordTargetFrame', value => {
      if (value === targetURL) { observation.targetFrameLocationObserved = true; resolveTargetFrame(true); save(); }
    });
    await framePage.addInitScript(expectedTargetURL => {
      if (location.href === expectedTargetURL) {
        void window.__cd079RecordTargetFrame(location.href).catch(() => {});
      }
    }, targetURL);
    await framePage.goto('http://127.0.0.1:' + address.port + '/', { waitUntil: 'load', timeout: 10000 });
    observation.frameLoadEvent = await framePage.evaluate(url => new Promise(resolve => {
      const frame = document.createElement('iframe'); frame.title = 'CD-079 isolated publication boundary observation';
      const timer = setTimeout(() => resolve(false), 10000);
      frame.addEventListener('load', () => { clearTimeout(timer); resolve(true); }, { once: true });
      frame.addEventListener('error', () => { clearTimeout(timer); resolve(false); }, { once: true });
      frame.src = url; document.body.append(frame);
    }), targetURL);
    const scriptObserved = await Promise.race([targetFrameSeen, new Promise(resolve => setTimeout(() => resolve(false), 3000))]);
    const childFrame = framePage.frames().find(item => item !== framePage.mainFrame());
    const childURL = childFrame?.url() ?? '';
    observation.targetFrameLocationObserved ||= scriptObserved === true;
    if (observation.targetFrameLocationObserved && childURL === targetURL) observation.result = 'target-document-observed-in-cross-origin-frame';
    else if (observation.browserPolicyDiagnostic) observation.result = 'browser-reported-frame-policy-block';
    else if (observation.frameLoadEvent) observation.result = 'frame-load-event-with-target-document-unconfirmed';
    else observation.result = 'no-frame-load-observed-within-bound';
    observation.frameLocationMatchesTarget = childURL === targetURL;
    observation.limitations = ['One hosted Chromium context and one exact published Pages release.',
      'The loopback host is a disposable first-party blank document; no credentials, private storage, app writes or deployment.',
      'Observation is not a browser-engine matrix, clickjacking assessment or general header-security qualification.'];
    return observation;
  } finally {
    await context?.close().catch(() => {});
    await new Promise(resolve => server.close(() => resolve()));
  }
}
let browser, phase = 'policy-and-target-binding';
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  assert.equal(report.pagesURL, expectedURL); assert.match(report.expectedBuild.sourceCommit, /^[a-f0-9]{40}$/);
  if (process.env.VERIFIED_PUBLICATION_TARGET === 'true') {
    const targetBytes = readFileSync('published-target-evidence/report.json');
    assert.equal(sha(targetBytes), process.env.VERIFIED_PUBLICATION_RECEIPT_SHA256);
    const receipt = JSON.parse(targetBytes); assert.equal(receipt.state, 'succeeded');
    for (const key of ['sourceRepository', 'sourceCommit', 'sourceRef', 'workflowRunId', 'workflowRunAttempt']) assert.equal(receipt[key], report[key]);
    for (const [key, expected] of Object.entries(report.expectedBuild)) assert.equal(receipt.target[key], expected);
    for (const [key, env] of [['releaseId', 'EXPECTED_RELEASE_ID'], ['releaseSHA256', 'EXPECTED_RELEASE_SHA256'], ['inventorySHA256', 'EXPECTED_INVENTORY_SHA256'], ['lockSHA256', 'EXPECTED_LOCK_SHA256']]) assert.equal(receipt.target[key], process.env[env]);
    report.publicationTarget = { runId: receipt.target.runId, attempt: receipt.target.attempt, sourceCommit: receipt.target.sourceCommit,
      evidenceArtifactId: receipt.target.evidenceArtifactId, evidenceArchiveSHA256: receipt.target.evidenceArchiveSHA256, receiptSHA256: sha(targetBytes) };
  } else {
    assert.equal(report.expectedBuild.sourceCommit, report.sourceCommit); assert.equal(report.expectedBuild.runId, report.workflowRunId);
    assert.equal(report.expectedBuild.attempt, report.workflowRunAttempt);
  }
  assert.match(report.expectedBuild.pagesArtifactId, /^[1-9][0-9]*$/);
  const releaseResponse = await bytes('release.json'), inventoryResponse = await bytes('asset-inventory.json');
  assert.match(releaseResponse.type, /application\/json/i); assert.match(inventoryResponse.type, /application\/json/i);
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
  const { release, inventory } = assertReleaseBinding({ releaseBytes: releaseResponse.body, inventoryBytes: inventoryResponse.body }, {
    repository: report.sourceRepository, ref: report.sourceRef, commit: report.expectedBuild.sourceCommit,
    runId: report.expectedBuild.runId, attempt: report.expectedBuild.attempt, base: '/crystal-developer/',
    releaseId: process.env.EXPECTED_RELEASE_ID, releaseSHA256: process.env.EXPECTED_RELEASE_SHA256,
    inventorySHA256: process.env.EXPECTED_INVENTORY_SHA256, lockSHA256: process.env.EXPECTED_LOCK_SHA256,
    toolchain: { node: 'v' + manifest.engines.node, npm: manifest.engines.npm, vite: manifest.devDependencies.vite,
      typescript: manifest.dependencies.typescript, monaco: manifest.dependencies['monaco-editor'],
      quickjs: manifest.dependencies['quickjs-emscripten-core'], quickjsVariant: manifest.dependencies['@jitl/quickjs-wasmfile-release-sync'] },
  });
  report.release = release;
  assert.equal(release.source.commit, report.expectedBuild.sourceCommit); assert.equal(release.source.repository, report.sourceRepository);
  assert.equal(release.source.workflowRunId, report.expectedBuild.runId); assert.equal(release.source.workflowRunAttempt, report.expectedBuild.attempt);
  assert.equal(release.base, '/crystal-developer/');
  assert.equal(inventory.releaseId, release.releaseId);
  assert.deepEqual(inventory.excluded, ['asset-inventory.json']); assert.ok(inventory.files.length > 5 && inventory.files.length <= 5000);
  const names = inventory.files.map(file => file.path); assert.equal(new Set(names).size, names.length);
  assert.ok(names.includes('help/index.html')); assert.ok(names.some(name => name.endsWith('.wasm')));
  assert.ok(names.some(name => /r0-runtime\.worker.*\.js$/.test(name))); assert.ok(!names.some(name => /node_modules|\.map$|\.env/.test(name)));
  let cursor = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (cursor < inventory.files.length) {
      const file = inventory.files[cursor++]; assert.ok(Number.isSafeInteger(file.bytes) && file.bytes >= 0 && file.bytes <= 100 * 1024 * 1024);
      const response = await bytes(file.path, file.bytes + 1);
      assert.equal(response.body.length, file.bytes, file.path); assert.equal(sha(response.body), file.sha256, file.path);
      if (file.path.endsWith('.wasm')) assert.match(response.type, /^application\/wasm\b/i);
      if (file.path.endsWith('.js')) assert.match(response.type, /(?:application|text)\/javascript/i);
    }
  }));
  report.inventory = { files: names.length, sha256: report.fetchedFiles.find(file => file.path === 'asset-inventory.json').sha256 };
  report.checks.push('every published inventory entry fetched and SHA-verified at actual origin', 'actual Worker/JS/WASM paths and MIME types'); save();
  const began = Date.now();
  const provision = spawnSync(process.execPath, ['node_modules/playwright/cli.js', 'install', '--with-deps', 'chromium'], { stdio: 'inherit', timeout: 600000 });
  report.browserProvision = { exitCode: provision.status, elapsedMs: Date.now() - began }; save(); assert.equal(provision.status, 0);
  const { chromium } = await import('@playwright/test'); browser = await chromium.launch({ headless: true }); report.browserVersion = browser.version();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.route('**/*', route => {
    const url = route.request().url(); if (/^https?:/.test(url) && !url.startsWith(expectedURL)) { report.externalRequests.push(url); save(); return route.abort(); }
    return route.continue();
  });
  const page = await context.newPage();
  phase = 'opening';
  page.on('pageerror', error => { report.pageErrors.push(browserErrorMetadata(error, 'page')); save(); });
  page.on('console', message => { if (message.type() === 'error') { report.consoleErrors.push({ ...browserErrorMetadata(undefined, 'console'), argumentCount: message.args().length }); save(); } });
  page.on('requestfailed', request => { const text = request.failure()?.errorText; report.requestFailures.push({ url: request.url(), failure: { errorText: typeof text === 'string' && /^net::ERR_[A-Z_]{1,64}$/.test(text) ? text : 'UNCLASSIFIED' }, phase }); save(); });
  page.on('response', response => { report.responses.push({ url: response.url(), status: response.status(), type: response.headers()['content-type'], contentEncoding: response.headers()['content-encoding'] }); });
  const modes = report.modes = {};
  for (const mode of ['monaco', 'standalone', 'headless']) {
    phase = 'navigation:' + mode;
    await page.goto(expectedURL + '?profile=r0&mode=' + mode, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.crystalWorkbench?.snapshot.ready, null, { timeout: 60000 });
    phase = 'tutorial:' + mode;
    const observed = await page.evaluate(async source => {
      const session = window.crystalWorkbench; session.setSource(source); await session.run();
      const artifacts = [];
      for (const artifact of session.snapshot.artifacts) artifacts.push(await session.readArtifact(artifact.id));
      return { snapshot: session.snapshot, artifacts, runtime: session.latestResult.runtime,
        events: session.latestResult.events, source: session.latestResult.run.source };
    }, tutorialStudy);
    assert.equal(observed.snapshot.state, 'succeeded'); assert.equal(observed.source.hash, sha(tutorialStudy));
    assert.equal(observed.runtime.stats.disposed, true); assert.equal(observed.runtime.stats.workerTerminated, true);
    const structure = observed.artifacts.find(item => item.value?.kind === 'crystal').value.structure;
    assert.deepEqual(structure, tutorialStructure); assert.ok(observed.artifacts.every(item => item.summary.status === 'complete'));
    modes[mode] = { state: observed.snapshot.state, sourceHash: observed.source.hash, sourceRevision: observed.source.revision,
      artifactCount: observed.artifacts.length, artifacts: observed.artifacts.map(item => ({ id: item.summary.id, hash: item.summary.hash,
        kind: item.summary.kind, status: item.summary.status, bytes: item.summary.bytes, sourceHash: item.source.hash })),
      runtime: { state: observed.runtime.state, vmCreated: observed.runtime.stats.vmCreated, disposed: observed.runtime.stats.disposed,
        workerTerminated: observed.runtime.stats.workerTerminated, elapsedMs: observed.runtime.stats.elapsedMs },
      eventCount: observed.events.length }; save();
    if (mode !== 'headless') {
      await page.getByRole('tab', { name: 'Crystal', exact: true }).click();
      await page.waitForSelector('[data-testid="crystal-view"][data-render-status="rendered"]', { timeout: 30000 });
      assert.equal(await page.locator('[data-testid="crystal-view"]').getAttribute('data-webgl'), 'true');
      assert.equal(await page.locator('[data-testid="crystal-view"]').getAttribute('data-atom-count'), '2');
    }
    const loopSource = 'import type { StudyContext } from "@crystal/sdk";\nexport default async function main(ctx: StudyContext): Promise<void> { while(true){} }';
    phase = 'stop-probe:' + mode;
    const stopped = await page.evaluate(async source => {
      const session = window.crystalWorkbench; session.setSource(source); const pending = session.run();
      const deadline = performance.now() + 30000;
      while (session.snapshot.state !== 'running' && performance.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
      if (session.snapshot.state !== 'running') throw new Error('Actual-origin loop did not reach running');
      const began = performance.now(); await session.stop(); const acknowledgementMs = performance.now() - began; await pending;
      return { state: session.snapshot.state, acknowledgementMs, cleanup: session.latestResult.cleanup, runId: session.snapshot.runId };
    }, loopSource);
    assert.equal(stopped.state, 'cancelled'); assert.ok(stopped.acknowledgementMs < 5000); modes[mode].stop = stopped;
    phase = 'recovery:' + mode;
    await page.evaluate(async source => { window.crystalWorkbench.setSource(source); await window.crystalWorkbench.run(); }, tutorialStudy);
    assert.equal(await page.evaluate(() => window.crystalWorkbench.snapshot.state), 'succeeded');
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
    assert.ok(csp.includes("script-src 'self' 'wasm-unsafe-eval'")); assert.ok(!csp.includes("'unsafe-eval'")); modes[mode].metaCSP = csp;
  }
  phase = 'navigation:help';
  await page.goto(expectedURL + 'help/'); assert.equal(await page.locator('h1').textContent(), 'Run and inspect a bounded study');
  phase = 'navigation:help-return';
  await page.getByRole('link', { name: 'Workbench', exact: true }).click(); await page.waitForURL(expectedURL);
  await page.waitForFunction(() => window.crystalWorkbench?.snapshot.ready, null, { timeout: 60000 });
  phase = 'navigation:guest-boundary';
  await page.goto(expectedURL + '?profile=r0&mode=headless'); await page.waitForFunction(() => window.crystalWorkbench?.snapshot.ready);
  phase = 'guest-boundary';
  const guestHostAbsence = await page.evaluate(async () => {
    const session = window.crystalWorkbench;
    session.setSource('import type { StudyContext } from "@crystal/sdk";\nexport default async function main(ctx: StudyContext): Promise<void> { const host = globalThis as unknown as Record<string, unknown>; for (const key of ["fetch","WebSocket","document","window","Worker","process","require"]) { if (typeof host[key] !== "undefined") throw new Error(key); } }');
    await session.run(); return { state: session.snapshot.state, diagnostics: session.snapshot.diagnostics };
  });
  assert.equal(guestHostAbsence.state, 'succeeded'); report.guestHostAbsence = { state: guestHostAbsence.state,
    diagnosticCodes: guestHostAbsence.diagnostics.map(item => typeof item.code === 'number' ? item.code : /^[A-Z0-9_]{1,64}$/.test(String(item.code)) ? item.code : 'UNCLASSIFIED') };
  if (report.expectedBuild.sourceCommit === frameBoundaryTarget.sourceCommit) {
    phase = 'cd079-exact-release-frame-boundary';
    assert.equal(process.env.VERIFIED_PUBLICATION_TARGET, 'true', 'frame-boundary observation requires a verified historical target');
    assert.equal(report.expectedBuild.runId, frameBoundaryTarget.runId);
    assert.equal(report.expectedBuild.pagesArtifactId, frameBoundaryTarget.pagesArtifactId);
    report.frameBoundary = await observeFrameBoundary();
    report.checks.push('exact-release response policy and isolated loopback-to-Pages iframe observation'); save();
  }
  const wasmURLs = new Set(inventory.files.filter(file => file.path.endsWith('.wasm')).map(file => new URL(file.path, expectedURL).href));
  report.expectedStopAbortRequests = report.requestFailures.filter(item => item.failure?.errorText === 'net::ERR_ABORTED' &&
    item.phase.startsWith('stop-probe:') && wasmURLs.has(item.url) && modes[item.phase.slice('stop-probe:'.length)]?.stop?.state === 'cancelled');
  const verifiedAssetURLs = new Set(inventory.files.map(file => new URL(file.path, expectedURL).href));
  report.expectedNavigationAbortRequests = report.requestFailures.filter(item => item.failure?.errorText === 'net::ERR_ABORTED' &&
    item.phase.startsWith('navigation:') && verifiedAssetURLs.has(item.url));
  // Deliberately leaving a document can cancel its remaining owned loads. Keep
  // those exact lifecycle observations; normal execution failures remain fatal.
  report.requestFailures = report.requestFailures.filter(item => !report.expectedStopAbortRequests.includes(item) && !report.expectedNavigationAbortRequests.includes(item));
  assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.consoleErrors, []);
  assert.deepEqual(report.externalRequests, []); assert.deepEqual(report.requestFailures, []);
  assert.ok(report.responses.every(response => response.status < 400));
  report.checks.push('actual-origin rich/plain/headless tutorial, WebGL, Stop and fresh recovery', 'actual help navigation',
    'observed restrictive meta CSP with actual Worker/WASM execution', 'guest lacks host network/DOM/Worker/process globals');
  report.state = 'succeeded'; save();
} catch (error) { report.state = 'failed'; report.error = { phase, ...browserErrorMetadata(error), ...(error instanceof PublicationFetchError ? { resource: error.resource, status: error.status, attempt: error.attempt } : {}) }; save(); throw new Error('Published-origin verification failed; inspect bounded JSON metadata.'); }
finally {
  try { await browser?.close(); }
  catch (error) { report.cleanupFailures.push(browserErrorMetadata(error, 'cleanup')); report.state = 'failed'; process.exitCode = 1; }
  if (report.state === 'succeeded' && (report.pageErrors.length || report.consoleErrors.length)) {
    report.state = 'failed'; report.error = { code: 'POST_CLEANUP_BROWSER_ERROR', pageErrorCount: report.pageErrors.length, consoleErrorCount: report.consoleErrors.length }; process.exitCode = 1;
  }
  save();
}
