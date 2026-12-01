import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { tutorialStudy, tutorialStructure } from '../apps/web/src/tutorial.ts';
const expectedURL = 'https://wowo515151.github.io/crystal-developer/';
const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'CD-020', state: 'running', kind: 'actual-pages-origin',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  pagesURL: process.env.PAGES_URL, expectedBuild: { sourceCommit: process.env.EXPECTED_SOURCE_COMMIT,
    runId: process.env.EXPECTED_WORKFLOW_RUN_ID, attempt: process.env.EXPECTED_WORKFLOW_RUN_ATTEMPT,
    pagesArtifactId: process.env.EXPECTED_PAGES_ARTIFACT_ID },
  checks: [], fetchedFiles: [], pageErrors: [], consoleErrors: [], externalRequests: [], requestFailures: [], responses: [],
  limitations: ['Hosted Chromium against the actual Pages origin; not physical mobile or a full browser/device matrix.',
    'Meta CSP is observed and tested; GitHub Pages custom response headers are not assumed.',
    'Synthetic tutorial only; public scientific/data/model capabilities remain unavailable.'] };
const save = () => { mkdirSync('deployed-evidence', { recursive: true }); const text = JSON.stringify(report, null, 2) + '\n';
  assert.ok(Buffer.byteLength(text) <= 4 * 1024 * 1024); writeFileSync('deployed-evidence/report.json', text); };
