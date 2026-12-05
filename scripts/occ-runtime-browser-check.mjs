import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const isolatedRelative = 'solver-pipeline/occ-runtime';
const isolated = path.join(root, isolatedRelative);
const descriptorPath = path.join(root, 'solver-pipeline/occ-runtime-lock-proposal.json');
const inspectionPath = path.join(root, 'solver-pipeline/occ-inspection.json');
const expectedWaterTotalEnergyEh = -5.070544344175;
const energyToleranceEh = 2e-5;
const maxEvidenceBytes = 128 * 1024;
let server;
let browser;

function digest(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function json(filename) { return JSON.parse(readFileSync(filename, 'utf8')); }

export function inspectAdoptedLock(lock, descriptor) {
  const approval = descriptor.approvedLock;
  assert.equal(approval?.scope, 'private isolated hosted acquisition/build/browser test only; not application redistribution approval');
  assert.equal(lock.lockfileVersion, 3);
  assert.equal(lock.packages?.['']?.name, '@crystal/occ-gfn2-runtime-pilot');
  assert.equal(lock.packages?.['']?.dependencies?.openchemlib, '9.26.0');
  assert.equal(lock.packages?.['']?.dependencies?.['xtb-wasm'], '2.0.0');
  assert.equal(lock.packages?.['']?.devDependencies?.vite, '8.4.0');
  assert.equal(lock.packages?.['node_modules/xtb-wasm']?.integrity, descriptor.engine.integrity);
  assert.equal(lock.packages?.['node_modules/openchemlib']?.integrity, descriptor.peerDependency.integrity);
  const entries = Object.entries(lock.packages).filter(([name]) => name);
  assert.ok(entries.length > 0 && entries.length <= 100);
  for (const [name, entry] of entries) {
    assert.match(entry.version ?? '', /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/u, `${name}: exact version`);
    assert.ok(typeof entry.license === 'string' && entry.license.length <= 128, `${name}: license recorded`);
    if (entry.inBundle) {
      assert.equal(name, 'node_modules/xtb-wasm/node_modules/@peterspackman/occjs');
      assert.equal(entry.version, descriptor.enginePayload.version);
      assert.equal(entry.license, '(GPL-3.0-or-later OR LGPL-3.0-or-later)');
      continue;
    }
    const url = new URL(entry.resolved);
    assert.equal(url.protocol, 'https:');
    assert.equal(url.hostname, 'registry.npmjs.org');
    assert.match(entry.integrity ?? '', /^sha512-[A-Za-z0-9+/]{86}==$/u, `${name}: SHA-512 integrity`);
  }
  assert.equal(entries.filter(([, entry]) => entry.inBundle).length, 1);
  const scripts = entries.filter(([, entry]) => entry.hasInstallScript === true);
  assert.ok(scripts.every(([, entry]) => entry.optional === true && Array.isArray(entry.os) && !entry.os.includes('linux')),
    'the only locked install script must be optional and non-Linux');
  return { packageCount: entries.length, registryPackages: entries.length - 1, bundledPackages: 1, installScriptsIgnored: scripts.length };
}

export function parseXyz(text) {
  const lines = text.trim().split(/\r?\n/u);
  const count = Number(lines[0]);
  assert.ok(Number.isInteger(count) && count >= 1 && count <= 30);
  assert.ok(lines.length >= count + 2);
  const atoms = lines.slice(2, count + 2).map(line => {
    const [element, xs, ys, zs, ...extra] = line.trim().split(/\s+/u);
    const position = [Number(xs), Number(ys), Number(zs)];
    assert.match(element, /^[A-Z][a-z]?$/u);
    assert.equal(extra.length, 0);
    assert.ok(position.every(Number.isFinite), 'XYZ coordinate values must be finite.');
    return { element, position };
  });
  return { count, atoms };
}

export function findReferenceTotalEnergy(fixture) {
  const matches = [];
  const visit = (value, pathSegments = [], depth = 0) => {
    if (!value || typeof value !== 'object' || depth > 30 || matches.length > 100) return;
    for (const [key, item] of Object.entries(value)) {
      const next = [...pathSegments, key];
      if (key === 'total_energy' && Number.isFinite(item)) matches.push({ path: next.join('.'), value: item });
      else if (item && typeof item === 'object') visit(item, next, depth + 1);
    }
  };
  visit(fixture);
  assert.ok(matches.length > 0, 'packaged native water reference lacks a numeric total_energy field');
  const nearest = matches.sort((a, b) => Math.abs(a.value - expectedWaterTotalEnergyEh) - Math.abs(b.value - expectedWaterTotalEnergyEh))[0];
  assert.ok(Math.abs(nearest.value - expectedWaterTotalEnergyEh) <= 1e-9, 'packaged water total_energy differs from inertly inspected native fixture');
  return nearest;
}

function validateHostedIdentity() {
  assertHostedEnvironment();
  assertNoRootExtensions(process.cwd());
  assertNoRootExtensions(root);
  assertNoRootExtensions(isolated);
  assert.equal(path.resolve(process.cwd()), path.resolve(root));
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.equal(process.env.GITHUB_WORKFLOW_REF, 'wowo515151/crystal-developer/.github/workflows/occ-runtime-browser-pilot.yml@refs/heads/main');
  assert.equal(process.env.HOSTED_EXECUTION_AUTHORIZED, 'true');
  assert.equal(process.version, 'v24.22.3');
  const npmVersion = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['--version'], { encoding: 'utf8', timeout: 30000, windowsHide: true });
  assert.ok(!npmVersion.error && npmVersion.status === 0, 'pinned npm must be available');
  assert.equal(npmVersion.stdout.trim(), '11.19.1', 'OCC runtime workflow requires the pinned npm version before acquisition');
  assert.equal(process.env.NPM_CONFIG_IGNORE_SCRIPTS, 'true');
  assert.equal(process.env.NPM_CONFIG_AUDIT, 'false');
  assert.equal(process.env.NPM_CONFIG_FUND, 'false');
  assert.equal(process.env.NPM_CONFIG_REGISTRY, 'https://registry.npmjs.org/');
  assert.equal(process.env.BROWSER_CHANNEL, 'chrome');
  return npmVersion.stdout.trim();
}

