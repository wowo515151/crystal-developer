import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedTrialIdentity } from './webgpu-q-runtime-guards.mjs';
import { ELECTRONIC_ENERGY_PROVENANCE, expectedNuclearRepulsionEh, INVERSE_BOHR_ANGSTROM } from '../solver-pipeline/webgpu-q-runtime/site/result-contract.mjs';

assertHostedTrialIdentity(process.env);
const { chromium } = await import('@playwright/test');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, '.runtime', 'webgpu-q-runtime', 'dist');
const evidenceDir = path.join(root, '.runtime', 'webgpu-q-runtime', 'evidence');
const ref = { totalEnergyEh: -1.116998996754004, totalEnergyToleranceEh: 0.00002, publishedNuclearRepulsionEh: 0.7199689944489797, distanceAngstrom: 0.735 };
const sourceUnitExpectation = {
  inverseBohrAngstrom: INVERSE_BOHR_ANGSTROM,
  nuclearRepulsionEh: expectedNuclearRepulsionEh(ref.distanceAngstrom),
  toleranceEh: 1e-9,
  toleranceRationale: 'predeclared bound covers 2.32e-11 Eh difference from the independent published nuclear reference and float64 conversion rounding'
};
const mime = new Map([['.html', 'text/html'], ['.js', 'text/javascript'], ['.mjs', 'text/javascript'], ['.css', 'text/css'], ['.json', 'application/json'], ['.png', 'image/png'], ['.svg', 'image/svg+xml']]);
let browser;
let page;
let server;
let failurePhase = 'trial-setup';
let checkCode = 'hosted-browser-start';
let lastViewerLayout = null;
let externalRequests = [];
let pageErrors = [];
let cspViolations = [];

function mark(phase, code) { failurePhase = phase; checkCode = code; }

