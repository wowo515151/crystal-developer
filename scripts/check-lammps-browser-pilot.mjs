import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { builtinModules } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { sceneInkMetrics } from './dataviewer-band-metrics.mjs';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const candidate = path.join(root, 'solver-pipeline/lammps-runtime');
const sourceCommit = String(process.env.EXPECTED_SOURCE_COMMIT ?? '').toLowerCase();
const outputParent = path.resolve(process.env.RUNNER_TEMP, `lammps-browser-pilot-${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT}`);
const evidenceDir = path.join(outputParent, 'evidence');
const imageDir = path.join(evidenceDir, 'images');
const reportPath = path.join(evidenceDir, 'lammps-lj-pair.json');
const pngPath = path.join(imageDir, 'lammps-lj-pair.png');
const maxJsonBytes = 256 * 1024, maxPngBytes = 8 * 1024 * 1024;
const allowedPng = new Set(['lammps-lj-pair.png']);
const nodeBuiltinNames = new Set(builtinModules.flatMap(name => name.startsWith('node:') ? [name, name.slice(5)] : [name, `node:${name}`]));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const evidence = { schema: 1, kind: 'private-lammps-serial-browser-pilot', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY,
  sourceCommit: process.env.GITHUB_SHA, expectedSourceCommit: sourceCommit, runId: process.env.GITHUB_RUN_ID,
  runAttempt: process.env.GITHUB_RUN_ATTEMPT, package: { name: 'lammps.js', version: '1.6.2', integrity: 'sha512-8VkygwFxcR73Qu0V2C+B32k6H4UwTwrT8ql+nRyy38QqsW6eKFF16V762cN6YvIUcppb9oRCDTLwynSB6B8WxA==',
    sourceCommit: 'c6e5499716c87ba688d60e9b90edbc49d5fb748c', engineLicense: 'GPLv2', npmManifestLicenseConflict: 'MIT metadata differs from package GPLv2 LICENSE and bundled GPLv2 LAMMPS' },
  browser: null, limits: { maxJsonBytes, maxPngBytes, screenshots: [...allowedPng], perRunEngineTimeoutMs: 30000 },
  externalRequests: [], browserErrors: [], checks: [], knownCase: null, screenshot: null,
  runtimeAssetRequests: [],
  limitations: ['Private hosted runner proof only; no production deployment or public distribution acceptance.',
    'Two identical non-periodic Lennard-Jones sites only; analytic 12/6 pair equation and local minimization are the complete scientific scope.',
    'The npm metadata license label conflicts with the pinned GPLv2 package LICENSE and underlying LAMMPS. This pilot treats the engine as GPLv2; distribution/source availability requires separate release review.'] };
let server, browser;

