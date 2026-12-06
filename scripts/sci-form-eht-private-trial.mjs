import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile, lstat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedTrialIdentity, assertStageReceiptIdentity } from './sci-form-eht-private-guards.mjs';
import { compareReference, REFERENCE_CASES, requestAt, TOLERANCE } from '../solver-pipeline/sci-form-eht-private/site/result-contract.mjs';

assertHostedTrialIdentity(process.env);
const { chromium } = await import('@playwright/test');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'solver-pipeline', 'sci-form-eht-private', 'site');
const STAGE = path.join(ROOT, '.runtime', 'sci-form-eht-private');
const UPSTREAM = path.join(STAGE, 'upstream');
const EVIDENCE = path.join(STAGE, 'evidence');
const REPORT_PATH = path.join(EVIDENCE, 'trial.json');
const IMAGE_PATH = path.join(EVIDENCE, 'h2-0735.png');
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'";
const MAX_JSON = 48 * 1024;
const MAX_PNG = 8 * 1024 * 1024;
const MIME = new Map([['.html', 'text/html; charset=utf-8'], ['.mjs', 'text/javascript; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'], ['.css', 'text/css; charset=utf-8'], ['.wasm', 'application/wasm'], ['.json', 'application/json'], ['.txt', 'text/plain; charset=utf-8']]);
const report = { schema: 'crystaldeveloper.sci-form-eht-private-trial.v1', status: 'running', project: { repository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID, runAttempt: process.env.GITHUB_RUN_ATTEMPT }, upstream: null, cases: [], checks: {}, browser: null, security: { csp: CSP, cspViolations: [], externalRequestCount: 0, pageErrorCategories: [] }, image: null, noRawException: true };
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
let browser;
let page;
let server;
let origin = '';
let phase = 'trial-setup';
let code = 'trial_start';
const externalRequests = [];
const pageErrors = [];

function mark(nextPhase, nextCode) { phase = nextPhase; code = nextCode; }

async function writeReport() {
  await mkdir(EVIDENCE, { recursive: true });
  const encoded = Buffer.from(JSON.stringify(report, null, 2) + '\n');
  assert.ok(encoded.length <= MAX_JSON, 'trial_json_limit');
  await writeFile(REPORT_PATH, encoded);
}

async function safeServe(pathname) {
  const decoded = decodeURIComponent(pathname);
  assert.ok(!decoded.includes('\\') && !decoded.split('/').some(part => part === '.' || part === '..'), 'request_path_invalid');
  const isUpstream = decoded.startsWith('/upstream/');
  const isVendor = decoded.startsWith('/vendor/');
  const base = isUpstream ? UPSTREAM : isVendor ? path.join(STAGE, 'site', 'vendor') : SITE;
  const relative = isUpstream ? decoded.slice('/upstream/'.length) : isVendor ? decoded.slice('/vendor/'.length) : decoded.replace(/^\//u, '') || 'index.html';
  const target = path.resolve(base, ...relative.split('/'));
  assert.ok(target.startsWith(base + path.sep), 'request_path_escape');
  const stat = await lstat(target);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 10 * 1024 * 1024, 'served_file_rejected');
  return { bytes: await readFile(target), type: MIME.get(path.extname(target)) || 'application/octet-stream' };
}

function compareObserved(result, reference) {
  const compared = compareReference(result, reference);
  assert.ok(compared.pass, `reference_${reference.distanceAngstrom}_${reference.k}_mismatch`);
  assert.equal(result.electronCount, 2, 'h2_electron_count_mismatch');
  return { ...compared, api: result.api, distanceAngstrom: result.distanceAngstrom, inputK: reference.k, effectiveK: result.k, energiesEV: result.energiesEV, gapEV: result.gapEV, electronCount: result.electronCount };
}

