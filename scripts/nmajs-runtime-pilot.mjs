import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';

const SITE = path.resolve('dist/nmajs-runtime');
const OUT = path.resolve('dataviewer-evidence');
const REPORT = path.join(OUT, 'nmajs-runtime.json');
const IMAGE = path.join(OUT, 'nmajs-runtime.png');
const MAX_JSON_BYTES = 48_000;
const MAX_PNG_BYTES = 8 * 1024 * 1024;
const MAX_TRIAL_MS = 45_000;
const MAX_ASSET_BYTES = 250_000;
const MAX_VIEWER_BYTES = 8 * 1024 * 1024;
const VIEWER_INTEGRITY = 'sha512-GP7Q9w3zLe+MQh9M5uHWGpz8sTp23g9G0f+bCMGCchzy5/4TgjRMY7du+XWYYSNzu9YCJ1jUFJZYIM6ja0/c0Q==';
const EXPECTED_UPSTREAM_COMMIT = 'cb63218e4b611aec61b421d31e6eb1828567b382';
const EXPECTED_WORKFLOW_REF = 'wowo515151/crystal-developer/.github/workflows/nmajs-runtime-pilot.yml@refs/heads/main';
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'";
const sha256 = value => createHash('sha256').update(value).digest('hex');
let phase = 'hosted-guards';
let subcheck = 'hosted-identity';

function assertIdentity() {
  assertHostedEnvironment(process.env);
  assert.equal(process.env.HOSTED_EXECUTION_AUTHORIZED, 'true');
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.equal(process.env.GITHUB_WORKFLOW_REF, EXPECTED_WORKFLOW_REF);
  assert.match(process.env.GITHUB_SHA || '', /^[a-f0-9]{40}$/u);
  assert.equal(process.env.EXPECTED_SOURCE_COMMIT, process.env.GITHUB_SHA);
  assert.equal(process.env.BROWSER_CHANNEL, 'chrome');
}

function writeReport(report) {
  mkdirSync(OUT, { recursive: true });
  const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n');
  assert.ok(bytes.length <= MAX_JSON_BYTES, 'bounded nmaJS evidence JSON limit');
  writeFileSync(REPORT, bytes);
}

function readSiteFile(relative) {
  assert.ok(typeof relative === 'string' && relative.length < 160);
  assert.ok(!relative.includes('\\') && relative.split('/').every(part => part && part !== '.' && part !== '..'));
  const filename = path.resolve(SITE, ...relative.split('/'));
  assert.ok(filename.startsWith(SITE + path.sep));
  const stat = lstatSync(filename);
  const fileLimit = relative === 'vendor/3Dmol-min.js' ? MAX_VIEWER_BYTES : MAX_ASSET_BYTES;
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size <= fileLimit);
  return readFileSync(filename);
}

