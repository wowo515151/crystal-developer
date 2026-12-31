import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { createBrowserResourceDiagnostics } from './browser-resource-diagnostics.mjs';
import { isPublicProfileVerification, isPublicPagesProfileCheck } from './public-profile-verification-identity.mjs';
import { inflateSync } from 'node:zlib';
import { controlledCheckLocation } from './controlled-check-location.mjs';
import { withPendingLookup, requireCancelledSearch } from './controlled-cancellation.mjs';

assertHostedEnvironment();
const verificationScope = process.env.DATAVIEWER_VERIFY_SCOPE ?? 'live';
assert.ok(['live', 'controlled-static'].includes(verificationScope), 'DATAVIEWER_VERIFY_SCOPE must be exactly live or controlled-static');
const publicControlled = verificationScope === 'controlled-static' && process.env.DATAVIEWER_PUBLIC_RIGHTS_PROFILE !== undefined;
if (publicControlled) {
  assert.equal(process.env.DATAVIEWER_PUBLIC_RIGHTS_PROFILE, 'al-only-v1');
  assert.ok(isPublicProfileVerification(process.env) || isPublicPagesProfileCheck(process.env), 'exact hosted public profile identity required');
  assert.ok(!process.env.PAGES_URL, 'public controlled-static qualification is packaged-site only');
}
const { chromium } = await import('playwright');

function pngPixels(buffer) {
  assert.equal(buffer.toString('ascii', 1, 4), 'PNG', 'expected a PNG screenshot');
  let offset = 8, width = 0, height = 0, bitDepth = 0, colorType = 0;
  const chunks = [];
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset); const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length); offset += length + 12;
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); bitDepth = data[8]; colorType = data[9]; }
    if (type === 'IDAT') chunks.push(data);
    if (type === 'IEND') break;
  }
  assert.equal(bitDepth, 8, 'PNG screenshot must use 8 bit channels');
  assert.ok(colorType === 2 || colorType === 6, 'PNG screenshot must use RGB or RGBA channels');
  const channels = colorType === 6 ? 4 : 3, stride = width * channels;
  const raw = inflateSync(Buffer.concat(chunks));
  const pixels = Buffer.alloc(height * stride);
  let source = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[source++]; const row = pixels.subarray(y * stride, (y + 1) * stride);
    const prior = y ? pixels.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x++) {
      const value = raw[source++], left = x >= channels ? row[x - channels] : 0, above = prior ? prior[x] : 0;
      const upperLeft = prior && x >= channels ? prior[x - channels] : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = above;
      else if (filter === 3) predictor = Math.floor((left + above) / 2);
      else if (filter === 4) {
        const p = left + above - upperLeft, pa = Math.abs(p - left), pb = Math.abs(p - above), pc = Math.abs(p - upperLeft);
        predictor = pa <= pb && pa <= pc ? left : pb <= pc ? above : upperLeft;
      } else assert.equal(filter, 0, 'unsupported PNG filter');
      row[x] = (value + predictor) & 255;
    }
  }
  return { width, height, channels, pixels };
}
function inspectRenderedModel(bitmap) {
  const colors = new Set(); let brightPixels = 0;
  const left = Math.floor(bitmap.width * 0.25), right = Math.ceil(bitmap.width * 0.75);
  const top = Math.floor(bitmap.height * 0.25), bottom = Math.ceil(bitmap.height * 0.75);
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
    const i = (y * bitmap.width + x) * bitmap.channels;
    const rgb = [bitmap.pixels[i], bitmap.pixels[i + 1], bitmap.pixels[i + 2]];
    if (Math.max(...rgb) > 130) { brightPixels++; colors.add(rgb.join(',')); }
  }
  assert.ok(brightPixels > 10 && colors.size >= 5, 'center of the structure canvas must show multiple rendered model colors, not only the background');
  return { brightPixels, distinctBrightColors: colors.size };
}

const output = path.resolve(verificationScope === 'controlled-static'
  ? 'dataviewer-evidence/report-controlled-static.json' : 'dataviewer-evidence/report.json');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const targetRoot = path.resolve('dist');