async function main() {
  mark('stage-input', 'verify-stage-receipts');
  const stageMeta = JSON.parse(await readFile(path.join(STAGE, 'stage-report.json'), 'utf8'));
  assert.equal(stageMeta.status, 'staged_verified_runtime');
  assertStageReceiptIdentity(stageMeta.project, process.env);
  report.upstream = { repository: 'jigonzalez930209/sci-form', tag: 'v2.3.0', commit: '3088b479680b0a7802a3f6883936052c08771470', tree: '16697a21f3939afdc9ea395139d3fc3c328c0772', npm: stageMeta.upstream.npm, runtimeFiles: stageMeta.upstream.runtimeFiles, license: stageMeta.upstream.license, renderer: stageMeta.renderer };
  server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const asset = await safeServe(url.pathname);
      res.writeHead(200, { 'Content-Type': asset.type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': CSP });
      res.end(asset.bytes);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': CSP });
      res.end('not found');
    }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string', 'server_address_invalid');
  origin = `http://127.0.0.1:${address.port}`;

  mark('browser-start', 'launch-pinned-chrome');
  browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL });
  page = await browser.newPage({ viewport: { width: 1120, height: 820 }, deviceScaleFactor: 1 });
  page.on('request', request => { if (new URL(request.url()).origin !== origin) externalRequests.push('outside-origin'); });
  page.on('pageerror', error => pageErrors.push(['Error', 'TypeError', 'RangeError', 'SyntaxError'].includes(error.name) ? error.name : 'OtherError'));
  await page.addInitScript(() => {
    const violations = [];
    Object.defineProperty(window, '__ehtCspViolations', { value: violations, configurable: false, writable: false });
    addEventListener('securitypolicyviolation', event => {
      if (violations.length >= 16) return;
      const blocked = ['inline', 'eval'].includes(event.blockedURI) ? event.blockedURI
        : event.blockedURI.startsWith(location.origin) ? 'same-origin' : event.blockedURI ? 'external-or-other' : 'none';
      violations.push({ effectiveDirective: String(event.effectiveDirective).slice(0, 48), blocked });
    }, { capture: true });
  });
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  mark('page-load', 'load-local-harness');
  await page.goto(`${origin}/`, { waitUntil: 'networkidle', timeout: 20_000 });
  await page.locator('#status').filter({ hasText: 'Ready.' }).waitFor({ timeout: 10_000 });
  report.checks['viewerInitializes'] = Boolean(await page.evaluate(() => Boolean(globalThis.$3Dmol && globalThis.__ehtViewer)));
  assert.equal(report.checks['viewerInitializes'], true, 'renderer_initialization_failed');
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  report.checks['strictCspMatches'] = policy === CSP;
  assert.equal(report.checks['strictCspMatches'], true, 'csp_policy_mismatch');

  mark('human-reference', 'run-human-h2-0735');
  await page.locator('#run').click();
  await page.getByRole('status').filter({ hasText: 'Calculation complete.' }).waitFor({ timeout: 20_000 });
  const humanResult = JSON.parse(await page.locator('#output').textContent());
  const primaryReference = REFERENCE_CASES[0];
  const humanCase = compareObserved(humanResult, primaryReference);
  assert.equal(humanResult.api, 'eht_calculate');
  report.checks['humanDefaultKReference'] = true;
  report.cases.push({ name: 'human-k-1.75-r-0.735', ...humanCase });
  assert.ok((await page.locator('#geometry-label').textContent()).includes('0.735 Å'), 'geometry_label_missing');
  const viewerLayout = await page.evaluate(() => {
    const panel = document.querySelector('#viewer'); const canvas = panel?.querySelector('canvas');
    if (!panel || !canvas) return null;
    const a = panel.getBoundingClientRect(), b = canvas.getBoundingClientRect();
    return { panel: { left: a.left, right: a.right, top: a.top, bottom: a.bottom, width: a.width, height: a.height }, canvas: { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height } };
  });
  assert.ok(viewerLayout && viewerLayout.panel.width >= 250 && viewerLayout.panel.height >= 250 && viewerLayout.canvas.width >= 100 && viewerLayout.canvas.height >= 100, 'viewer_surface_missing');
  assert.ok(viewerLayout.canvas.left >= viewerLayout.panel.left - 1 && viewerLayout.canvas.right <= viewerLayout.panel.right + 1 && viewerLayout.canvas.top >= viewerLayout.panel.top - 1 && viewerLayout.canvas.bottom <= viewerLayout.panel.bottom + 1, 'viewer_surface_escaped_panel');
  report.checks['contained3dViewer'] = true;
  report.viewerLayout = viewerLayout;
  mark('human-reference', 'capture-h2-viewer');
  const png = await page.screenshot({ path: IMAGE_PATH, fullPage: true, animations: 'disabled' });
  assert.ok(png.length > 8 && png.length <= MAX_PNG && png.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])), 'screenshot_not_bounded_png');
  report.image = { path: 'h2-0735.png', bytes: png.length, sha256: sha256(png) };

  mark('script-parity', 'run-script-solve-eht-alias');
  const scriptResult = await page.evaluate(async () => await window.SciFormEHT.runAtDistance(0.735, 1.75, 'solve_eht'));
  assert.equal(scriptResult.api, 'solve_eht');
  assert.ok(scriptResult.energiesEV.every((value, index) => Math.abs(value - humanResult.energiesEV[index]) <= 1e-12), 'human_script_energy_parity_failed');
  assert.ok(Math.abs(scriptResult.gapEV - humanResult.gapEV) <= 1e-12, 'human_script_gap_parity_failed');
  report.checks['humanScriptParity'] = true;
  report.cases.push({ name: 'script-alias-parity-k-1.75-r-0.735', api: scriptResult.api, energyMaxDeltaEV: Math.max(...scriptResult.energiesEV.map((value, index) => Math.abs(value - humanResult.energiesEV[index]))), gapDeltaEV: Math.abs(scriptResult.gapEV - humanResult.gapEV) });

  mark('explicit-k1', 'run-explicit-k1-reference');
  const k1 = await page.evaluate(async () => await window.SciFormEHT.runAtDistance(0.735, 1, 'eht_calculate'));
  report.cases.push({ name: 'explicit-k-1.0-r-0.735', ...compareObserved(k1, REFERENCE_CASES[2]) });
  report.checks['explicitK1DegenerateReference'] = true;

  mark('default-k0', 'run-default-k-zero');
  const k0 = await page.evaluate(async () => await window.SciFormEHT.runAtDistance(0.735, 0, 'eht_calculate'));
  report.cases.push({ name: 'default-k-0-r-0.735', ...compareObserved(k0, REFERENCE_CASES[0]), defaultComparedAgainstExplicit: true });
  assert.ok(k0.energiesEV.every((value, index) => Math.abs(value - humanResult.energiesEV[index]) <= TOLERANCE.defaultK0EV), 'default_k_not_equal_explicit');
  report.checks['defaultK0Equals175'] = true;

  mark('changed-distance', 'run-h2-r-0.8');
  const changed = await page.evaluate(async () => await window.SciFormEHT.runAtDistance(0.8, 1.75, 'solve_eht'));
  report.cases.push({ name: 'changed-r-0.8-k-1.75', ...compareObserved(changed, REFERENCE_CASES[1]) });
  assert.ok(Math.abs(changed.gapEV - humanResult.gapEV) > 1, 'changed_distance_no_numeric_difference');
  report.checks['changedDistanceReference'] = true;

  mark('invalid-input', 'reject-out-of-domain-request');
  const invalidCode = await page.evaluate(async () => await window.SciFormEHT.runAtDistance(8, 1.75).then(() => 'accepted', error => error.message));
  assert.equal(invalidCode, 'h2_distance_out_of_bounds');
  report.checks['invalidInputRejected'] = true;

  mark('cancel', 'cancel-in-flight-request');
  const cancelCode = await page.evaluate(async () => {
    const pending = window.SciFormEHT.runAtDistance(0.735, 1.75);
    const accepted = window.SciFormEHT.cancel();
    const result = await pending.then(() => 'unexpected-result', error => error.message);
    return { accepted, result };
  });
  assert.equal(cancelCode.accepted, true); assert.equal(cancelCode.result, 'calculation_cancelled');
  report.checks['cancelRejectsPendingRequest'] = true;

  mark('clear', 'clear-result-state');
  await page.locator('#clear').click();
  assert.equal((await page.locator('#output').textContent()).trim(), '{}');
  assert.ok((await page.locator('#metrics').textContent()).includes('No calculation yet.'));
  report.checks['clearRemovesResult'] = true;

  report.security.cspViolations = await page.evaluate(() => globalThis.__ehtCspViolations || []);
  report.security.externalRequestCount = externalRequests.length;
  report.security.pageErrorCategories = pageErrors;
  assert.equal(externalRequests.length, 0, 'external_request_seen');
  assert.equal(pageErrors.length, 0, 'browser_page_error_seen');
  assert.equal(report.security.cspViolations.length, 0, 'csp_violation_seen');
  report.checks['zeroExternalRequests'] = true;
  report.checks['zeroPageErrors'] = true;
  report.checks['zeroCspViolations'] = true;
  report.browser = { channel: process.env.BROWSER_CHANNEL, version: browser.version() };
  if (Object.values(report.checks).some(value => value !== true)) throw new Error('required_check_false');
  report.status = 'passed_private_browser_trial';
  mark('write-evidence', 'write-bounded-evidence');
  await writeReport();
}

try {
  await main();
} catch (error) {
  report.status = 'failed';
  report.failurePhase = phase;
  report.failureCode = /^[a-z0-9_-]{1,80}$/u.test(String(error?.message || '')) ? error.message : code;
  report.security.cspViolations = await page?.evaluate(() => globalThis.__ehtCspViolations || []).catch(() => []) || report.security.cspViolations;
  report.security.externalRequestCount = externalRequests.length;
  report.security.pageErrorCategories = pageErrors.slice(0, 16);
  await writeReport().catch(() => {});
  process.exitCode = 1;
} finally {
  await page?.close().catch(() => {});
  await browser?.close().catch(() => {});
  await new Promise(resolve => server?.close(resolve) ?? resolve());
}