function finite(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${label}_not_finite`);
  return value;
}

function assertResult(result, expectedDistance) {
  if (result?.status !== 'ok' || result.converged !== true) throw new Error('scf_not_converged');
  if (result.method !== 'RHF' || result.basis !== 'STO-3G' || result.charge !== 0 || result.multiplicity !== 1) throw new Error('method_or_state_mismatch');
  if (Math.abs(finite(result.distanceAngstrom, 'distance') - expectedDistance) > 1e-8) throw new Error('geometry_distance_mismatch');
  const total = finite(result.energyEhTotal, 'total_energy');
  const electronic = finite(result.electronicEnergyEh, 'electronic_energy');
  const nuclear = finite(result.nuclearRepulsionEh, 'nuclear_repulsion');
  if (result.electronicEnergyProvenance !== ELECTRONIC_ENERGY_PROVENANCE) throw new Error('electronic_energy_provenance_mismatch');
  if (Math.abs(total - ref.totalEnergyEh) > ref.totalEnergyToleranceEh && expectedDistance === ref.distanceAngstrom) throw new Error('independent_h2_reference_mismatch');
  if (Math.abs(nuclear - sourceUnitExpectation.nuclearRepulsionEh) > sourceUnitExpectation.toleranceEh && expectedDistance === ref.distanceAngstrom) throw new Error('source_unit_nuclear_reference_mismatch');
  if (!Number.isInteger(result.iterations) || result.iterations < 1 || result.iterations > 200) throw new Error('iteration_count_invalid');
  if (!Array.isArray(result.coordinatesAngstrom) || result.coordinatesAngstrom.length !== 2 || result.coordinatesAngstrom.some(atom => atom?.symbol !== 'H' || !Array.isArray(atom.pos) || atom.pos.length !== 3 || atom.pos.some(v => !Number.isFinite(v)))) throw new Error('coordinates_invalid');
  const half = expectedDistance / 2;
  if (Math.abs(result.coordinatesAngstrom[0].pos[0] + half) > 1e-8 || Math.abs(result.coordinatesAngstrom[1].pos[0] - half) > 1e-8 || result.coordinatesAngstrom.some(atom => Math.abs(atom.pos[1]) > 1e-8 || Math.abs(atom.pos[2]) > 1e-8)) throw new Error('render_geometry_not_separated_on_x');
  return { total, electronic, nuclear, iterations: result.iterations };
}

async function assertViewerLayout() {
  const layout = await page.evaluate(() => {
    const panel = document.querySelector('#viewer-panel');
    const viewer = document.querySelector('#viewer');
    const canvas = viewer?.querySelector('canvas');
    if (!panel || !viewer || !canvas) return null;
    const rect = element => {
      const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
      return { left, top, right, bottom, width, height };
    };
    return { panel: rect(panel), viewer: rect(viewer), canvas: rect(canvas) };
  });
  lastViewerLayout = layout;
  if (!layout || layout.panel.width < 250 || layout.viewer.height < 300 || layout.canvas.width < 100 || layout.canvas.height < 100) throw new Error('viewer_surface_missing_or_too_small');
  for (const [name, rect] of [['viewer', layout.viewer], ['canvas', layout.canvas]]) {
    if (rect.left < layout.panel.left - 1 || rect.right > layout.panel.right + 1 || rect.top < layout.panel.top - 1 || rect.bottom > layout.panel.bottom + 1) throw new Error(`${name}_outside_viewer_panel`);
  }
}

async function writeEvidence(payload) {
  await mkdir(evidenceDir, { recursive: true });
  const file = path.join(evidenceDir, 'trial.json');
  const encoded = JSON.stringify(payload, null, 2) + '\n';
  if (Buffer.byteLength(encoded) > 48_000) throw new Error('evidence_size_limit');
  await writeFile(file, encoded, { encoding: 'utf8', flag: 'w' });
}

async function main() {
  mark('server-setup', 'create-local-server');
  await mkdir(evidenceDir, { recursive: true });
  server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const requested = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
      const file = path.resolve(dist, `.${requested}`);
      if (!file.startsWith(`${dist}${path.sep}`)) throw new Error('path');
      const data = await readFile(file);
      res.writeHead(200, {
        'Content-Type': mime.get(path.extname(file)) || 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'"
      });
      res.end(data);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff' });
      res.end('not found');
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('server_address_invalid');
  const origin = `http://127.0.0.1:${address.port}`;
  mark('browser-setup', 'launch-pinned-chrome');
  browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL });
  page = await browser.newPage({ viewport: { width: 1120, height: 800 }, deviceScaleFactor: 1 });
  externalRequests = [];
  pageErrors = [];
  cspViolations = [];
  page.on('request', request => {
    if (new URL(request.url()).origin !== origin) externalRequests.push(new URL(request.url()).protocol);
  });
  page.on('pageerror', error => pageErrors.push(error.name || 'pageerror'));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', event => {
      globalThis.__cspViolations = globalThis.__cspViolations || [];
      globalThis.__cspViolations.push({ directive: event.effectiveDirective, blocked: event.blockedURI.slice(0, 100) });
    });
  });
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  mark('page-load', 'load-local-harness');
  await page.goto(`${origin}/`, { waitUntil: 'networkidle', timeout: 15_000 });
  mark('reference-case', 'click-human-run');
  await page.locator('#run').click();
  mark('reference-case', 'wait-human-result');
  await page.waitForFunction(() => document.querySelector('#status')?.textContent?.startsWith('Completed;'), null, { timeout: 35_000 });
  mark('reference-case', 'validate-reference-result');
  const uiResult = JSON.parse(await page.locator('#output').textContent());
  const referenceMetrics = assertResult(uiResult, 0.735);
  mark('visual-check', 'validate-geometry-label');
  if (!(await page.locator('#geometry-label').textContent()).includes('0.735 Å')) throw new Error('human_geometry_label_missing');
  mark('visual-check', 'validate-renderer-loaded');
  if (!(await page.evaluate(() => Boolean(globalThis.$3Dmol)))) throw new Error('3dmol_not_loaded');
  mark('visual-check', 'validate-viewer-panel-layout');
  await assertViewerLayout();
  mark('visual-check', 'capture-reference-screenshot');
  await page.screenshot({ path: path.join(evidenceDir, 'h2-0735.png'), fullPage: true, animations: 'disabled' });

  mark('changed-case', 'compute-changed-distance');
  const changed = await page.evaluate(async () => {
    const input = globalThis.WebgpuQTrial.requestAtDistance(0.8);
    return await globalThis.WebgpuQTrial.run(input, { timeoutMs: 30_000 });
  });
  mark('changed-case', 'validate-changed-distance');
  const changedMetrics = assertResult(changed, 0.8);
  if (Math.abs(changedMetrics.total - referenceMetrics.total) < 1e-8 && Math.abs(changedMetrics.nuclear - referenceMetrics.nuclear) < 1e-8) throw new Error('changed_geometry_no_numeric_change');
  cspViolations = await page.evaluate(() => globalThis.__cspViolations || []);
  mark('browser-policy', 'validate-csp-and-network');
  if (externalRequests.length || pageErrors.length || cspViolations.length) throw new Error('browser_policy_error');
  mark('success-evidence', 'write-success-json');
  await writeEvidence({
    schema: 'crystaldeveloper.webgpu-q-cpu-trial.v1',
    status: 'passed_private_browser_trial',
    upstream: { repository: 'abgnydn/webgpu-q', release: 'v0.12.0', commit: 'aad6fc7525488242b0665a7e0c5df019a1810b02', tree: '4ed1706d8af12277af211b50732df3f2675ba9a8' },
    path: 'same-origin module worker; sync runRHFSCF direct AO buildG path; RHF/STO-3G; useDF=false; no geometry optimization; supplied coordinates rendered with locally pinned 3Dmol',
    reference: { ...ref, comparison: 'independent Qiskit Nature documentation reference reporting PySCF RHF; not an experimental exact value' },
    sourceUnitExpectation: { ...sourceUnitExpectation, comparison: 'derived before runtime from atoms.ts ANGSTROM_TO_BOHR = 1 / 0.529177210903', deltaFromPublishedNuclearReferenceEh: sourceUnitExpectation.nuclearRepulsionEh - ref.publishedNuclearRepulsionEh },
    electronicEnergyMeaning: 'HFResult.electronicEnergy is returned by upstream source as E_old - Vnn; it is derived and not an independent decomposition proof.',
    cases: [
      { distanceAngstrom: 0.735, ...referenceMetrics, deltaFromReferenceEh: referenceMetrics.total - ref.totalEnergyEh },
      { distanceAngstrom: 0.8, ...changedMetrics }
    ],
    browser: { channel: process.env.BROWSER_CHANNEL, version: browser.version(), externalRequestCount: externalRequests.length, pageErrorCount: pageErrors.length, cspViolationCount: cspViolations.length, rendererLoaded: true },
    evidence: ['h2-0735.png'],
    sourceExecutionOutsideHostedRunner: false
  });
}