const baseUrl = process.env.PAGES_URL;
const expectedCommit = process.env.EXPECTED_SOURCE_COMMIT;
const expectedReleaseSha = process.env.EXPECTED_SITE_RELEASE_SHA256;
const expectedInventorySha = process.env.EXPECTED_SITE_INVENTORY_SHA256;
const checks = [];
let server;
let localBase;
if (!baseUrl) {
  server = createServer((req, res) => {
    let requestPath;
    try { requestPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { res.writeHead(400).end(); return; }
    const normalized = path.posix.normalize(requestPath.replace(/^\/+/, ''));
    const baseRelative = normalized.startsWith('crystal-developer/') ? normalized.slice('crystal-developer/'.length) : normalized;
    const relative = baseRelative.endsWith('/') ? baseRelative + 'index.html' : baseRelative;
    if (relative.startsWith('..') || relative.includes('\\')) { res.writeHead(400).end(); return; }
    const filename = path.resolve(targetRoot, relative || 'index.html');
    if (!filename.startsWith(targetRoot + path.sep) && filename !== path.join(targetRoot, 'index.html')) { res.writeHead(403).end(); return; }
    try {
      if (!statSync(filename).isFile()) throw new Error('not a file');
      const ext = path.extname(filename);
      const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.xyz': 'text/plain', '.wasm': 'application/wasm', '.txt': 'text/plain' };
      res.writeHead(200, { 'content-type': (types[ext] ?? 'application/octet-stream') + '; charset=utf-8', 'cache-control': 'no-store' });
      res.end(readFileSync(filename));
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  localBase = `http://127.0.0.1:${server.address().port}/crystal-developer/`;
} else {
  assert.equal(new URL(baseUrl).origin, 'https://wowo515151.github.io', 'verification must use the fixed public Pages origin');
  assert.equal(new URL(baseUrl).pathname.replace(/\/$/, ''), '/crystal-developer', 'verification must use the fixed Pages path');
}

const evidence = { schema: 1, state: 'running', verificationScope, url: baseUrl ?? localBase, expectedCommit: expectedCommit ?? null,
  checks, liveSources: [], pagesGetRetries: [], pagesGetRetryOverflow: 0, startedAt: new Date().toISOString(), limitations: verificationScope === 'controlled-static'
    ? ['This scoped run checks source/artifact bytes, local UI/workbench behavior, and controlled fixtures; it does not measure live provider availability.',
      'A successful record load demonstrates UI retrieval/rendering only, not independent scientific validation.']
    : ['Public source availability is measured from this hosted browser run; a provider outage is reported separately from application defects.',
      'A successful record load demonstrates retrieval and rendering, not independent scientific validation.'] };
const save = async () => {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  mkdirSync(path.dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify(evidence, null, 2) + '\n');
};
function retryDelayMs(header) {
  if (header == null || header.trim() === '') return 1000;
  const value = header.trim();
  if (/^\d{1,6}$/u.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  return null;
}
function recordPagesRetry(item) {
  if (evidence.pagesGetRetries.length < 64) evidence.pagesGetRetries.push(item);
  else evidence.pagesGetRetryOverflow++;
}
async function fetchBytes(url, maxBytes = 1024 * 1024) {
  const target = new URL(url);
  const isOwnPagesGet = Boolean(baseUrl) && target.origin === 'https://wowo515151.github.io'
    && (target.pathname === '/crystal-developer' || target.pathname.startsWith('/crystal-developer/'));
  let response = await fetch(target, { signal: AbortSignal.timeout(15_000), redirect: 'error' });
  if (isOwnPagesGet && [502, 503, 504].includes(response.status)) {
    const retryAfter = response.headers.get('retry-after');
    const waitMs = retryDelayMs(retryAfter);
    const retryEvidence = { path: target.pathname, firstStatus: response.status, retryAfter,
      waitMs, retried: false, retryStatus: null };
    recordPagesRetry(retryEvidence); await save();
    if (waitMs == null || waitMs > 5000) {
      throw new Error(`Published Pages GET returned ${response.status}; Retry-After ${retryAfter ?? '(invalid)'} exceeds the 5 second recovery bound. Rerun the read-only deployed check after the origin recovers.`);
    }
    retryEvidence.retried = true; await save();
    if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, waitMs));
    response = await fetch(target, { signal: AbortSignal.timeout(15_000), redirect: 'error' });
    retryEvidence.retryStatus = response.status; await save();
  }
  if (!response.ok) return { response, bytes: null };
  const claimed = Number(response.headers.get('content-length') ?? 0);
  assert.ok(!claimed || claimed <= maxBytes, 'server response content-length exceeds bounded verification size');
  const reader = response.body.getReader(), pieces = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxBytes) { await reader.cancel(); assert.fail('server response exceeds bounded verification size'); }
    pieces.push(Buffer.from(value));
  }
  return { response, bytes: Buffer.concat(pieces, length) };
}
let browser;
let resourceDiagnostics;
try {
  if (publicControlled) {
    const { response, bytes } = await fetchBytes(new URL('site-release.json', localBase), 2 * 1024 * 1024);
    assert.equal(response.status, 200);
    const release = JSON.parse(bytes.toString('utf8'));
    assert.equal(release.source?.commit, expectedCommit);
    assert.equal(release.orbitalLibrary?.datasetCount, 101);
    assert.equal(release.orbitalLibrary?.fieldCount, 9338);
    evidence.publicProfile = { profile: 'al-only-v1', source: expectedCommit, releaseSHA256: sha256(bytes),
      datasets: 101, fields: 9338 };
    checks.push({ name: 'public-controlled-static-release-identity', state: 'passed', ...evidence.publicProfile });
  }
  if (baseUrl) {
    const { response, bytes: manifestBytes } = await fetchBytes(new URL('site-release.json', baseUrl));
    assert.equal(response.status, 200, 'deployed site-release.json must be available');
    if (expectedReleaseSha) assert.equal(sha256(manifestBytes), expectedReleaseSha, 'deployed site-release digest differs from built artifact');
    const manifest = JSON.parse(manifestBytes.toString('utf8'));
    if (expectedCommit) assert.equal(manifest.source.commit, expectedCommit, 'deployed site release is not bound to this workflow SHA');
    const { response: inventoryResponse, bytes: inventoryBytes } = await fetchBytes(new URL('site-inventory.json', baseUrl), 32 * 1024 * 1024);
    assert.equal(inventoryResponse.status, 200, 'final site inventory must be deployed');
    if (expectedInventorySha) assert.equal(sha256(inventoryBytes), expectedInventorySha, 'deployed final-site inventory digest differs from built artifact');
    const inventory = JSON.parse(inventoryBytes.toString('utf8'));
    assert.ok(Array.isArray(inventory.files) && inventory.files.length > 0 && inventory.files.length <= 10_000, 'published inventory file count is bounded');
    const seenPaths = new Set(); let totalBytes = 0;
    for (const file of inventory.files) {
      assert.match(file.path, /^(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+$/);
      assert.ok(!file.path.split('/').some(part => part === '.' || part === '..') && !seenPaths.has(file.path), 'unsafe or duplicate inventory path');
      assert.ok(Number.isSafeInteger(file.bytes) && file.bytes >= 0 && file.bytes <= 100 * 1024 * 1024);
      assert.match(file.sha256, /^[a-f0-9]{64}$/);
      seenPaths.add(file.path); totalBytes += file.bytes;
    }
    assert.ok(totalBytes <= 250 * 1024 * 1024, 'published inventory total size exceeds the site limit');
    const mismatches = [];
    for (let i = 0; i < inventory.files.length; i += 4) {
      const batch = inventory.files.slice(i, i + 4);
      const outcomes = await Promise.all(batch.map(async file => {
        const result = await fetchBytes(new URL(file.path.split('/').map(encodeURIComponent).join('/'), baseUrl), file.bytes + 1);
        if (!result.response.ok) return { path: file.path, status: result.response.status };
        if (result.bytes.length !== file.bytes || sha256(result.bytes) !== file.sha256) return { path: file.path, bytes: result.bytes.length, sha256: sha256(result.bytes) };
        return null;
      }));
      mismatches.push(...outcomes.filter(Boolean));
    }
    assert.deepEqual(mismatches, [], 'published file bytes differ from final-site inventory');
    evidence.siteRelease = { sha256: sha256(manifestBytes), sourceCommit: manifest.source.commit,
      fileCount: inventory.files.length, inventorySha256: sha256(inventoryBytes), mismatches };
    checks.push({ name: 'published-site-sha-and-every-inventoried-file', state: 'passed' });
  }
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const pageErrors = [], consoleErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 240)); });
  const rootUrl = baseUrl ?? localBase;
  resourceDiagnostics = createBrowserResourceDiagnostics({ baseUrl: rootUrl, maxSamplesPerKind: 16 });
  const desktopDiagnostics = resourceDiagnostics.attachPage(page);
  desktopDiagnostics.setPhase('portal');
  await page.goto(rootUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  desktopDiagnostics.setPhase('desktop');
  await page.getByRole('link', { name: /open dataviewer/i }).click();
  await page.waitForURL(/\/dataviewer\//, { timeout: 10_000 });
  await page.locator('#atom-count').waitFor({ state: 'visible', timeout: 20_000 });
  await page.waitForFunction(() => Number(document.querySelector('#atom-count')?.textContent ?? 0) > 0, null, { timeout: 20_000 });
  await page.locator('#source-list [data-source-id="pubchem"]').waitFor({ state: 'visible', timeout: 20_000 });
  const sourceListGeometry = await page.locator('#source-list').evaluate(list => ({ clientWidth: list.clientWidth, scrollWidth: list.scrollWidth }));
  assert.ok(sourceListGeometry.scrollWidth <= sourceListGeometry.clientWidth, 'source list must keep source names and access badges inside its width');
  assert.equal(await page.locator('#source-link').isVisible(), false, 'demonstration without a source URL must not show a source-record link');
  evidence.sourceList = sourceListGeometry;
  checks.push({ name: 'source-list-contained-and-demonstration-source-link-hidden', state: 'passed' });
  const canvas = page.locator('#viewer-host canvas').first();
  const canvasBox = await canvas.boundingBox();
  assert.ok(canvasBox && canvasBox.width >= 100 && canvasBox.height >= 100, '3D model canvas must be mounted and sized');
  const screenshot = await canvas.screenshot();
  const bitmap = pngPixels(screenshot);
  const renderedPixels = inspectRenderedModel(bitmap);
  evidence.model = { atomCount: Number(await page.locator('#atom-count').innerText()), width: bitmap.width, height: bitmap.height,
    ...renderedPixels };
  checks.push({ name: 'portal-data-viewer-water-fixture-and-rendered-pixels', state: 'passed' });

  for (const representation of ['sphere', 'cartoon', 'stick']) {
    const button = page.locator(`[data-representation="${representation}"]`);
    await button.click();
    await assert.doesNotReject(async () => assert.equal(await button.getAttribute('aria-pressed'), 'true'));
  }
  await page.locator('#reset-button').click();
  const sourceButton = page.locator('[data-source-id="pubchem"]');
  await sourceButton.click();
  assert.equal(await sourceButton.getAttribute('aria-pressed'), 'true', 'source selection should be exposed accessibly');
  if (verificationScope === 'controlled-static') {
    await withPendingLookup(page, async waitForLookup => {
      const search = await page.evaluateHandle(() => ({ settled: window.__dataViewer.search('controlled-cancel-fixture') }));
      try {
        await waitForLookup();
        await page.locator('#cancel-search').click({ timeout: 5_000 });
        await requireCancelledSearch(search);
        assert.equal(await page.locator('#result-list .result-card').count(), 0);
      } finally {
        await search.dispose();
      }
    });
  } else {
    await page.evaluate(() => { void window.__dataViewer.search('bounded cancellation test'); });
    await page.waitForFunction(() => document.querySelector('#viewer-host')?.dataset.status === 'searching', null, { timeout: 5_000 });
    await page.evaluate(() => window.__dataViewer.cancelSearch());
  }
  await page.waitForFunction(() => !document.querySelector('#cancel-search') || document.querySelector('#cancel-search').hidden, null, { timeout: 5_000 });
  assert.equal(await page.locator('#search-status').innerText(), 'Search cancelled. No results from this search are shown.', 'cancel action must expose its settled state and clarify that partial results are not shown');
  await page.locator('#import-button').click();
  await page.locator('#file-input').setInputFiles({ name: 'hosted-check.xyz', mimeType: 'text/plain', buffer: Buffer.from('2\nhosted file import fixture\nC 0 0 0\nO 1.2 0 0\n') });
  await page.waitForFunction(() => Number(document.querySelector('#atom-count')?.textContent ?? 0) === 2, null, { timeout: 10_000 });
  await page.locator('#file-input').setInputFiles({ name: 'bad.xyz', mimeType: 'text/plain', buffer: Buffer.from('bad file') });
  await page.waitForFunction(() => document.querySelector('#search-status')?.classList.contains('is-error'), null, { timeout: 5_000 });
  await page.waitForFunction(() => /File could not be rendered/u.test(document.querySelector('#search-status')?.textContent ?? ''), null, { timeout: 5_000 });
  assert.equal((await page.evaluate(() => window.__dataViewer.getState())).atomCount, 2, 'malformed import must preserve the last valid model');
  const mobile = await browser.newPage({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 1 });
  const mobileDiagnostics = resourceDiagnostics.attachPage(mobile);
  mobileDiagnostics.setPhase('mobile');
  await mobile.goto(new URL('dataviewer/', rootUrl).href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await mobile.locator('#viewer-host canvas').waitFor({ state: 'visible', timeout: 20_000 });
  await mobile.locator('#source-list [data-source-id="pubchem"]').waitFor({ state: 'visible', timeout: 20_000 });
  const mobileSources = await mobile.locator('#source-list').evaluate(list => ({ clientWidth: list.clientWidth, scrollWidth: list.scrollWidth }));
  evidence.mobileSourceList = mobileSources;
  assert.ok(mobileSources.scrollWidth <= mobileSources.clientWidth, 'phone source list must not scroll horizontally');
  const mobileGeometry = await mobile.evaluate(() => {
    const viewport = { innerWidth: window.innerWidth, clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth, bodyClientWidth: document.body.clientWidth,
      bodyScrollWidth: document.body.scrollWidth };
    const offenders = [...document.querySelectorAll('body *')].flatMap(element => {
      const rect = element.getBoundingClientRect(), style = getComputedStyle(element);
      const visible = rect.width > 0 && rect.height > 0 && style.display !== 'none'
        && style.visibility !== 'hidden' && Number(style.opacity) > 0;
      if (!visible || (rect.left >= -1 && rect.right <= window.innerWidth + 1)) return [];
      return [{ tag: element.tagName.toLowerCase(), id: element.id || null, className: String(element.className?.baseVal ?? element.className ?? '').slice(0, 160),
        rect: { left: Math.round(rect.left * 100) / 100, right: Math.round(rect.right * 100) / 100,
          width: Math.round(rect.width * 100) / 100, height: Math.round(rect.height * 100) / 100 },
        style: { display: style.display, width: style.width, minWidth: style.minWidth,
          whiteSpace: style.whiteSpace, overflow: style.overflow, overflowX: style.overflowX } }];
    }).sort((a, b) => b.rect.right - a.rect.right).slice(0, 20);
    return { viewport, offenders };
  });
  evidence.mobileLayout = mobileGeometry;
  const overflow = mobileGeometry.viewport.scrollWidth > mobileGeometry.viewport.innerWidth;
  if (overflow) await save();
  assert.equal(overflow, false, '375px layout must not have horizontal page overflow');
  checks.push({ name: 'representations-reset-valid-and-invalid-file-import-mobile-layout', state: 'passed', width: 375 });

  if (verificationScope === 'live') {
  // Exercise the shipped browser clients from the real same-origin page. No
  // network interception or mocked provider responses are installed.
  const dedicatedSourceChecks = {
    'nomad-electronic': { suite: 'scripts/check-lattice-electronic.mjs', checks: ['nomad-live-bands-dos-numeric-series-units-and-interactive-3d-rotation'] },
    'materials-cloud-electron-density': { suite: 'scripts/check-lattice-electronic.mjs', checks: ['materials-cloud-retrieved-al-density-attribution-geometry-render-and-unrelated-structure-clear'] },
    'archived-orbital-fields': { suite: 'scripts/check-lattice-electronic.mjs', checks: ['search-discovered-archived-water-homo-hash-locked-signed-volume-and-display-controls'] },
    'materials-cloud-nio-spin-projectors': { suite: 'scripts/check-lattice-electronic.mjs', checks: ['search-discovered-nio-projector-units-and-live-affine-oblique-grid-rendering'] },
    'nomad-molecular-levels': { suite: 'scripts/check-nomad-molecular-levels.mjs', checks: ['search-discovered-molecular-energy-level-arrays-bound-to-geometry-and-visible-level-plot'] },
  };
  desktopDiagnostics.setPhase('live-sources');
  const live = await page.evaluate(async dedicatedChecks => {
    const api = await import(new URL('clients/index.mjs', location.href));
    const availableSources = api.sources.filter(source => source.supported && source.available !== false);
    const structureSources = availableSources.filter(source => Array.isArray(source.capabilities) && source.capabilities.includes('structure'));
    const dedicatedSources = availableSources.filter(source => !Array.isArray(source.capabilities) || !source.capabilities.includes('structure'))
      .map(source => ({ source: source.id, state: 'not-applicable-to-generic-structure-smoke',
        reason: 'This client returns source-bound electronic arrays or scalar fields, not a searchable structure result.',
        dedicatedSuite: dedicatedChecks[source.id]?.suite ?? null, checks: dedicatedChecks[source.id]?.checks ?? [] }));
    const cases = structureSources.map(source => ({ source: source.id,
      query: source.id === 'pubchem' ? 'aspirin' : source.id === 'rcsb-pdb' ? '1CRN' : source.id === 'cod' ? '9008565' : 'Si',
      expectedFamily: source.family }));
    const runCase = async item => {
      const started = performance.now();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 18_000);
      try {
        const client = api.sourceClients?.[item.source] ?? api.optimadeClients[item.source] ?? (item.source === 'rcsb-pdb' ? api.rcsb : api[item.source]);
        const results = await client.search(item.query, { signal: controller.signal });
        if (!results.length) return { ...item, state: 'no-result', durationMs: Math.round(performance.now() - started) };
        const record = await api.loadStructure(item.source, results[0].id, { signal: controller.signal });
        if (!record.data || !record.data.trim()) throw new Error('empty structure payload');
        return { ...item, state: 'loaded', record, durationMs: Math.round(performance.now() - started), sourceUrl: record.sourceUrl };
      } catch (error) {
        const message = String(error?.message ?? error);
        const dispatcherBug = error?.name === 'TypeError' && /Cannot read properties of undefined.*(?:search|load)/iu.test(message);
        return { ...item, state: controller.signal.aborted ? 'timeout' : dispatcherBug ? 'client-error' : error instanceof TypeError ? 'network-error' : 'unavailable', error: message.slice(0, 240),
          durationMs: Math.round(performance.now() - started) };
      } finally { clearTimeout(timeout); }
    };
    const output = new Array(cases.length); let next = 0;
    await Promise.all(Array.from({ length: 3 }, async () => {
      while (next < cases.length) { const index = next++; output[index] = await runCase(cases[index]); }
    }));
    const molecularRenders = [];
    for (const candidate of output.filter(item => item.state === 'loaded' && ['pubchem', 'rcsb-pdb'].includes(item.source))) {
      await window.__dataViewer.loadRecord(candidate.record);
      const state = window.__dataViewer.getState();
      if (state.status !== 'rendered' || state.atomCount <= 0) throw new Error('Retrieved molecular structure did not render');
      molecularRenders.push({ source: candidate.source, format: candidate.record.format, atomCount: state.atomCount });
    }
    let rendered = null; const renderAttempts = [];
    for (const candidate of output.filter(item => item.state === 'loaded'
      && (item.expectedFamily === 'crystal' || item.expectedFamily === 'computed materials'))) {
      try {
        await window.__dataViewer.loadRecord(candidate.record);
        const state = window.__dataViewer.getState();
        if (state.status === 'rendered' && state.atomCount > 0) { rendered = { source: candidate.source, family: candidate.expectedFamily, state }; break; }
        renderAttempts.push({ source: candidate.source, state: state.status, error: 'renderer did not reach a nonempty rendered state' });
      } catch (error) {
        renderAttempts.push({ source: candidate.source, error: String(error?.message ?? error).slice(0, 240) });
      }
      await window.__dataViewer.loadLocalFixture();
    }
    return { output: output.map(({ record, ...item }) => item), rendered, renderAttempts, molecularRenders, dedicatedSources };
  }, dedicatedSourceChecks);
  evidence.liveSources = live.output;
  desktopDiagnostics.setPhase('desktop');
  evidence.molecularRenders = live.molecularRenders;
  evidence.nonStructureSourceCoverage = live.dedicatedSources;
  assert.deepEqual(live.output.filter(item => item.state === 'client-error'), [], 'source dispatcher/client contract errors must not be recorded as provider outages');
  assert.deepEqual(live.dedicatedSources.map(item => item.source).sort(), Object.keys(dedicatedSourceChecks).sort(),
    'every available non-structure source must be explicitly assigned to the dedicated electronic/volume UI verifier');
  assert.ok(live.dedicatedSources.every(item => ['scripts/check-lattice-electronic.mjs', 'scripts/check-nomad-molecular-levels.mjs'].includes(item.dedicatedSuite) && item.checks.length > 0),
    'non-structure smoke exclusions must cite actual dedicated UI checks');
  const successfulFamilies = new Set(live.output.filter(item => item.state === 'loaded').map(item => item.expectedFamily));
  assert.ok(successfulFamilies.size >= 2, 'at least two independent live source families must return and load a real structure');
  evidence.liveRenderAttempts = live.renderAttempts;
  assert.ok(live.rendered, 'a real crystal/material record must be loaded into the DataViewer renderer');
  const renderedState = await page.evaluate(() => window.__dataViewer.getState());
  assert.ok(renderedState.atomCount > 0, 'live record rendering must expose a nonzero atom count');
  assert.equal(renderedState.status, 'rendered');
  assert.ok(live.rendered.family === 'crystal' || live.rendered.family === 'computed materials');
  const liveCanvas = await page.locator('#viewer-host canvas').first().screenshot();
  const livePixels = inspectRenderedModel(pngPixels(liveCanvas));
  evidence.liveRender = { sourceName: renderedState.sourceName, atomCount: renderedState.atomCount, ...livePixels };
  if (await page.locator('#cell-toggle').isEnabled()) {
    const cellLabel = page.locator('label.cell-toggle:not(.supercell-toggle)');
    if (await page.locator('#cell-toggle').isChecked()) await cellLabel.click();
    assert.equal(await page.locator('#cell-toggle').isChecked(), false);
    await cellLabel.click();
    assert.equal(await page.locator('#cell-toggle').evaluate(input => input.checked), true);
    assert.equal((await page.evaluate(() => window.__dataViewer.getState())).atomCount, renderedState.atomCount);
    await cellLabel.click();
    assert.equal(await page.locator('#cell-toggle').evaluate(input => input.checked), false);
    checks.push({ name: 'live-crystal-unit-cell-display-preserves-atom-count', state: 'passed' });
  }
  checks.push({ name: 'all-live-source-clients-and-real-record-rendered', state: 'passed', successfulFamilies: [...successfulFamilies] });
  } else {
    const packagedRequiredCaseIds = [
      'source-list-contained-and-demonstration-source-link-hidden',
      'portal-data-viewer-water-fixture-and-rendered-pixels',
      'representations-reset-valid-and-invalid-file-import-mobile-layout',
      'workbench-route-and-no-uncaught-page-errors',
    ];
    if (publicControlled) packagedRequiredCaseIds.push('public-controlled-static-release-identity');
    const publishedOnlyRequiredCaseIds = ['published-site-sha-and-every-inventoried-file'];
    evidence.profilePhase = baseUrl ? 'published' : 'packaged';
    evidence.requiredCaseIds = baseUrl
      ? [...packagedRequiredCaseIds, ...publishedOnlyRequiredCaseIds]
      : packagedRequiredCaseIds;
    evidence.phaseConditionalCaseIds = baseUrl ? [] : publishedOnlyRequiredCaseIds;
    evidence.deferredCaseIds = [
      'all-live-source-clients-and-real-record-rendered',
      'live-crystal-unit-cell-display-preserves-atom-count',
    ];
    evidence.deferredCaseGroups = [
      'Unmocked multi-source client searches, two successful source families, and real crystal rendering',
      'The full source matrix and source-specific integration assertions from the existing live block',
    ];
  }

  desktopDiagnostics.setPhase('portal');
  await page.goto(rootUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  desktopDiagnostics.setPhase('workbench');
  await page.getByRole('link', { name: /open workbench/i }).click();
  await page.waitForURL(/workbench\.html/, { timeout: 15_000 });
  if (!baseUrl) await page.goto(`${new URL('workbench.html', rootUrl).href}?profile=r0`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.waitForFunction(() => window.crystalWorkbench?.snapshot.ready === true, null, { timeout: 90_000 });
  assert.deepEqual(pageErrors, [], 'DataViewer browser must not emit uncaught page errors');
  evidence.consoleErrors = consoleErrors.slice(0, 30);
  checks.push({ name: 'workbench-route-and-no-uncaught-page-errors', state: 'passed', consoleErrors: consoleErrors.length });
  if (verificationScope === 'controlled-static') {
    evidence.observedRequiredCaseIds = checks.map(item => item.name).filter(name => evidence.requiredCaseIds.includes(name));
    assert.deepEqual([...evidence.observedRequiredCaseIds].sort(), [...evidence.requiredCaseIds].sort(),
      'controlled-static profile must complete its exact source-bound, local UI and workbench cases');
    checks.push({ name: 'controlled-static-prefix-complete-live-source-smoke-deferred', state: 'passed-scoped',
      requiredCaseIds: evidence.requiredCaseIds, observedCaseIds: evidence.observedRequiredCaseIds,
      deferredCaseIds: evidence.deferredCaseIds, deferredCaseGroups: evidence.deferredCaseGroups });
    evidence.verificationCases = { version: 'controlled-static-v1', requiredCaseIds: evidence.requiredCaseIds,
      observedCaseIds: evidence.observedRequiredCaseIds, deferredCaseIds: evidence.deferredCaseIds,
      deferredCaseGroups: evidence.deferredCaseGroups };
  }
  evidence.state = verificationScope === 'controlled-static' ? 'passed-scoped' : 'passed'; evidence.finishedAt = new Date().toISOString();
} catch (error) {
  if (publicControlled) console.error(controlledCheckLocation(error, 'check-dataviewer.mjs'));
  evidence.state = 'failed'; evidence.error = { name: error?.name ?? 'Error', message: String(error?.message ?? error).slice(0, 800) };
  evidence.finishedAt = new Date().toISOString();
  throw error;
} finally {
  if (resourceDiagnostics) evidence.browserResourceDiagnostics = resourceDiagnostics.snapshot();
  await save();
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
console.log(JSON.stringify({ state: evidence.state, checks: checks.length, liveSources: evidence.liveSources.map(item => ({ source: item.source, state: item.state })) }));