function save() {
  mkdirSync(evidenceDir, { recursive: true });
  const bytes = Buffer.from(JSON.stringify(evidence, null, 2) + '\n');
  assert.ok(bytes.length <= maxJsonBytes, 'pilot report exceeds JSON byte budget');
  writeFileSync(reportPath, bytes, { mode: 0o600 });
}
function check(name, detail = {}) {
  assert.ok(!Object.hasOwn(detail, 'name') && !Object.hasOwn(detail, 'state'), 'check details cannot replace check identity');
  evidence.checks.push({ name, state: 'passed', ...detail }); save();
}
function finite(value, label) { assert.equal(Number.isFinite(value), true, `${label} must be finite`); return value; }
function norm(a, b) { return Math.hypot(...a.map((value, i) => value - b[i])); }
function expectedFloat32InputSeparation(distance) {
  const left = [4, 5, 5].map(Math.fround), right = [4 + distance, 5, 5].map(Math.fround);
  return norm(left, right);
}
function close(actual, expected, tolerance, label) { finite(actual, label); assert.ok(Math.abs(actual - expected) <= tolerance, `${label} ${actual} differs from ${expected} by more than ${tolerance}`); }
function inspectXyz(text) {
  const lines = String(text).trim().split(/\r?\n/u);
  assert.equal(lines.length, 4); assert.equal(Number(lines[0]), 2);
  const atoms = lines.slice(2).map(line => {
    const [element, ...coords] = line.trim().split(/\s+/u);
    assert.equal(element, 'Ar'); assert.equal(coords.length, 3);
    return coords.map((entry, index) => finite(Number(entry), `XYZ coordinate ${index}`));
  });
  return { atoms, separation: norm(atoms[0], atoms[1]) };
}
function compareResult(result, input, label) {
  const exact = 4 * input.epsilon * ((input.sigma / input.initialDistance) ** 12 - (input.sigma / input.initialDistance) ** 6);
  assert.equal(result.state, 'completed'); assert.equal(result.atomCount, 2);
  close(result.initialEnergy, exact, 2e-8, `${label} initial potential energy vs analytic LJ oracle`);
  close(result.expectedInitialEnergy, exact, 1e-14, `${label} reported analytic energy`);
  const expectedTransportSeparation = expectedFloat32InputSeparation(input.initialDistance);
  close(result.expectedInitialSeparation, expectedTransportSeparation, 1e-12, `${label} Float32 exported-coordinate oracle`);
  close(result.initialSeparation, expectedTransportSeparation, 1e-10, `${label} initial exported coordinate separation`);
  assert.deepEqual(result.coordinateTransport?.initial, { constructor: 'Float32Array', bytesPerElement: 4, precision: 'IEEE-754 binary32' });
  assert.deepEqual(result.coordinateTransport?.final, { constructor: 'Float32Array', bytesPerElement: 4, precision: 'IEEE-754 binary32' });
  close(result.finalEnergy, -input.epsilon, 2e-6, `${label} minimized potential energy`);
  close(result.finalSeparation, 2 ** (1 / 6) * input.sigma, 2e-5, `${label} minimized coordinate separation`);
  const xyz = inspectXyz(result.xyz);
  close(xyz.separation, result.finalSeparation, 1e-9, `${label} exported XYZ separation`);
  assert.equal(result.coordinates.length, 2); assert.ok(result.coordinates.flat().every(Number.isFinite));
  assert.equal(result.units.energy, 'reduced Lennard-Jones epsilon');
  return { exactInitialEnergy: exact, initialEnergy: result.initialEnergy, finalEnergy: result.finalEnergy,
    expectedMinimumEnergy: -input.epsilon, initialSeparation: result.initialSeparation, expectedInitialSeparation: expectedTransportSeparation,
    coordinateTransport: result.coordinateTransport,
    finalSeparation: result.finalSeparation, expectedMinimumSeparation: 2 ** (1 / 6) * input.sigma,
    coordinates: result.coordinates, xyz: result.xyz };
}
function safeSiteFile(site, requestPath) {
  let decoded;
  try { decoded = decodeURIComponent(new URL(requestPath, 'http://pilot.invalid').pathname); } catch { throw new Error('bad path'); }
  const relative = decoded === '/' ? 'index.html' : decoded.slice(1);
  assert.ok(relative && !relative.includes('\\') && relative.split('/').every(part => part && part !== '.' && part !== '..'));
  const full = path.resolve(site, relative);
  assert.ok(full.startsWith(site + path.sep));
  assert.ok(existsSync(full));
  const stat = lstatSync(full);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1);
  return full;
}
function inspectSite() {
  const site = path.join(outputParent, 'site');
  const inventoryPath = path.join(site, 'third-party/lammps-runtime-imports.json');
  const inventoryStat = lstatSync(inventoryPath);
  assert.ok(inventoryStat.isFile() && !inventoryStat.isSymbolicLink() && inventoryStat.size <= 64 * 1024);
  const runtimeInventory = JSON.parse(readFileSync(inventoryPath, 'utf8'));
  assert.equal(runtimeInventory.schema, 1); assert.equal(runtimeInventory.package, 'lammps.js@1.6.2');
  assert.equal(runtimeInventory.packageCommit, evidence.package.sourceCommit); assert.equal(runtimeInventory.selectedVariant, 'serial');
  assert.equal(runtimeInventory.selectedWasmModule, 'engine/cpp/lammps.js');
  assert.ok(Array.isArray(runtimeInventory.stagedModules) && runtimeInventory.stagedModules.length >= 4 && runtimeInventory.stagedModules.length <= 32);
  assert.ok(runtimeInventory.totalBytes > 0 && runtimeInventory.totalBytes <= 32 * 1024 * 1024);
  const modules = runtimeInventory.stagedModules.map(item => item.path);
  assert.equal(new Set(modules).size, modules.length);
  assert.ok(modules.includes('engine/client.js') && modules.includes('engine/worker.js') && modules.includes('engine/worker-client.js') && modules.includes('engine/cpp/lammps.js'));
  assert.ok(modules.every(item => /^engine\/(?:[A-Za-z0-9_./-]+)\.js$/u.test(item) && !/kokkos|atomify/iu.test(item)));
  assert.equal(runtimeInventory.stagedModules.reduce((sum, item) => sum + item.bytes, 0), runtimeInventory.totalBytes);
  for (const edge of runtimeInventory.staticEdges) {
    assert.ok(modules.includes(edge.from.startsWith('engine/') ? edge.from : `engine/${edge.from}`));
    assert.ok(modules.includes(edge.resolved.startsWith('engine/') ? edge.resolved : `engine/${edge.resolved}`));
  }
  for (const edge of runtimeInventory.dynamicImports) {
    assert.ok(modules.includes(edge.from.startsWith('engine/') ? edge.from : `engine/${edge.from}`));
    if (edge.kind === 'node-builtin') {
      assert.equal(edge.platform, 'node-only'); assert.equal(edge.resolved, null); assert.equal(edge.selected, false);
      assert.ok(nodeBuiltinNames.has(edge.specifier), 'only known Node built-ins may be recorded as Node-only dynamic imports');
    } else {
      assert.equal(edge.kind, 'browser-variant'); assert.equal(edge.platform, 'browser');
      assert.ok(['cpp/lammps.js', 'cpp/lammps-kokkos.js', 'cpp/lammps-atomify.js', 'cpp/lammps-atomify-serial.js'].includes(edge.resolved));
      assert.equal(edge.selected, edge.resolved === 'cpp/lammps.js');
    }
  }
  const fixed = ['index.html', 'pilot.mjs', 'position-transport.mjs', 'viewer/3Dmol-min.js', 'third-party/lammps.js-GPL-2.0-LICENSE',
    'third-party/3dmol-BSD-3-Clause-LICENSE', 'third-party/NOTICE.txt', 'third-party/lammps-runtime-imports.json'];
  const expected = [...fixed, ...modules].sort();
  const actual = [];
  const walk = (directory, prefix = '') => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      assert.ok(!entry.isSymbolicLink(), 'private site must not contain links');
      const relative = prefix + entry.name;
      if (entry.isDirectory()) walk(path.join(directory, entry.name), relative + '/');
      else actual.push(relative);
    }
  };
  walk(site); actual.sort();
  assert.deepEqual(actual, expected, 'staged site must contain only the audited relative runtime closure and fixed UI/license files');
  for (const relative of expected) assert.ok(existsSync(path.join(site, relative)), `missing staged private site asset ${relative}`);
  const page = readFileSync(path.join(site, 'index.html'), 'utf8');
  assert.match(page, /script-src 'self' 'wasm-unsafe-eval'/u); assert.match(page, /worker-src 'self' blob:/u);
  assert.match(page, /connect-src 'self'/u); assert.doesNotMatch(page, /'unsafe-eval'|https?:\/\//u);
  const notice = readFileSync(path.join(site, 'third-party/NOTICE.txt'), 'utf8');
  assert.match(notice, /treated as GPLv2/u); assert.match(notice, /098ffdefa525cabc82272925de02e9884f58c657/u);
  return { site, runtimeInventory, fileCount: actual.length };
}
function validateHostedIdentity({ preflight = false } = {}) {
  assertHostedEnvironment(); assertNoRootExtensions(root); assertNoRootExtensions(candidate);
  assert.equal(path.resolve(process.cwd()), root);
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch'); assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.equal(process.env.GITHUB_WORKFLOW_REF, 'wowo515151/crystal-developer/.github/workflows/lammps-browser-pilot.yml@refs/heads/main');
  assert.equal(process.env.HOSTED_EXECUTION_AUTHORIZED, 'true');
  assert.match(sourceCommit, /^[a-f0-9]{40}$/u); assert.equal(sourceCommit, process.env.GITHUB_SHA?.toLowerCase());
  assert.equal(process.version, 'v24.22.3'); assert.equal(process.env.NPM_CONFIG_IGNORE_SCRIPTS, 'true');
  assert.equal(process.env.NPM_CONFIG_AUDIT, 'false'); assert.equal(process.env.NPM_CONFIG_FUND, 'false');
  assert.equal(process.env.NPM_CONFIG_REGISTRY, 'https://registry.npmjs.org/'); assert.equal(process.env.BROWSER_CHANNEL, 'chrome');
  const manifest = JSON.parse(readFileSync(path.join(candidate, 'package.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(path.join(candidate, 'package-lock.json'), 'utf8'));
  assert.deepEqual(manifest.dependencies, { 'lammps.js': '1.6.2' });
  assert.equal(lock.packages?.['node_modules/lammps.js']?.integrity, evidence.package.integrity);
  assert.equal(Object.keys(lock.packages ?? {}).length, 2);
  if (!preflight) {
    const pkg = JSON.parse(readFileSync(path.join(candidate, 'node_modules/lammps.js/package.json'), 'utf8'));
    assert.equal(pkg.version, '1.6.2'); assert.equal(pkg.license, 'MIT');
    const license = readFileSync(path.join(candidate, 'node_modules/lammps.js/LICENSE'), 'utf8');
    assert.match(license, /GNU GENERAL PUBLIC LICENSE[\s\S]{0,80}Version 2/u);
  }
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

async function runBrowser(site) {
  const { chromium } = await import('@playwright/test');
  const mime = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
  const host = 'http://127.0.0.1';
  server = createServer((request, response) => {
    try {
      assert.equal(request.method, 'GET');
      const filename = safeSiteFile(site, request.url);
      response.writeHead(200, { 'Content-Type': mime[path.extname(filename)] ?? 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      response.end(readFileSync(filename));
    } catch { response.writeHead(404); response.end('not found'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert.ok(address && typeof address === 'object');
  const origin = `${host}:${address.port}`;
  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  evidence.browser = { channel: process.env.BROWSER_CHANNEL, version: browser.version(), origin, crossOriginIsolated: false }; save();
  const context = await browser.newContext();
  context.on('request', request => {
    const url = request.url();
    if (url.startsWith(origin + '/engine/')) {
      const pathname = new URL(url).pathname;
      if (!evidence.runtimeAssetRequests.includes(pathname)) { evidence.runtimeAssetRequests.push(pathname); save(); }
    }
  });
  await context.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith('http:') || url.startsWith('https:')) {
      if (!url.startsWith(origin + '/')) { evidence.externalRequests.push(url.slice(0, 300)); save(); return route.abort('blockedbyclient'); }
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.on('pageerror', error => { evidence.browserErrors.push({ type: 'page', message: error.message.slice(0, 800) }); save(); });
  page.on('console', message => { if (message.type() === 'error') { evidence.browserErrors.push({ type: 'console', message: message.text().slice(0, 800) }); save(); } });
  page.on('requestfailed', request => { if (request.url().startsWith(origin + '/')) { evidence.browserErrors.push({ type: 'request', url: new URL(request.url()).pathname, error: request.failure()?.errorText?.slice(0, 300) }); save(); } });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  assert.equal(await page.locator('meta[http-equiv="Content-Security-Policy"]').count(), 1);
  const request = { initialDistance: 1.5, epsilon: 1, sigma: 1, cutoff: 2.5, maxIterations: 1000 };
  const requestText = JSON.stringify(request);
  await page.locator('#request').fill(requestText);
  await page.locator('#run').click();
  await page.waitForFunction(() => ['completed', 'failed'].includes(document.documentElement.dataset.state), null, { timeout: 60000 });
  assert.equal(await page.locator('html').getAttribute('data-state'), 'completed', await page.locator('#status').textContent());
  const human = JSON.parse(await page.locator('#result').textContent());
  const humanKnownCase = compareResult(human, request, 'human JSON path');
  check('human-json-analytic-energy-and-minimized-coordinate', humanKnownCase);

  const screenshot = await page.locator('#viewer canvas').first().screenshot({ type: 'png', timeout: 15000 });
  assert.ok(screenshot.length > 128 && screenshot.length <= maxPngBytes);
  const sceneInk = sceneInkMetrics(screenshot, { tolerance: 8, region: { left: 0.1, right: 0.9, top: 0.1, bottom: 0.9 } });
  assert.ok(sceneInk.sceneInkPixels >= 100, '3D view must contain visible rendered atoms');
  mkdirSync(imageDir, { recursive: true }); writeFileSync(pngPath, screenshot, { mode: 0o600 });
  evidence.screenshot = { name: 'lammps-lj-pair.png', bytes: screenshot.length, sha256: sha256(screenshot), sceneInkPixels: sceneInk.sceneInkPixels, dimensions: { width: sceneInk.width, height: sceneInk.height } };
  check('same-origin-3dmol-geometry-rendered', { sceneInkPixels: sceneInk.sceneInkPixels, dimensions: { width: sceneInk.width, height: sceneInk.height } });

  const layout = await viewerPanelLayout(page);
  assertViewerPanelLayout(layout);
  check('viewer-canvas-contained-in-panel', layout);

  const scripted = await page.evaluate(async text => await window.LammpsPilot.runJson(text), requestText, { timeout: 90000 });
  const scriptKnownCase = compareResult(scripted, request, 'script JSON API path');
  close(scripted.initialEnergy, human.initialEnergy, 1e-12, 'human/script initial energy parity');
  close(scripted.finalEnergy, human.finalEnergy, 1e-10, 'human/script minimized energy parity');
  assert.deepEqual(scripted.coordinates, human.coordinates, 'fixed deterministic fixture coordinates must match between human/script input paths');
  check('human-script-energy-and-coordinate-parity', { humanInitialEnergy: human.initialEnergy, scriptInitialEnergy: scripted.initialEnergy,
    humanFinalEnergy: human.finalEnergy, scriptFinalEnergy: scripted.finalEnergy, coordinatesEqual: true, scriptKnownCase });

  const changed = { ...request, initialDistance: 1.4 };
  await page.locator('#request').fill(JSON.stringify(changed)); await page.locator('#run').click();
  await page.waitForFunction(() => ['completed', 'failed'].includes(document.documentElement.dataset.state), null, { timeout: 60000 });
  assert.equal(await page.locator('html').getAttribute('data-state'), 'completed', await page.locator('#status').textContent());
  const changedResult = JSON.parse(await page.locator('#result').textContent());
  const changedKnownCase = compareResult(changedResult, changed, 'changed human JSON input');
  assert.ok(Math.abs(changedResult.initialEnergy - human.initialEnergy) > 1e-4, 'changed JSON input must change the actual engine energy');
  check('changed-json-input-reaches-engine', { inputDistance: changed.initialDistance, changedKnownCase });

  await page.locator('#request').fill('{invalid'); await page.locator('#run').click();
  assert.equal(await page.locator('html').getAttribute('data-state'), 'failed');
  assert.match(await page.locator('#status').textContent(), /^Invalid JSON:/u);
  check('invalid-json-shows-visible-error');

  await page.locator('#cancel-probe').click();
  await page.waitForFunction(() => document.querySelector('#status')?.textContent?.startsWith('Cancellation probe · step '), null, { timeout: 15000 });
  await page.locator('#cancel').click();
  await page.waitForFunction(() => document.documentElement.dataset.state === 'cancelled', null, { timeout: 15000 });
  check('bounded-worker-cancel-stops-long-run', { status: await page.locator('#status').textContent() });

  await page.locator('#clear').click();
  assert.equal((await page.locator('#result').textContent()).trim(), '{}');
  assert.equal(await page.locator('html').getAttribute('data-state'), 'cleared');
  check('clear-removes-visible-results');
  assert.deepEqual(evidence.externalRequests, [], 'browser must not access external endpoints');
  const stagedRuntimePaths = inspectSite().runtimeInventory.stagedModules.map(item => `/${item.path}`);
  for (const requestPath of stagedRuntimePaths) assert.ok(evidence.runtimeAssetRequests.includes(requestPath), `browser must load audited runtime module ${requestPath}`);
  assert.ok(evidence.runtimeAssetRequests.includes('/engine/cpp/lammps.js'), 'browser must dynamically load the selected serial module');
  assert.ok(!evidence.runtimeAssetRequests.some(item => /kokkos|atomify/iu.test(item)), 'unselected KOKKOS/Atomify variants must never load');
  assert.deepEqual(evidence.browserErrors, [], 'browser must not report page, console, or local asset errors');
  check('csp-and-no-external-network-requests', { externalRequests: 0, browserErrors: 0, runtimeAssetRequests: evidence.runtimeAssetRequests });
  evidence.knownCase = { request, human: humanKnownCase, scripted: scriptKnownCase, changedInput: changedKnownCase,
    analyticReference: { equation: '4*epsilon*((sigma/r)^12-(sigma/r)^6)', source: 'https://docs.lammps.org/pair_lj.html', initialEnergy: -0.320336594278575,
      minimumEnergy: -1, minimumDistance: 2 ** (1 / 6) } };
  check('known-case-report-complete');
}

async function main() {
  let identityValidated = false;
  try {
    const preflight = process.argv.includes('--preflight');
    validateHostedIdentity({ preflight });
    identityValidated = true;
    mkdirSync(evidenceDir, { recursive: true }); mkdirSync(imageDir, { recursive: true });
    if (preflight) { evidence.state = 'preflight-passed; no browser, package or engine module loaded'; save(); return; }
    const { site, runtimeInventory, fileCount } = inspectSite();
    evidence.stagedSite = { fileCount, lammpsRuntimeFiles: runtimeInventory.stagedModules.map(item => item.path),
      runtimeClosure: { staticImportCount: runtimeInventory.staticImportCount, dynamicImportCount: runtimeInventory.dynamicImportCount,
        dynamicImports: runtimeInventory.dynamicImports }, licenseScope: 'GPLv2 engine; npm metadata MIT discrepancy recorded' };
    assert.ok(process.argv.includes('--browser'), 'choose --preflight or --browser');
    await runBrowser(site);
    evidence.state = 'passed';
  } catch (error) {
    evidence.state = 'failed'; evidence.failure = { name: error instanceof Error ? error.name : 'Error', message: (error instanceof Error ? error.message : String(error)).slice(0, 1200) };
    process.exitCode = 1;
  } finally {
    try { await browser?.close(); } catch {}
    try { if (server) await new Promise(resolve => server.close(resolve)); } catch {}
    if (identityValidated) save();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
