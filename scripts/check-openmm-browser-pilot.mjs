import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';

let RUN_ID;
let ATTEMPT;
let TEMP;
let STAGE_ROOT;
let SITE;
let EVIDENCE;
const WORKFLOW_NAME = 'Private hosted OpenMM LJ browser pilot';
const EXPECTED_REPOSITORY = 'wowo515151/crystal-developer';
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'";
let server;

function ordinaryFile(file, cap) {
  const stat = lstatSync(file);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1, `expected ordinary file ${path.basename(file)}`);
  assert.ok(stat.size > 0 && stat.size <= cap, `file size outside bound: ${path.basename(file)}`);
  return readFileSync(file);
}
function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function finite(value, name) { assert.equal(typeof value, 'number', `${name} type`); assert.ok(Number.isFinite(value), `${name} finite`); }
function approx(actual, expected, tolerance, name) { finite(actual, name); assert.ok(Math.abs(actual - expected) <= tolerance, `${name}: ${actual} differs from ${expected} by more than ${tolerance}`); }
function evidenceDir() {
  const relative = path.relative(TEMP, EVIDENCE);
  assert.ok(relative && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative), 'evidence must remain below runner temp');
  const stat = lstatSync(STAGE_ROOT);
  assert.ok(stat.isDirectory() && !stat.isSymbolicLink());
  const dirStat = lstatSync(SITE);
  assert.ok(dirStat.isDirectory() && !dirStat.isSymbolicLink());
  // Runner temp is the only writable evidence destination; create it before any screenshot path is used.
  mkdirSync(EVIDENCE, { recursive: false, mode: 0o700 });
}

async function viewerPanelLayout(page) {
  return page.locator('#viewer').evaluate(viewer => {
    const panel = viewer.closest('.card');
    const canvas = viewer.querySelector('canvas');
    if (!panel || !canvas) return null;
    const rect = element => {
      const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
      return { left, top, right, bottom, width, height };
    };
    return { panel: rect(panel), viewer: rect(viewer), canvas: rect(canvas) };
  });
}

function assertViewerPanelLayout(layout) {
  assert.ok(layout && layout.viewer.height >= 300 && layout.canvas.width >= 100 && layout.canvas.height >= 100, 'viewer canvas and panel must have visible dimensions');
  for (const [name, rect, parent] of [['viewer', layout.viewer, layout.panel], ['canvas', layout.canvas, layout.viewer]]) {
    assert.ok(rect.left >= parent.left - 1 && rect.right <= parent.right + 1 && rect.top >= parent.top - 1 && rect.bottom <= parent.bottom + 1, `${name} must be contained by its actual panel`);
  }
}

function verifyHostedGate() {
  assertHostedEnvironment();
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.RUNNER_OS, 'Linux');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.ok(process.env.RUNNER_NAME);
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(process.env.GITHUB_REPOSITORY, EXPECTED_REPOSITORY);
  assert.equal(process.env.GITHUB_WORKFLOW, WORKFLOW_NAME);
  assert.equal(process.env.HOSTED_EXECUTION_AUTHORIZED, 'true');
  assert.match(process.env.GITHUB_SHA || '', /^[a-f0-9]{40}$/iu, 'project source SHA must be exactly 40 hexadecimal characters');
  assert.equal(process.env.EXPECTED_SOURCE_COMMIT, process.env.GITHUB_SHA);
  assert.match(process.env.GITHUB_RUN_ID || '', /^\d+$/u, 'workflow run ID must contain digits only');
  assert.match(process.env.GITHUB_RUN_ATTEMPT || '', /^\d+$/u, 'workflow run attempt must contain digits only');
  assert.ok(path.isAbsolute(process.env.RUNNER_TEMP || ''), 'runner temp path must be absolute');
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const branch = event.repository?.default_branch;
  assert.ok(typeof branch === 'string');
  assert.equal(process.env.GITHUB_REF, `refs/heads/${branch}`);
  assert.equal(process.env.GITHUB_WORKFLOW_REF, `${EXPECTED_REPOSITORY}/.github/workflows/openmm-browser-pilot.yml@refs/heads/${branch}`);
  return { branch, commit: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT, runnerTemp: process.env.RUNNER_TEMP };
}