function makeReport(descriptor, lockSummary) {
  return {
    schema: 1,
    kind: 'occ-gfn2-browser-runtime-check',
    state: 'running',
    sourceRepository: process.env.GITHUB_REPOSITORY,
    sourceCommit: process.env.GITHUB_SHA,
    sourceRef: process.env.GITHUB_REF,
    workflowRunId: process.env.GITHUB_RUN_ID,
    workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
    approvedLock: descriptor.approvedLock,
    engineBuildProvenance: descriptor.enginePayload.binaryBuildProvenance,
    lockSummary,
    nativeReference: null,
    numericResult: null,
    assetChecks: [],
    browserErrors: [],
    externalRequests: [],
    checks: [],
    limitations: [
      'One neutral H2O geometry only; gas-phase GFN2-xTB optimization and energy.',
      'No Hessian, spectra, thermochemistry, solvation, ensemble search, or public bundling.',
      'Engine output is a private hosted pilot and is not redistribution approval.',
    ],
  };
}

function writeReport(report) {
  const dir = path.join(process.env.RUNNER_TEMP, `occ-gfn2-runtime-evidence-${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT}`);
  if (!existsSync(dir)) mkdirSync(dir, { mode: 0o700 });
  const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n');
  assert.ok(bytes.length <= maxEvidenceBytes, 'runtime evidence exceeds JSON budget');
  writeFileSync(path.join(dir, 'occ-gfn2-browser.json'), bytes, { mode: 0o600 });
}

function safeDistFile(filename, dist) {
  const decoded = decodeURIComponent(filename);
  assert.ok(!decoded.includes('\\') && decoded.split('/').every(part => part && part !== '.' && part !== '..'));
  const full = path.resolve(dist, decoded);
  assert.ok(full.startsWith(dist + path.sep));
  assert.ok(existsSync(full));
  const stat = lstatSync(full);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1);
  return full;
}