async function bytes(relative, limit = 4 * 1024 * 1024) {
  assert.match(relative, /^[A-Za-z0-9_./@+-]+$/); assert.ok(!relative.split('/').some(part => part === '.' || part === '..'));
  const url = new URL(relative, expectedURL); assert.ok(url.href.startsWith(expectedURL));
  const response = await fetch(url.href + '?verify=' + process.env.EXPECTED_SOURCE_COMMIT, { signal: AbortSignal.timeout(30000), cache: 'no-store' });
  assert.equal(response.status, 200, relative); assert.equal(new URL(response.url).origin, new URL(expectedURL).origin);
  const chunks = []; let length = 0;
  for await (const chunk of response.body) { length += chunk.length; assert.ok(length <= limit, 'response exceeds declared bound'); chunks.push(chunk); }
  const body = Buffer.concat(chunks), type = response.headers.get('content-type') ?? '';
  report.fetchedFiles.push({ path: relative, bytes: body.length, sha256: sha(body), type,
    contentEncoding: response.headers.get('content-encoding'), etag: response.headers.get('etag') });
  return { body, type };
}
async function json(relative, limit) { const result = await bytes(relative, limit); assert.match(result.type, /application\/json/i); return JSON.parse(result.body); }
let browser;
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  assert.equal(report.pagesURL, expectedURL); assert.match(report.expectedBuild.sourceCommit, /^[a-f0-9]{40}$/);
  assert.equal(report.expectedBuild.sourceCommit, report.sourceCommit); assert.equal(report.expectedBuild.runId, report.workflowRunId);
  assert.equal(report.expectedBuild.attempt, report.workflowRunAttempt); assert.match(report.expectedBuild.pagesArtifactId, /^[1-9][0-9]*$/);
  const release = await json('release.json'); report.release = release;
  assert.equal(release.source.commit, report.expectedBuild.sourceCommit); assert.equal(release.source.repository, report.sourceRepository);
  assert.equal(release.source.workflowRunId, report.expectedBuild.runId); assert.equal(release.source.workflowRunAttempt, report.expectedBuild.attempt);
  assert.equal(release.base, '/crystal-developer/');
  const inventory = await json('asset-inventory.json'); assert.equal(inventory.releaseId, release.releaseId);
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
  page.on('pageerror', error => { report.pageErrors.push(error.message); save(); });
  page.on('console', message => { if (message.type() === 'error') { report.consoleErrors.push(message.text().slice(0, 4000)); save(); } });
  page.on('requestfailed', request => { report.requestFailures.push({ url: request.url(), failure: request.failure() }); save(); });
  page.on('response', response => { report.responses.push({ url: response.url(), status: response.status(), type: response.headers()['content-type'], contentEncoding: response.headers()['content-encoding'] }); });
  const modes = report.modes = {};
  for (const mode of ['monaco', 'standalone', 'headless']) {
    await page.goto(expectedURL + '?mode=' + mode, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.crystalWorkbench?.snapshot.ready, null, { timeout: 60000 });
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
    modes[mode] = observed; save();
    if (mode !== 'headless') {
      await page.getByRole('tab', { name: 'Crystal', exact: true }).click();
      await page.waitForSelector('[data-testid="crystal-view"][data-render-status="rendered"]', { timeout: 30000 });
      assert.equal(await page.locator('[data-testid="crystal-view"]').getAttribute('data-webgl'), 'true');
      assert.equal(await page.locator('[data-testid="crystal-view"]').getAttribute('data-atom-count'), '2');
    }
    const loopSource = 'import type { StudyContext } from "@crystal/sdk";\nexport default async function main(ctx: StudyContext): Promise<void> { while(true){} }';
    const stopped = await page.evaluate(async source => {
      const session = window.crystalWorkbench; session.setSource(source); const pending = session.run();
      const deadline = performance.now() + 30000;
      while (session.snapshot.state !== 'running' && performance.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
      if (session.snapshot.state !== 'running') throw new Error('Actual-origin loop did not reach running');
      const began = performance.now(); await session.stop(); const acknowledgementMs = performance.now() - began; await pending;
      return { state: session.snapshot.state, acknowledgementMs, cleanup: session.latestResult.cleanup, runId: session.snapshot.runId };
    }, loopSource);
    assert.equal(stopped.state, 'cancelled'); assert.ok(stopped.acknowledgementMs < 5000); modes[mode].stop = stopped;
    await page.evaluate(async source => { window.crystalWorkbench.setSource(source); await window.crystalWorkbench.run(); }, tutorialStudy);
    assert.equal(await page.evaluate(() => window.crystalWorkbench.snapshot.state), 'succeeded');
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
    assert.ok(csp.includes("script-src 'self' 'wasm-unsafe-eval'")); assert.ok(!csp.includes("'unsafe-eval'")); modes[mode].metaCSP = csp;
  }
  await page.goto(expectedURL + 'help/'); assert.ok((await page.textContent('body')).includes('CrystalDeveloper'));
  await page.goto(expectedURL + '?mode=headless'); await page.waitForFunction(() => window.crystalWorkbench?.snapshot.ready);
  const guestHostAbsence = await page.evaluate(async () => {
    const session = window.crystalWorkbench;
    session.setSource('import type { StudyContext } from "@crystal/sdk";\nexport default async function main(ctx: StudyContext): Promise<void> { const host = globalThis as unknown as Record<string, unknown>; for (const key of ["fetch","WebSocket","document","window","Worker","process","require"]) { if (typeof host[key] !== "undefined") throw new Error(key); } }');
    await session.run(); return { state: session.snapshot.state, diagnostics: session.snapshot.diagnostics };
  });
  assert.equal(guestHostAbsence.state, 'succeeded'); report.guestHostAbsence = guestHostAbsence;
  assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.consoleErrors, []);
  assert.deepEqual(report.externalRequests, []); assert.deepEqual(report.requestFailures, []);
  assert.ok(report.responses.every(response => response.status < 400));
  report.checks.push('actual-origin rich/plain/headless tutorial, WebGL, Stop and fresh recovery', 'actual help navigation',
    'observed restrictive meta CSP with actual Worker/WASM execution', 'guest lacks host network/DOM/Worker/process globals');
  report.state = 'succeeded'; save();
} catch (error) { report.state = 'failed'; report.error = { message: error.message, stack: String(error.stack).slice(0, 16000) }; save(); throw error; }
finally { await browser?.close(); }