function safeStageFile(relative) {
  const allowed = new Set([
    'index.html', 'pilot.css', 'pilot.mjs', 'request-contract.mjs', 'bridge-contract.mjs', 'openmm-worker.mjs',
    'runtime/molarium-openmm.js', 'runtime/molarium-openmm.wasm', 'viewer/3Dmol-min.js',
  ]);
  if (!allowed.has(relative) || relative.includes('..') || path.isAbsolute(relative)) throw new Error('route-not-allowlisted');
  const file = path.resolve(SITE, relative);
  const rel = path.relative(SITE, file);
  if (rel.startsWith(`..${path.sep}`) || rel === '..' || path.isAbsolute(rel)) throw new Error('path-outside-stage');
  const bytes = ordinaryFile(file, relative.endsWith('.wasm') ? 1_000_000 : 8 * 1024 * 1024);
  const type = ({ '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm' })[path.extname(relative)] || 'application/octet-stream';
  return { bytes, type };
}

async function startServer() {
  server = createServer((request, response) => {
    try {
      if (!['GET', 'HEAD'].includes(request.method || '')) { response.writeHead(405).end(); return; }
      const url = new URL(request.url || '/', 'http://127.0.0.1');
      const prefix = '/openmm-pilot/';
      if (!url.pathname.startsWith(prefix)) { response.writeHead(404).end(); return; }
      let relative = decodeURIComponent(url.pathname.slice(prefix.length));
      if (!relative || relative.endsWith('/')) relative += 'index.html';
      const file = safeStageFile(relative);
      response.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': CSP });
      response.end(request.method === 'HEAD' ? undefined : file.bytes);
    } catch {
      response.writeHead(404, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }).end();
    }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}/openmm-pilot/`)));
}

function verifyStage(source) {
  const manifestBytes = ordinaryFile(path.join(STAGE_ROOT, 'stage-manifest.json'), 48 * 1024);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  assert.equal(manifest.schema, 'crystaldeveloper.openmm-pilot-stage.v1');
  assert.equal(manifest.source?.repository, EXPECTED_REPOSITORY);
  assert.equal(manifest.source?.commit, source.commit);
  assert.equal(manifest.source?.runId, source.runId);
  assert.equal(manifest.source?.attempt, source.attempt);
  assert.equal(manifest.upstream?.manifestAssetBase, 'https://assets.molarium.org/v1.0.0/');
  assert.equal(manifest.upstream?.retrievalBase, 'https://molarium.org/');
  assert.match(manifest.upstream?.retrievalRouteEvidence || '', /candidate only[\s\S]*SHA-256 verification/u);
  assert.equal(manifest.upstream?.reviewedBridgeSourceCommit, 'f362735706a3455ab37f2a16d94acf9cbbccdc2e');
  for (const item of manifest.files) {
    const filePath = path.join(SITE, item.path);
    const bytes = ordinaryFile(filePath, Math.max(item.bytes, 1));
    assert.equal(bytes.length, item.bytes, `${item.path} staged byte count`);
    assert.equal(sha256(bytes), item.sha256, `${item.path} staged hash`);
  }
  return manifest;
}

async function browserRun() {
  const source = verifyHostedGate();
  RUN_ID = source.runId;
  ATTEMPT = source.attempt;
  TEMP = path.resolve(source.runnerTemp);
  STAGE_ROOT = path.resolve(TEMP, `openmm-browser-pilot-${RUN_ID}-${ATTEMPT}`);
  SITE = path.join(STAGE_ROOT, 'site');
  EVIDENCE = path.join(STAGE_ROOT, 'evidence');
  const { chromium } = await import('playwright');
  const manifest = verifyStage(source);
  evidenceDir();
  const resultPath = path.join(EVIDENCE, 'openmm-lj-pair.json');
  const screenshotPath = path.join(EVIDENCE, 'images', 'openmm-lj-pair.png');
  mkdirSync(path.dirname(screenshotPath), { recursive: false, mode: 0o700 });
  const url = await startServer();
  const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'chrome' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1050 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  const cspViolations = [];
  const externalRequests = [];
  page.on('pageerror', error => errors.push(String(error.message).slice(0, 240)));
  page.on('console', message => {
    const messageText = message.text();
    if (message.type() === 'error') errors.push(messageText.slice(0, 240));
    if (/content security policy|wasm.*compile/iu.test(messageText)) cspViolations.push(messageText.slice(0, 240));
  });
  const pageOrigin = new URL(url).origin;
  page.on('request', request => { if (new URL(request.url()).origin !== pageOrigin) externalRequests.push(new URL(request.url()).origin); });
  page.on('response', response => {
    if (response.url().includes('molarium-openmm.wasm')) {
      assert.equal(response.status(), 200);
      assert.equal(response.headers()['content-type'], 'application/wasm');
    }
  });
  page.on('console', message => {
    if (message.type() === 'warning' && /content security policy/iu.test(message.text())) cspViolations.push(message.text().slice(0, 240));
  });
  page.on('pageerror', error => { if (/content security policy|wasm.*compile/iu.test(error.message)) cspViolations.push(error.message.slice(0, 240)); });
  const input = { separationAngstrom: 4.5, sigmaNm: 0.3, epsilonKjMol: 1 };
  const changed = { ...input, separationAngstrom: 6 };
  const result = {
    schema: 'crystaldeveloper.openmm-lj-browser-evidence.v1',
    state: 'running',
    source,
    upstream: manifest.upstream,
    assets: manifest.files.filter(item => item.origin === 'pinned-versioned-upstream-asset' || item.origin === 'existing-locked-3dmol@3.0.0'),
    browser: { channel: process.env.BROWSER_CHANNEL || 'chrome', version: browser.version() },
    checks: {},
    errors,
    cspViolations,
    externalRequests,
  };
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForFunction(() => Boolean(window.$3Dmol && window.OpenMMPilot), { timeout: 10000 });
    await page.locator('#request').fill(JSON.stringify(input));
    await page.locator('#run').click();
    await page.waitForFunction(() => document.querySelector('#status')?.dataset.state === 'completed', { timeout: 45000 });
    const humanResult = JSON.parse(await page.locator('#result').textContent());
    result.checks.humanInput = { state: humanResult.state, energyKjMol: humanResult.energyKjMol, forcesKjMolNm: humanResult.forcesKjMolNm, positionsAngstrom: humanResult.positionsAngstrom };
    assert.equal(humanResult.state, 'completed');
    assert.match(humanResult.openmmVersion, /^8\.2(?:\.0)?$/u);
    assert.equal(humanResult.platform, 'Reference');
    assert.deepEqual(humanResult.units, { energy: 'kJ/mol', force: 'kJ/(mol nm)', positions: 'angstrom' });
    assert.match(humanResult.provenance?.reviewedBridgeSource || '', /molarium_openmm\.cpp$/u);
    approx(humanResult.energyKjMol, -0.3203365942785745, 1e-7, 'reference LJ energy');
    approx(humanResult.energyErrorKjMol, 0, 1e-7, 'energy formula delta');
    approx(humanResult.forcesKjMolNm[0], 3.860096103487184, 2e-6, 'left force x');
    approx(humanResult.forcesKjMolNm[3], -3.860096103487184, 2e-6, 'right force x');
    approx(humanResult.forcesKjMolNm[1], 0, 1e-8, 'left force y');
    approx(humanResult.forcesKjMolNm[2], 0, 1e-8, 'left force z');
    approx(humanResult.forcesKjMolNm[4], 0, 1e-8, 'right force y');
    approx(humanResult.forcesKjMolNm[5], 0, 1e-8, 'right force z');
    assert.equal(humanResult.positionsAngstrom.length, 6);
    for (let i = 0; i < 6; i++) approx(humanResult.positionsAngstrom[i], humanResult.inputPositionsAngstrom[i], 1e-8, `supplied geometry coordinate ${i}`);
    result.checks.reference = { passed: true, energyToleranceKjMol: 1e-7, forceToleranceKjMolNm: 2e-6, expectedEnergyKjMol: -0.3203365942785745, expectedForceRightXKjMolNm: -3.860096103487184 };
    const layout = await viewerPanelLayout(page);
    assertViewerPanelLayout(layout);
    result.checks.viewerContainment = { passed: true, returnedSiteCount: humanResult.positionsAngstrom.length / 3, layout };
    await page.screenshot({ path: screenshotPath, fullPage: true });

    const scriptResult = await page.evaluate(async request => await window.OpenMMPilot.run(request), input);
    approx(scriptResult.energyKjMol, humanResult.energyKjMol, 1e-10, 'human/script energy parity');
    for (let i = 0; i < 6; i++) approx(scriptResult.forcesKjMolNm[i], humanResult.forcesKjMolNm[i], 1e-10, `human/script force parity ${i}`);
    result.checks.scriptInputParity = { passed: true, energyDeltaKjMol: scriptResult.energyKjMol - humanResult.energyKjMol };

    const changedResult = await page.evaluate(async request => await window.OpenMMPilot.run(request), changed);
    approx(changedResult.energyKjMol, -0.0615234375, 1e-7, 'changed-distance LJ energy');
    assert.notEqual(changedResult.energyKjMol, humanResult.energyKjMol);
    result.checks.changedDistance = { passed: true, separationAngstrom: changed.separationAngstrom, energyKjMol: changedResult.energyKjMol };

    const invalidMessage = await page.evaluate(async () => {
      try { await window.OpenMMPilot.run({ separationAngstrom: 4.5, sigmaNm: 0.3, epsilonKjMol: 1, script: 'alert(1)' }); }
      catch (error) { return error.message; }
      return null;
    });
    assert.match(invalidMessage || '', /exactly/u);
    result.checks.strictInputSchema = { passed: true, extraScriptFieldRejected: true };

    const cancelState = await page.evaluate(async request => {
      const pending = window.OpenMMPilot.run(request);
      const cancelled = window.OpenMMPilot.cancel();
      try { await pending; return { cancelled, rejected: false }; }
      catch (error) { return { cancelled, rejected: true, name: error.name }; }
    }, input);
    assert.equal(cancelState.cancelled, true);
    assert.equal(cancelState.rejected, true);
    assert.equal(cancelState.name, 'AbortError');
    result.checks.cancel = { passed: true, method: 'terminate owned worker' };

    await page.evaluate(() => window.OpenMMPilot.clear());
    assert.equal((await page.locator('#result').textContent()).trim(), '{}');
    assert.equal(await page.locator('#viewer canvas').count(), 0);
    result.checks.clear = { passed: true, outputStayedCleared: true };
    assert.deepEqual([...new Set(externalRequests)], []);
    assert.deepEqual(cspViolations, []);
    assert.deepEqual(errors, []);
    result.checks.security = { passed: true, cspViolations: 0, pageErrors: 0, externalRequests: 0 };
    result.state = 'passed';
    result.evidence = {
      json: { path: 'openmm-lj-pair.json' },
      png: { path: 'images/openmm-lj-pair.png' },
    };
  } catch (error) {
    result.state = 'failed';
    result.failure = { message: String(error?.message || error).slice(0, 500), phase: documentPhase(page), cspViolations: cspViolations.slice(0, 8), pageErrors: errors.slice(0, 8), externalRequests: [...new Set(externalRequests)].slice(0, 8) };
  } finally {
    try { await browser.close(); } catch {}
    try { await new Promise(resolve => server?.close(resolve)); } catch {}
  }
  writeFileSync(resultPath, JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  process.stdout.write(JSON.stringify({ state: result.state, evidence: resultPath, screenshot: screenshotPath, browser: result.browser, checks: result.checks, failure: result.failure || null }) + '\n');
  if (result.state !== 'passed') process.exitCode = 1;
}

function documentPhase(page) {
  try { return page.url() === 'about:blank' ? 'browser-startup' : 'browser-page'; } catch { return 'browser-closed'; }
}

async function main() {
  if (process.argv.includes('--preflight')) {
    const files = ['solver-pipeline/openmm-runtime/site/index.html', 'solver-pipeline/openmm-runtime/site/pilot.css', 'solver-pipeline/openmm-runtime/site/pilot.mjs', 'solver-pipeline/openmm-runtime/site/request-contract.mjs', 'solver-pipeline/openmm-runtime/site/bridge-contract.mjs', 'solver-pipeline/openmm-runtime/site/openmm-worker.mjs', 'scripts/stage-openmm-browser-pilot.mjs', 'scripts/check-openmm-browser-pilot.mjs'];
    for (const file of files) ordinaryFile(path.resolve(file), 256 * 1024);
    const source = ordinaryFile(path.resolve('solver-pipeline/openmm-runtime/site/index.html'), 128 * 1024).toString('utf8');
    assert.match(source, /script-src 'self' 'wasm-unsafe-eval'/u);
    assert.doesNotMatch(source, /script-src[^;]*'unsafe-eval'|script-src[^;]*'unsafe-inline'/u);
    console.log(JSON.stringify({ state: 'openmm-browser-pilot-preflight-passed', files: files.length, externalRuntimeSources: 0 }));
    return;
  }
  await browserRun();
}

main().catch(error => {
  process.stderr.write(JSON.stringify({ state: 'openmm-browser-pilot-checker-error', message: String(error?.message || error).slice(0, 400) }) + '\n');
  process.exitCode = 1;
});