try {
  await main();
} catch {
  let failureScreenshot = null;
  if (page && !page.isClosed()) {
    try {
      cspViolations = await page.evaluate(() => (globalThis.__cspViolations || []).slice(0, 8).map(item => ({
        directive: typeof item.directive === 'string' && /^[a-z-]{1,40}$/.test(item.directive) ? item.directive : 'other',
        blocked: ['inline', 'eval'].includes(item.blocked) ? item.blocked : 'url-or-other'
      })));
    } catch {}
    try {
      const image = await page.screenshot({ fullPage: true, animations: 'disabled', timeout: 5000 });
      if (image.length > 0 && image.length <= 8 * 1024 * 1024) {
        const pngPath = path.join(evidenceDir, 'h2-0735-failure.png');
        await writeFile(pngPath, image, { flag: 'w' });
        failureScreenshot = { path: 'h2-0735-failure.png', bytes: image.length, sha256: createHash('sha256').update(image).digest('hex') };
      }
    } catch {}
  }
  await writeEvidence({
    schema: 'crystaldeveloper.webgpu-q-cpu-trial.v1',
    status: 'failed',
    failurePhase,
    checkCode,
    viewerLayout: lastViewerLayout,
    diagnostics: { pageErrorNames: pageErrors.slice(0, 8), cspViolations: cspViolations.slice(0, 8), externalRequestCount: externalRequests.length },
    failureScreenshot,
    noRawException: true
  }).catch(() => {});
  process.exitCode = 1;
} finally {
  await page?.close().catch(() => {});
  await browser?.close().catch(() => {});
  await new Promise(resolve => server?.close(resolve) ?? resolve());
}