function verifyStage() {
  assert.ok(lstatSync(SITE).isDirectory() && !lstatSync(SITE).isSymbolicLink());
  const rawManifest = readSiteFile('runtime-stage.json');
  const manifest = JSON.parse(rawManifest.toString('utf8'));
  assert.equal(manifest.schema, 'crystaldeveloper.nmajs-runtime-stage.v1');
  assert.equal(manifest.sourceCommit, process.env.GITHUB_SHA);
  assert.equal(manifest.upstreamCommit, EXPECTED_UPSTREAM_COMMIT);
  assert.equal(manifest.assets.length, 6);
  let total = 0;
  for (const asset of manifest.assets) {
    const bytes = readSiteFile(asset.target);
    total += bytes.length;
    assert.equal(bytes.length, asset.bytes);
    assert.equal(sha256(bytes), asset.sha256);
    const gitBlob = createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes])).digest('hex');
    assert.equal(gitBlob, asset.gitBlob);
  }
  assert.equal(total, manifest.totalBytes);
  assert.ok(total <= 350_000);
  const viewerManifest = JSON.parse(readSiteFile('viewer-stage.json').toString('utf8'));
  assert.equal(viewerManifest.schema, 'crystaldeveloper.nmajs-viewer-stage.v1');
  assert.equal(viewerManifest.package, '3dmol');
  assert.equal(viewerManifest.version, '3.0.0');
  assert.equal(viewerManifest.packageLockIntegrity, VIEWER_INTEGRITY);
  assert.equal(viewerManifest.file, 'vendor/3Dmol-min.js');
  assert.equal(viewerManifest.maxBytes, MAX_VIEWER_BYTES);
  const viewerBytes = readSiteFile(viewerManifest.file);
  assert.equal(viewerBytes.length, viewerManifest.bytes);
  assert.equal(sha256(viewerBytes), viewerManifest.sha256);
  const lock = JSON.parse(readFileSync(path.resolve('package-lock.json'), 'utf8'));
  assert.equal(lock.packages?.['node_modules/3dmol']?.integrity, VIEWER_INTEGRITY);
  assert.equal(readSiteFile('index.html').toString('utf8').match(/Content-Security-Policy" content="([^"]+)/u)?.[1], CSP);
  return { manifest, viewerManifest, assetBytes: total, assetCount: manifest.assets.length };
}

function finiteTree(value) {
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(finiteTree);
  if (value && typeof value === 'object') return Object.values(value).every(finiteTree);
  return true;
}

function close(actual, expected, tolerance = 2e-3) {
  assert.equal(actual.length, expected.length);
  actual.forEach((value, index) => assert.ok(Number.isFinite(value) && Math.abs(value - expected[index]) <= tolerance,
    `numeric oracle mismatch at ${index}: ${value} versus ${expected[index]}`));
}

function validateNumerics(result, fixture) {
  assert.ok(result && result.method === 'Gaussian Network Model (GNM)');
  assert.equal(result.name, fixture.name);
  assert.equal(result.nodeCount, fixture.coordinatesAngstrom.length);
  assert.deepEqual(result.contacts, fixture.contacts);
  assert.deepEqual(result.kirchhoffMatrix, fixture.kirchhoffMatrix);
  close(result.eigenvalues, fixture.positiveEigenvalues, 1e-3);
  assert.equal(result.eigenvectors.length, result.nodeCount * result.eigenvalues.length);
  const vectors = Array.from({ length: result.eigenvalues.length }, (_, mode) =>
    result.eigenvectors.slice(mode * result.nodeCount, (mode + 1) * result.nodeCount));
  vectors.forEach((vector, mode) => {
    assert.ok(Math.abs(vector.reduce((sum, value) => sum + value * value, 0) - 1) < 2e-3, 'eigenvector is not normalized');
    for (let row = 0; row < result.nodeCount; row++) {
      const product = result.kirchhoffMatrix[row].reduce((sum, value, col) => sum + value * vector[col], 0);
      assert.ok(Math.abs(product - result.eigenvalues[mode] * vector[row]) < 3e-3, 'eigenvector residual exceeded tolerance');
    }
    for (let other = 0; other < mode; other++) {
      const dot = vector.reduce((sum, value, index) => sum + value * vectors[other][index], 0);
      assert.ok(Math.abs(dot) < 2e-3, 'eigenvectors are not orthogonal');
    }
  });
  close(result.relativeMeanSquareFluctuations, fixture.pseudoinverseDiagonal, 2e-3);
  assert.ok(finiteTree(result));
  assert.equal(result.fluctuationUnits, 'relative, uncalibrated (sum of selected eigenvector component squared / eigenvalue)');
}

function mime(relative) {
  return ({ '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.wasm': 'application/wasm' })[path.extname(relative)] || 'application/octet-stream';
}

function startServer() {
  const manifest = JSON.parse(readSiteFile('runtime-stage.json').toString('utf8'));
    const allowed = new Set(['index.html', 'pilot.css', 'pilot.mjs', 'nmajs-worker.js', 'engine-contract.mjs', 'owned-timeout.mjs', 'vendor/3Dmol-min.js', 'runtime-stage.json', 'viewer-stage.json', 'upstream/LICENSE.md', ...manifest.assets.map(asset => asset.target)]);
  const server = createServer((request, response) => {
    try {
      if (!['GET', 'HEAD'].includes(request.method || '')) { response.writeHead(405).end(); return; }
      const url = new URL(request.url || '/', 'http://127.0.0.1');
      if (url.search || !url.pathname.startsWith('/nmajs-runtime/')) { response.writeHead(404).end(); return; }
      let relative = decodeURIComponent(url.pathname.slice('/nmajs-runtime/'.length));
      if (!relative) relative = 'index.html';
      if (!allowed.has(relative)) { response.writeHead(404).end(); return; }
      const bytes = readSiteFile(relative);
      response.writeHead(200, {
        'Content-Type': mime(relative),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': CSP,
      });
      response.end(request.method === 'HEAD' ? undefined : bytes);
    } catch { response.writeHead(404).end(); }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}/nmajs-runtime/` })));
}

async function main() {
  assertIdentity();
  const stage = verifyStage();
  const fixtures = JSON.parse(readFileSync(path.resolve('solver-pipeline/nmajs-runtime/analytic-fixtures.json'), 'utf8'));
  assert.equal(fixtures.schema, 'crystaldeveloper.gnm-analytic-fixtures.v1');
  assert.equal(fixtures.cases.length, 2);
  phase = 'browser-setup';
  const evidence = {
    schema: 'crystaldeveloper.nmajs-runtime-pilot-evidence.v1',
    status: 'running', sourceCommit: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID,
    browser: null, upstream: { repository: 'JoaoRodrigues/nmaJS', commit: EXPECTED_UPSTREAM_COMMIT, stagedAssetCount: stage.assetCount, stagedAssetBytes: stage.assetBytes },
    csp: { content: CSP, violations: [] }, network: { externalRequestAttempts: 0, failedSameOriginPaths: [] },
    checks: {}, cases: [], pageErrors: [], consoleErrorCount: 0, failureSubcheck: null, viewerCanvasBounds: null,
    limitations: [
      'Private hosted browser prototype only; staged upstream runtime files are not retained as artifacts.',
      'GNM is a coarse-grained scalar contact-network model. Fluctuations are relative and uncalibrated; scalar modes do not specify unique 3D displacement directions.',
      'Passing synthetic graph fixtures does not validate full protein structures, experimental prediction quality, or atomic energy/MD.',
      'Before distribution, verify the exact GCC libgfortran license headers and Runtime Library Exception eligibility/notices; review LAPACK modified-BSD notices separately.',
    ],
    failureCode: null,
  };
  let browser, server, page;
  try {
    const hosted = await startServer(); server = hosted.server;
    phase = 'chrome-launch';
    const { chromium } = await import('@playwright/test');
    browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL });
    evidence.browser = { name: 'Chrome', version: browser.version(), channel: process.env.BROWSER_CHANNEL };
    evidence.viewer = stage.viewerManifest;
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
    await context.route('**/*', async route => {
      const requested = new URL(route.request().url());
      if (requested.origin !== new URL(hosted.base).origin || !requested.pathname.startsWith('/nmajs-runtime/')) {
        evidence.network.externalRequestAttempts++;
        await route.abort('blockedbyclient');
      } else await route.continue();
    });
    await context.addInitScript(() => {
      globalThis.__nmaCspViolations = [];
      addEventListener('securitypolicyviolation', event => {
        if (globalThis.__nmaCspViolations.length < 12) globalThis.__nmaCspViolations.push({ directive: event.effectiveDirective, blockedURI: event.blockedURI.slice(0, 120) });
      });
    });
    page = await context.newPage();
    page.on('pageerror', error => { if (evidence.pageErrors.length < 12) evidence.pageErrors.push({ name: ['Error', 'TypeError', 'RangeError', 'SyntaxError'].includes(error.name) ? error.name : 'UnclassifiedError' }); });
    page.on('console', message => { if (message.type() === 'error') evidence.consoleErrorCount++; });
    page.on('response', response => {
      if (response.status() < 400) return;
      try {
        const url = new URL(response.url());
        if (url.origin === new URL(hosted.base).origin && url.pathname.startsWith('/nmajs-runtime/')) {
          if (evidence.network.failedSameOriginPaths.length < 24) evidence.network.failedSameOriginPaths.push({ path: url.pathname.slice('/nmajs-runtime/'.length).slice(0, 150), status: response.status() });
        }
      } catch {}
    });
    phase = 'page-load';
    subcheck = 'page-heading';
    await page.goto(hosted.base, { waitUntil: 'domcontentloaded', timeout: 10_000 });
    assert.equal(await page.locator('h1').textContent(), 'Browser local Gaussian Network Model pilot');

    async function runCase(fixture, mode) {
      const input = { name: fixture.name, coordinatesAngstrom: fixture.coordinatesAngstrom, cutoffAngstrom: fixtures.cutoffAngstrom, modeCount: fixture.coordinatesAngstrom.length - 1 };
      phase = `case-${fixture.name}-${mode}`;
      subcheck = 'input-and-calculation';
      if (mode === 'human') {
        await page.locator('#input').fill(JSON.stringify(input));
        await page.locator('#run').click();
      } else {
        await page.evaluate(value => {
          const field = document.querySelector('#input');
          field.value = JSON.stringify(value);
          field.dispatchEvent(new Event('input', { bubbles: true }));
          document.querySelector('#run').click();
        }, input);
      }
      subcheck = 'calculation-completed';
      await page.waitForFunction(() => document.documentElement.dataset.calculation === 'passed', null, { timeout: 15_000 });
      subcheck = 'numeric-oracle';
      const result = JSON.parse(await page.locator('#result').textContent());
      validateNumerics(result, fixture);
      subcheck = 'viewer-canvas-bounds';
      const bounds = await page.locator('#viewer canvas').evaluateAll(canvases => {
        const viewer = document.querySelector('#viewer');
        const parent = viewer.getBoundingClientRect();
        return canvases.map(canvas => {
          const rect = canvas.getBoundingClientRect();
          return {
            viewer: { left: parent.left, top: parent.top, right: parent.right, bottom: parent.bottom, width: parent.width, height: parent.height },
            canvas: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height },
          };
        });
      });
      assert.ok(bounds.length > 0, '3D viewer did not create a WebGL canvas');
      for (const rect of bounds) {
        assert.ok(rect.canvas.width > 0 && rect.canvas.height > 0, '3D viewer canvas has empty bounds');
        assert.ok(rect.canvas.left >= rect.viewer.left - 1 && rect.canvas.top >= rect.viewer.top - 1
          && rect.canvas.right <= rect.viewer.right + 1 && rect.canvas.bottom <= rect.viewer.bottom + 1,
        '3D viewer canvas escaped its containing panel');
      }
      return { input, result, bounds };
    }

    const first = await runCase(fixtures.cases[0], 'human');
    const parity = await runCase(fixtures.cases[0], 'script');
    phase = 'human-script-parity'; subcheck = 'result-equality';
    assert.deepEqual(parity.result, first.result, 'human/script input path parity');
    evidence.cases.push({ fixture: fixtures.cases[0].name, human: first.result, scriptMatchesHuman: true });

    const triangle = await runCase(fixtures.cases[1], 'script');
    evidence.viewerCanvasBounds = triangle.bounds;
    evidence.cases.push({ fixture: fixtures.cases[1].name, script: triangle.result });
    phase = 'screenshot'; subcheck = 'bounded-canvas-screenshot';
    await page.screenshot({ path: IMAGE, fullPage: true, animations: 'disabled' });
    assert.ok(lstatSync(IMAGE).size > 0 && lstatSync(IMAGE).size <= MAX_PNG_BYTES);

    phase = 'modified-cutoff';
    subcheck = 'modified-input-submits';
    const modified = { ...first.input, name: 'path-at-wide-cutoff', cutoffAngstrom: 7.7 };
    const changed = await page.evaluate(value => {
      const field = document.querySelector('#input'); field.value = JSON.stringify(value);
      document.querySelector('#run').click(); return true;
    }, modified);
    assert.equal(changed, true);
    subcheck = 'modified-cutoff-result';
    await page.waitForFunction(() => document.documentElement.dataset.calculation === 'passed', null, { timeout: 15_000 });
    const changedResult = JSON.parse(await page.locator('#result').textContent());
    close(changedResult.eigenvalues, [3, 3], 1e-3);
    assert.equal(changedResult.contacts.length, 3);
    evidence.checks.modifiedInputChangesNetwork = true;

    phase = 'invalid-input';
    subcheck = 'malformed-json-status';
    await page.locator('#input').fill('{');
    await page.locator('#run').click();
    assert.match(await page.locator('#status').textContent(), /JSON object/u);
    subcheck = 'malformed-json-state';
    assert.equal(await page.locator('html').getAttribute('data-calculation'), 'failed');
    evidence.checks.invalidInput = true;

    phase = 'cancel-clear';
    subcheck = 'cancel-terminates-worker';
    await page.locator('#input').fill(JSON.stringify(first.input));
    await page.evaluate(() => {
      document.querySelector('#run').click();
      document.querySelector('#cancel').click();
    });
    assert.equal(await page.locator('html').getAttribute('data-calculation'), 'cancelled');
    subcheck = 'clear-resets-result';
    await page.locator('#clear').click();
    assert.equal(await page.locator('html').getAttribute('data-calculation'), 'cleared');
    assert.equal((await page.locator('#result').textContent()).trim(), 'No result.');
    evidence.checks.cancelTerminatesWorker = true;
    evidence.checks.clearResetsResult = true;

    evidence.csp.violations = await page.evaluate(() => globalThis.__nmaCspViolations);
    assert.equal(evidence.network.externalRequestAttempts, 0, 'browser attempted a request outside its private local origin');
    assert.deepEqual(evidence.network.failedSameOriginPaths, []);
    assert.deepEqual(evidence.csp.violations, []);
    assert.deepEqual(evidence.pageErrors, []);
    assert.equal(evidence.consoleErrorCount, 0);
    evidence.checks.numericAnalyticGraphOracles = true;
    evidence.checks.spectralResidualsAndOrthogonality = true;
    evidence.checks.humanScriptParity = true;
    evidence.checks.webglNetworkScreenshot = true;
    evidence.status = 'passed';
  } catch (error) {
    evidence.status = 'failed';
    evidence.failureCode = error?.name === 'TimeoutError' ? 'BROWSER_TIMEOUT' : (typeof error?.code === 'string' ? error.code : 'PILOT_CHECK_FAILED');
    evidence.failureSubcheck = subcheck;
  } finally {
    evidence.failurePhase = evidence.status === 'passed' ? null : phase;
    evidence.finishedAt = new Date().toISOString();
    try {
      if (page) evidence.csp.violations = await page.evaluate(() => globalThis.__nmaCspViolations || []).catch(() => evidence.csp.violations);
    } catch {}
    if (browser) await browser.close().catch(() => {});
    if (server) await new Promise(resolve => server.close(resolve));
    if (existsSync(IMAGE)) assert.ok(lstatSync(IMAGE).size <= MAX_PNG_BYTES, 'bounded screenshot limit');
    writeReport(evidence);
  }
  assert.equal(evidence.status, 'passed', `nmaJS runtime pilot failed in ${phase}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