async function runBrowser(report, descriptor, inspected, lockBytes) {
  const { chromium } = await import('@playwright/test');
  const dist = path.join(isolated, 'dist');
  const origin = 'http://127.0.0.1';
  const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' };
  server = createServer((request, response) => {
    try {
      const url = new URL(request.url, origin);
      const pathname = url.pathname === '/' ? '/index.html' : url.pathname;
      const filename = safeDistFile(pathname.slice(1), dist);
      const extension = path.extname(filename);
      response.writeHead(200, { 'Content-Type': mime[extension] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
      response.end(readFileSync(filename));
    } catch { response.writeHead(404); response.end('not found'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const appOrigin = `${origin}:${address.port}`;
  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  report.browser = { engine: 'Google Chrome (Playwright channel)', version: browser.version() };
  const context = await browser.newContext();
  await context.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith('http:') || url.startsWith('https:')) {
      if (!url.startsWith(appOrigin + '/')) {
        report.externalRequests.push(url.slice(0, 500));
        writeReport(report);
        return route.abort('blockedbyclient');
      }
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.on('pageerror', error => { report.browserErrors.push({ type: 'page', message: error.message.slice(0, 1000) }); writeReport(report); });
  page.on('console', message => { if (message.type() === 'error') { report.browserErrors.push({ type: 'console', message: message.text().slice(0, 1000) }); writeReport(report); } });
  page.on('response', response => {
    if (/\.(?:wasm|data)(?:\?|$)/u.test(response.url())) report.assetChecks.push({ url: new URL(response.url()).pathname, status: response.status(), contentType: response.headers()['content-type'] ?? '' });
  });
  await page.goto(appOrigin, { waitUntil: 'domcontentloaded' });
  const input = { geometry: { elements: ['O', 'H', 'H'], coordinates: [0, 0, 0, 1.0, 0, 0, -0.26, 0.96, 0] } };
  await page.locator('#geometry').fill(JSON.stringify(input));
  await page.locator('#run').click();
  await page.waitForFunction(() => document.documentElement.dataset.calculation === 'passed' || document.documentElement.dataset.calculation === 'failed', null, { timeout: 120000 });
  assert.equal(await page.locator('html').getAttribute('data-calculation'), 'passed', await page.locator('#status').textContent());
  const human = JSON.parse(await page.locator('#result').textContent());
  const reference = JSON.parse(await page.locator('#reference').textContent());
  report.nativeReference = { sourcePackage: 'xtb-wasm/reference', sourceFile: 'package/lib/reference/fixtures/water.json', rawOriginalObject: reference };
  writeReport(report);
  const referenceEnergy = findReferenceTotalEnergy(reference);
  const energy = human.metrics.find(metric => metric.label === 'GFN2-xTB total energy')?.value;
  assert.ok(Number.isFinite(energy));
  const deltaEh = Math.abs(energy - referenceEnergy.value);
  assert.ok(deltaEh <= energyToleranceEh, `water energy differs from the native reference by ${deltaEh} Eh`);
  assert.equal(human.structure?.format, 'xyz');
  const xyz = parseXyz(human.structure.data);
  assert.equal(xyz.count, 3);
  assert.deepEqual(xyz.atoms.map(atom => atom.element), ['O', 'H', 'H']);
  assert.equal(human.metrics.find(metric => metric.label === 'Converged')?.value, 1);
  report.nativeReference.totalEnergyField = referenceEnergy.path;
  report.nativeReference.totalEnergyEh = referenceEnergy.value;
  report.numericResult = { totalEnergyEh: energy, absoluteDifferenceEh: deltaEh, toleranceEh: energyToleranceEh, converged: true, cycles: human.metrics.find(metric => metric.label === 'Optimization cycles')?.value, outputXyz: human.structure.data, atomCount: xyz.count };
  report.checks.push({ name: 'human-water-geometry-gfn2-energy-matches-native-reference', state: 'passed' });

  const scripted = await page.evaluate(async value => window.runOccGFN2(value), input);
  const scriptedEnergy = scripted.metrics.find(metric => metric.label === 'GFN2-xTB total energy')?.value;
  assert.ok(Number.isFinite(scriptedEnergy));
  assert.ok(Math.abs(scriptedEnergy - energy) <= 1e-7, 'human and script JSON inputs must produce the same water energy');
  assert.equal(scripted.structure?.data, human.structure.data, 'human and script JSON inputs must produce the same optimized XYZ');
  report.checks.push({ name: 'script-json-water-result-matches-human-ui', state: 'passed' });
  assert.deepEqual(report.browserErrors, [], 'browser reported JS or console errors');
  assert.deepEqual(report.externalRequests, [], 'the calculation attempted an external network request');
  assert.ok(report.assetChecks.some(item => item.status === 200 && item.url.endsWith('.wasm')), 'browser must load the pinned OCC WebAssembly asset');
  assert.ok(report.assetChecks.some(item => item.status === 200 && item.url.endsWith('.data')), 'browser must load the pinned OCC data asset');
  report.checks.push({ name: 'pinned-wasm-data-load-without-external-requests', state: 'passed' });
  report.engineAssets = { expectedWasmSha256: descriptor.enginePayload.wasmSha256, expectedDataSha256: descriptor.enginePayload.dataSha256, ...inspectInstalledEngineAssets(descriptor) };
  report.candidateLock = { sha256: digest(lockBytes), packageCount: inspected.packageCount };
}

function inspectInstalledEngineAssets(descriptor) {
  const occ = path.join(isolated, 'node_modules', 'xtb-wasm', 'node_modules', '@peterspackman', 'occjs');
  const wasmPath = path.join(occ, 'dist', 'occjs.wasm');
  const dataPath = path.join(occ, 'dist', 'occjs.data');
  const licensePath = path.join(occ, 'LICENSE');
  const xtbLicensePath = path.join(isolated, 'node_modules', 'xtb-wasm', 'LICENSE');
  const oclPackagePath = path.join(isolated, 'node_modules', 'openchemlib', 'package.json');
  for (const filename of [wasmPath, dataPath, licensePath]) {
    const stat = lstatSync(filename);
    assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1);
  }
  for (const filename of [xtbLicensePath, oclPackagePath]) {
    const stat = lstatSync(filename);
    assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1);
  }
  const wasm = readFileSync(wasmPath), data = readFileSync(dataPath), license = readFileSync(licensePath), xtbLicense = readFileSync(xtbLicensePath);
  const oclPackage = json(oclPackagePath);
  assert.equal(digest(wasm), descriptor.enginePayload.wasmSha256);
  assert.equal(digest(data), descriptor.enginePayload.dataSha256);
  assert.equal(digest(license), descriptor.enginePayload.nestedLicenseSha256);
  assert.equal(digest(xtbLicense), descriptor.engine.licenseSha256);
  assert.equal(oclPackage.version, descriptor.peerDependency.version);
  assert.equal(oclPackage.license, descriptor.peerDependency.license);
  assert.equal(wasm.length, 21300977);
  assert.equal(data.length, 8724603);
  return { wasmBytes: wasm.length, wasmSha256: digest(wasm), dataBytes: data.length, dataSha256: digest(data), nestedLicenseSha256: digest(license), xtbLicenseSha256: digest(xtbLicense), openchemlibLicense: oclPackage.license };
}

async function main() {
  let report;
  try {
    const npmVersionText = validateHostedIdentity();
    const descriptor = json(descriptorPath);
    const inspection = json(inspectionPath);
    const manifestBytes = readFileSync(path.join(isolated, 'package.json'));
    assert.equal(digest(manifestBytes), 'a43421365b0b9b98c9beef855860fae05f7fbf36094b5fe128938b55ee0688d0', 'isolated manifest differs from approved lock proposal');
    const lockPath = path.join(isolated, 'package-lock.json');
    const lockBytes = readFileSync(lockPath);
    assert.equal(digest(lockBytes), descriptor.approvedLock.sha256, 'committed isolated lock differs from adopted candidate');
    const lock = JSON.parse(lockBytes.toString('utf8'));
    const lockSummary = inspectAdoptedLock(lock, descriptor);
    const rootManifestHash = digest(readFileSync(path.join(root, 'package.json')));
    const rootLockHash = digest(readFileSync(path.join(root, 'package-lock.json')));
    assert.equal(rootManifestHash, descriptor.unchangedRootPins.manifestSha256, 'root package manifest changed since approved baseline');
    assert.equal(rootLockHash, descriptor.unchangedRootPins.lockSha256, 'root package lock changed since approved baseline');
    report = makeReport(descriptor, lockSummary);
    report.toolchain = { node: process.version, npm: npmVersionText };
    report.manifestSha256 = digest(manifestBytes);
    report.lockSha256 = digest(lockBytes);
    report.unchangedRootPins = { manifestSha256: rootManifestHash, lockSha256: rootLockHash };
    report.inspectionSource = { package: inspection.package, version: inspection.version, integrity: inspection.integrity, sourceCommit: 'eb64b98839b86dfea0105f3ee842174c280b3628', runId: '47548282757' };
    if (process.argv.includes('--preflight')) {
      report.state = 'preflight-passed; no packages acquired and no candidate code executed';
      writeReport(report);
      return;
    }
    assert.equal(process.argv.includes('--browser'), true, 'select --preflight or --browser');
    const npmDir = path.join(isolated, 'node_modules');
    assert.ok(existsSync(npmDir), 'isolated npm ci must complete before browser checking');
    const dist = path.join(isolated, 'dist');
    assert.ok(existsSync(path.join(dist, 'index.html')), 'Vite build must produce the isolated pilot page');
    report.engineAssets = { expectedWasmSha256: descriptor.enginePayload.wasmSha256, expectedDataSha256: descriptor.enginePayload.dataSha256, ...inspectInstalledEngineAssets(descriptor) };
    report.state = 'running';
    writeReport(report);
    await runBrowser(report, descriptor, lockSummary, lockBytes);
    assert.equal(digest(readFileSync(path.join(root, 'package.json'))), descriptor.unchangedRootPins.manifestSha256);
    assert.equal(digest(readFileSync(path.join(root, 'package-lock.json'))), descriptor.unchangedRootPins.lockSha256);
    report.state = 'passed';
  } catch (error) {
    if (!report) report = { schema: 1, kind: 'occ-gfn2-browser-runtime-check', state: 'failed', sourceRepository: process.env.GITHUB_REPOSITORY ?? null, sourceCommit: process.env.GITHUB_SHA ?? null, workflowRunId: process.env.GITHUB_RUN_ID ?? null, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null, checks: [] };
    report.state = 'failed';
    report.failure = { name: error instanceof Error ? error.name : 'Error', message: (error instanceof Error ? error.message : String(error)).slice(0, 1500) };
    process.exitCode = 1;
  } finally {
    try { await browser?.close(); } catch {}
    try { if (server) await new Promise(resolve => server.close(resolve)); } catch {}
    if (report) writeReport(report);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
