import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync, inflateSync } from 'node:zlib';
import { assertHostedEnvironment } from './acquisition.mjs';

assertHostedEnvironment();
const { chromium } = await import('playwright');

const sha256 = value => createHash('sha256').update(value).digest('hex');
const baseUrl = process.env.PAGES_URL;
const expectedCommit = process.env.EXPECTED_SOURCE_COMMIT;
const expectedRepository = process.env.GITHUB_REPOSITORY;
const expectedRef = process.env.GITHUB_REF;
const expectedRunAttempt = process.env.GITHUB_RUN_ATTEMPT;
const expectedLibrarySha = process.env.EXPECTED_ORBITAL_LIBRARY_SHA256;
const targetRoot = path.resolve('dist');
const evidencePath = path.resolve('dataviewer-evidence/upgrade.json');
const renderImageDirectory = path.resolve('dataviewer-evidence/render-images');
const evidence = { schema: 1, state: 'running', url: baseUrl ?? null, startedAt: new Date().toISOString(), checks: [], sourceSearches: [], orbitalLoads: [], limitations: [
  'Live source searches are observations from this hosted run; provider changes or outages are reported as failures for this verification attempt.',
  'Volumetric integrity and rendering checks validate the packaged calculation outputs and viewer behavior; they are not independent quantum-chemistry validation.'
], renderImages: [] };
let server, browser;
let localBase;
let mainPage, mobilePage;

function save() {
  mkdirSync(path.dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
}

function retainRenderImage(name, bytes) {
  mkdirSync(renderImageDirectory, { recursive: true });
  writeFileSync(path.join(renderImageDirectory, name), bytes);
  evidence.renderImages.push({ name, bytes: bytes.length, sha256: sha256(bytes) });
  save();
}

async function fetchBounded(url, maximumBytes = 32 * 1024 * 1024) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`GET ${new URL(url).pathname}: HTTP ${response.status}`);
  const claimed = Number(response.headers.get('content-length') ?? 0);
  assert.ok(!claimed || claimed <= maximumBytes, 'response content-length exceeds the verifier bound');
  const reader = response.body.getReader(), chunks = [];
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maximumBytes) { await reader.cancel(); assert.fail('response exceeds the verifier byte bound'); }
    chunks.push(Buffer.from(value));
  }
  return { response, bytes: Buffer.concat(chunks, length) };
}

function localServer() {
  assert.ok(existsSync(path.join(targetRoot, 'index.html')), 'packaged dist is required for local hosted-browser verification');
  server = createServer((request, response) => {
    let pathname;
    try { pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname); }
    catch { response.writeHead(400).end(); return; }
    const normalized = path.posix.normalize(pathname.replace(/^\/+/, ''));
    const relative = normalized.startsWith('crystal-developer/') ? normalized.slice('crystal-developer/'.length) : normalized;
    const file = path.resolve(targetRoot, relative.endsWith('/') ? `${relative}index.html` : relative || 'index.html');
    if ((request.method !== 'GET' && request.method !== 'HEAD') || relative.startsWith('..') || relative.includes('\\')
        || !file.startsWith(targetRoot + path.sep)) { response.writeHead(400).end(); return; }
    try {
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('not an ordinary file');
      const content = readFileSync(file);
      const ext = path.extname(file).toLowerCase();
      const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.cube': 'text/plain', '.dx': 'text/plain', '.xyz': 'text/plain', '.wasm': 'application/wasm', '.txt': 'text/plain' };
      response.writeHead(200, { 'content-type': `${types[ext] ?? 'application/octet-stream'}; charset=utf-8`, 'cache-control': 'no-store', 'content-length': content.length });
      if (request.method === 'HEAD') response.end(); else response.end(content);
    } catch { response.writeHead(404).end(); }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    resolve(`http://127.0.0.1:${server.address().port}/crystal-developer/`);
  }));
}

function parseCubeRange(text) {
  const lines = text.replace(/\r\n?/gu, '\n').split('\n');
  assert.ok(lines.length > 7, 'CUBE data is missing its header or samples');
  const atomHeader = lines[2].trim().split(/\s+/u).map(Number);
  const signedAtoms = atomHeader[0];
  assert.ok(Number.isSafeInteger(signedAtoms) && Math.abs(signedAtoms) > 0, 'CUBE atom count is invalid');
  const dimensions = [], axesBohr = [];
  let unit = null;
  for (let axis = 0; axis < 3; axis++) {
    const row = lines[3 + axis].trim().split(/\s+/u).map(Number);
    const count = row[0];
    assert.ok(Number.isSafeInteger(count) && count !== 0 && row.slice(1, 4).every(Number.isFinite), 'CUBE grid header is invalid');
    if (unit !== null) assert.equal(unit, count < 0 ? 'angstrom' : 'bohr', 'CUBE grid axes use mixed units');
    unit = count < 0 ? 'angstrom' : 'bohr';
    dimensions.push(Math.abs(count)); axesBohr.push(row.slice(1, 4).map(value => unit === 'bohr' ? value : value / 0.529177210903));
  }
  const atoms = Math.abs(signedAtoms);
  let valueStart = 6 + atoms;
  let datasets = 1;
  if (signedAtoms < 0) {
    const ids = lines[valueStart]?.trim().split(/\s+/u).map(Number);
    assert.ok(ids && Number.isSafeInteger(ids[0]) && ids[0] >= 1 && ids[0] <= 64 && ids.length >= ids[0] + 1, 'multi-orbital CUBE ID line is invalid');
    datasets = ids[0]; valueStart++;
  }
  const values = lines.slice(valueStart).join(' ').trim().split(/\s+/u).filter(Boolean);
  const voxelCount = dimensions.reduce((a, b) => a * b, 1);
  assert.equal(values.length, voxelCount * datasets, 'CUBE sample count differs from dimensions and orbital count');
  let minimum = Infinity, maximum = -Infinity;
  for (const token of values) {
    const value = Number(token);
    assert.ok(Number.isFinite(value), 'CUBE samples must be finite');
    if (value < minimum) minimum = value;
    if (value > maximum) maximum = value;
  }
  return { dimensions, axesBohr, unit: unit === 'bohr' ? 'bohr' : 'angstrom', datasetCount: datasets,
    minimum, maximum };
}

function decodePng(buffer) {
  assert.equal(buffer.toString('ascii', 1, 4), 'PNG');
  let offset = 8, width = 0, height = 0, depth = 0, colorType = 0;
  const chunks = [];
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset), type = buffer.toString('ascii', offset + 4, offset + 8);
    const chunk = buffer.subarray(offset + 8, offset + 8 + length); offset += length + 12;
    if (type === 'IHDR') { width = chunk.readUInt32BE(0); height = chunk.readUInt32BE(4); depth = chunk[8]; colorType = chunk[9]; }
    if (type === 'IDAT') chunks.push(chunk);
    if (type === 'IEND') break;
  }
  assert.equal(depth, 8, 'canvas screenshot must use 8-bit channels');
  assert.ok(colorType === 2 || colorType === 6, 'canvas screenshot must be RGB or RGBA');
  const channels = colorType === 6 ? 4 : 3, stride = width * channels;
  const raw = inflateSync(Buffer.concat(chunks));
  const pixels = Buffer.alloc(height * stride);
  let cursor = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[cursor++], row = pixels.subarray(y * stride, (y + 1) * stride);
    const previous = y ? pixels.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x++) {
      const value = raw[cursor++], left = x >= channels ? row[x - channels] : 0, above = previous ? previous[x] : 0;
      const upperLeft = previous && x >= channels ? previous[x - channels] : 0;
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

function pixelChanges(leftBuffer, rightBuffer) {
  const left = decodePng(leftBuffer), right = decodePng(rightBuffer);
  assert.equal(right.channels, left.channels, 'canvas screenshots must use the same channel format');
  const width = Math.min(left.width, right.width), height = Math.min(left.height, right.height);
  assert.ok(width > 0 && height > 0, 'canvas screenshots need a nonempty common comparison region');
  let changed = 0, changedChannels = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const leftOffset = (y * left.width + x) * left.channels, rightOffset = (y * right.width + x) * right.channels;
    let difference = false;
    for (let channel = 0; channel < 3; channel++) if (Math.abs(left.pixels[leftOffset + channel] - right.pixels[rightOffset + channel]) > 12) difference = true;
    if (difference) changed++;
  }
  changedChannels = Math.ceil(changed / (width * height) * 10_000) / 100;
  return { comparisonRegion: { width, height }, leftSize: { width: left.width, height: left.height },
    rightSize: { width: right.width, height: right.height }, changedPixels: changed, changedPercent: changedChannels };
}

function volumeHuePixels(buffer, requestedRegion = null) {
  const image = decodePng(buffer);
  const width = Math.min(image.width, requestedRegion?.width ?? image.width);
  const height = Math.min(image.height, requestedRegion?.height ?? image.height);
  let cyan = 0, orange = 0, chromatic = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const offset = (y * image.width + x) * image.channels;
    const red = image.pixels[offset], green = image.pixels[offset + 1], blue = image.pixels[offset + 2];
    const maximum = Math.max(red, green, blue), minimum = Math.min(red, green, blue), delta = maximum - minimum;
    if (maximum < 60 || delta < 45 || delta / maximum < 0.22) continue;
    let hue;
    if (maximum === red) hue = 60 * (((green - blue) / delta) % 6);
    else if (maximum === green) hue = 60 * ((blue - red) / delta + 2);
    else hue = 60 * ((red - green) / delta + 4);
    if (hue < 0) hue += 360;
    if (hue >= 175 && hue <= 215) cyan++;
    else if (hue >= 5 && hue <= 35) orange++;
    else chromatic++;
  }
  return { cyan, orange, otherChromatic: chromatic, width, height };
}

async function main() {
  const rootUrl = baseUrl ? new URL(baseUrl).href : await localServer();
  if (!baseUrl) localBase = rootUrl;
  if (baseUrl) {
    const parsed = new URL(baseUrl);
    assert.equal(parsed.origin, 'https://wowo515151.github.io', 'live verifier is pinned to the project Pages origin');
    assert.equal(parsed.pathname.replace(/\/$/u, ''), '/crystal-developer', 'live verifier is pinned to the project Pages path');
    evidence.url = rootUrl;
  }
  const { bytes: releaseBytes } = await fetchBounded(new URL('site-release.json', rootUrl), 2 * 1024 * 1024);
  const release = JSON.parse(releaseBytes.toString('utf8'));
  if (expectedCommit) assert.equal(release.source?.commit, expectedCommit, 'site release source commit does not match this run');
  const libraryRelease = release.orbitalLibrary;
  assert.ok(libraryRelease && libraryRelease.path === 'dataviewer/orbitals/library.json', 'site release must bind the orbital library path');
  const { bytes: libraryBytes } = await fetchBounded(new URL(libraryRelease.path, rootUrl), 1024 * 1024);
  const librarySha = sha256(libraryBytes);
  assert.equal(librarySha, libraryRelease.sha256, 'orbital library bytes differ from site-release metadata');
  if (expectedLibrarySha) assert.equal(librarySha, expectedLibrarySha, 'deployed orbital manifest differs from the build job artifact');
  const library = JSON.parse(libraryBytes.toString('utf8'));
  assert.equal(library.schema, 1);
  assert.equal(library.sourceCommit, release.source.commit, 'orbital data must be bound to the same source commit as the site');
  assert.equal(library.sourceRepository, release.source.repository, 'orbital data repository must match the site source identity');
  assert.equal(library.sourceRef, release.source.ref, 'orbital data ref must match the site source identity');
  assert.equal(library.workflowRunAttempt, release.source.workflowRunAttempt, 'orbital data attempt must match the site build attempt');
  assert.equal(library.workflowRunId, release.source.workflowRunId, 'orbital data must be bound to the site build run');
  assert.equal(libraryRelease.sourceRepository, library.sourceRepository, 'site release must bind the orbital repository identity');
  assert.equal(libraryRelease.sourceRef, library.sourceRef, 'site release must bind the orbital source ref');
  assert.equal(libraryRelease.workflowRunAttempt, library.workflowRunAttempt, 'site release must bind the orbital run attempt');
  assert.equal(libraryRelease.workflowRunId, library.workflowRunId, 'site release must bind the orbital run ID');
  if (expectedCommit) assert.equal(library.sourceCommit, expectedCommit, 'orbital data is not bound to this workflow SHA');
  if (expectedRepository) assert.equal(library.sourceRepository, expectedRepository, 'orbital data repository differs from this workflow');
  if (expectedRef) assert.equal(library.sourceRef, expectedRef, 'orbital data ref differs from this workflow');
  if (expectedRunAttempt) assert.equal(String(library.workflowRunAttempt), expectedRunAttempt, 'orbital data attempt differs from this workflow');
  assert.ok(Array.isArray(library.datasets) && library.datasets.length >= 7, 'orbital library must contain the generated molecule and crystal reference set');
  const water = library.datasets.find(dataset => dataset.id === 'water-b3lyp-631gstar');
  const benzene = library.datasets.find(dataset => dataset.id === 'benzene-b3lyp-631gstar');
  const diamond = library.datasets.find(dataset => dataset.id === 'diamond-lda-gth-szv');
  assert.ok(water && benzene && diamond, 'water, benzene, and periodic diamond datasets are required');
  assert.equal(water.kind, 'molecule'); assert.equal(water.formula, 'H2O');
  assert.ok(water.fields.some(field => field.quantity === 'electron-density'), 'water must have a separate total electron-density field');
  const waterOrbitals = water.fields.filter(field => field.quantity === 'orbital');
  assert.ok(waterOrbitals.some(field => /^HOMO\s*\(/i.test(field.label)) && waterOrbitals.some(field => /^LUMO\s*\(/i.test(field.label)), 'water requires exact HOMO and LUMO fields');
  assert.equal(benzene.kind, 'molecule'); assert.equal(benzene.formula, 'C6H6');
  assert.ok(benzene.fields.some(field => field.quantity === 'orbital' && /^HOMO\s*\(/i.test(field.label)), 'benzene HOMO must be available');
  assert.equal(diamond.kind, 'crystal'); assert.equal(diamond.formula, 'C');
  assert.ok(diamond.geometry.latticeVectorsAngstrom && diamond.calculation.pseudopotential && diamond.fields.some(field => field.quantity === 'valence-electron-density'),
    'periodic diamond requires an explicitly labelled valence density and lattice/pseudopotential metadata');
  assert.ok(library.toolchain?.pyscf && library.toolchain?.numpy && library.toolchain?.scipy && library.toolchain?.h5py,
    'scientific runtime package pins must travel with the library');
  assert.equal(library.notices, 'tool-notices.txt', 'tool license notice path is required');

  const fieldsByDataset = {};
  for (const dataset of library.datasets) {
    const geometryDigest = sha256(Buffer.from(dataset.geometry?.data ?? '', 'utf8'));
    assert.equal(geometryDigest, dataset.geometry?.sha256, `${dataset.id} calculation geometry hash mismatch`);
    assert.equal(dataset.calculation?.converged, true, `${dataset.id} SCF must converge`);
    assert.ok(dataset.calculation?.software && dataset.calculation?.version && dataset.calculation?.sourceGeometry?.url
      && /^[a-f0-9]{64}$/i.test(dataset.calculation.sourceGeometry.sha256 || ''), `${dataset.id} source/runtime provenance is incomplete`);
    fieldsByDataset[dataset.id] = [];
    for (const field of dataset.fields) {
      assert.ok(['orbital', 'electron-density', 'valence-electron-density'].includes(field.quantity));
      assert.match(field.sha256 || '', /^[a-f0-9]{64}$/i); assert.match(field.textSHA256 || '', /^[a-f0-9]{64}$/i);
      assert.ok(Number.isSafeInteger(field.bytes) && field.bytes > 0 && field.bytes <= 32 * 1024 * 1024);
      const relative = field.file.split('/');
      assert.ok(relative.length >= 2 && !field.file.startsWith('/') && !field.file.includes('\\') && relative.every(part => part && part !== '.' && part !== '..'));
      const { bytes: compressed } = await fetchBounded(new URL(`dataviewer/orbitals/${relative.map(encodeURIComponent).join('/')}`, rootUrl), field.bytes + 1);
      assert.equal(compressed.length, field.bytes, `${dataset.id}/${field.id} compressed length mismatch`);
      assert.equal(sha256(compressed), field.sha256, `${dataset.id}/${field.id} compressed SHA-256 mismatch`);
      const raw = field.compression === 'gzip' ? gunzipSync(compressed, { maxOutputLength: 16 * 1024 * 1024 }) : compressed;
      assert.equal(raw.length, field.textBytes, `${dataset.id}/${field.id} decoded length mismatch`);
      assert.equal(sha256(raw), field.textSHA256, `${dataset.id}/${field.id} decoded SHA-256 mismatch`);
      const cube = parseCubeRange(raw.toString('ascii'));
      assert.deepEqual(cube.dimensions, field.grid.size, `${dataset.id}/${field.id} grid dimensions mismatch`);
      assert.ok(cube.maximum > 0 || cube.minimum < 0, `${dataset.id}/${field.id} contains no nonzero field values`);
      if (field.quantity === 'orbital') assert.ok(cube.maximum > 1e-5 || cube.minimum < -1e-5, `${dataset.id}/${field.id} has no real orbital amplitude`);
      else assert.ok(cube.maximum > 0 && cube.minimum >= -1e-7, `${dataset.id}/${field.id} density must be nonnegative`);
      if (dataset.id === water.id && field.quantity === 'orbital' && /^(?:HOMO|LUMO)\s*\(/i.test(field.label)) {
        assert.ok(cube.minimum < -1e-5 && cube.maximum > 1e-5, `water ${field.label} must contain both signs of calculated phase`);
      }
      fieldsByDataset[dataset.id].push({ id: field.id, label: field.label, quantity: field.quantity, units: field.units,
        minimum: cube.minimum, maximum: cube.maximum, dimensions: cube.dimensions, bytes: field.bytes, sha256: field.sha256 });
    }
  }
  assert.equal(libraryRelease.datasetCount, library.datasets.length);
  assert.equal(libraryRelease.fieldCount, Object.values(fieldsByDataset).flat().length);
  assert.ok(libraryRelease.periodicDiamondValidated === true, 'final site release must attest periodic diamond validation');
  evidence.source = { repository: library.sourceRepository, ref: library.sourceRef, commit: library.sourceCommit,
    workflowRunId: library.workflowRunId, workflowRunAttempt: String(library.workflowRunAttempt) };
  evidence.library = { sha256: librarySha, sourceCommit: library.sourceCommit, workflowRunId: library.workflowRunId,
    datasetCount: library.datasets.length, fields: fieldsByDataset };
  evidence.checks.push({ name: 'manifest-runtime-source-geometry-field-hashes-and-positive-density-vs-signed-orbital-contract', state: 'passed' });
  save();

  browser = await chromium.launch({ headless: true, args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  const page = mainPage = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const pageErrors = [], consoleErrors = [], rcsbRequests = [];
  page.on('pageerror', error => pageErrors.push(String(error.message).slice(0, 300)));
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(String(message.text()).slice(0, 300)); });
  page.on('request', request => { if (new URL(request.url()).origin === 'https://search.rcsb.org') rcsbRequests.push(request.url()); });
  await page.goto(new URL('dataviewer/', rootUrl).href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.locator('#viewer-host canvas').first().waitFor({ state: 'visible', timeout: 30_000 });
  await page.locator('#source-list [data-source-id="pubchem"]').waitFor({ state: 'visible', timeout: 20_000 });
  await page.waitForFunction(() => /source-attributed calculations/u.test(document.querySelector('#orbital-library-status')?.textContent ?? ''), null, { timeout: 30_000 });
  assert.equal(await page.locator('#orbital-dataset').isDisabled(), false, 'real calculation datasets must be interactive');
  const sourceVisibility = await page.evaluate(async () => {
    const { sources } = await import('./clients/index.mjs');
    return {
      expectedVisible: sources.filter(source => source.supported !== false && source.available !== false).map(source => source.id).sort(),
      unavailable: sources.filter(source => source.supported !== false && source.available === false).map(source => source.id).sort(),
      unsupported: sources.filter(source => source.supported === false).map(source => source.id).sort(),
    };
  });
  const renderedSourceIds = await page.locator('#source-list [data-source-id]').evaluateAll(rows => rows.map(row => row.dataset.sourceId).sort());
  assert.deepEqual(renderedSourceIds, sourceVisibility.expectedVisible, 'source choices must exactly match live API entries that are supported and available');
  assert.equal(Number(await page.locator('#source-count').innerText()), sourceVisibility.expectedVisible.length,
    'source count must count only visible choices');
  assert.ok(sourceVisibility.unsupported.length > 0, 'the hosted API must include catalogue entries explicitly marked unsupported');
  assert.ok(sourceVisibility.unsupported.every(id => !renderedSourceIds.includes(id)), 'unsupported catalogue entries must not appear as searchable UI rows');
  if (sourceVisibility.unavailable.length) {
    assert.ok(sourceVisibility.unavailable.every(id => !renderedSourceIds.includes(id)), 'unavailable live clients must not appear as searchable UI rows');
  }
  evidence.sourceAvailability = { visibleIds: renderedSourceIds, unavailableIds: sourceVisibility.unavailable,
    unsupportedIds: sourceVisibility.unsupported, visibleCount: Number(await page.locator('#source-count').innerText()) };
  evidence.checks.push({ name: 'source-choices-match-live-supported-and-available-api', state: 'passed' });

  async function chooseSource(id) {
    const row = page.locator(`#source-list [data-source-id="${id}"]`);
    await row.waitFor({ state: 'visible', timeout: 10_000 });
    if (await row.getAttribute('aria-pressed') !== 'true') await row.click();
    assert.equal(await row.getAttribute('aria-pressed'), 'true', `source ${id} must be actively selected`);
  }
  async function search(query, sourceId) {
    await chooseSource(sourceId);
    await page.locator('#query').fill(query);
    await page.locator('#search-form button[type="submit"]').click();
    await page.waitForFunction(() => {
      const count = document.querySelector('#result-count')?.textContent?.trim();
      const cancel = document.querySelector('#cancel-search');
      return count !== '…' && (!cancel || cancel.hidden);
    }, null, { timeout: 25_000 });
    return page.locator('#result-list .result-card');
  }
  async function loadFirstResult(cards, query) {
    const count = await cards.count();
    assert.ok(count > 0, `exact source search for ${query} returned no records: ${await page.locator('#search-status').innerText()}`);
    await cards.first().click();
    await page.waitForFunction(() => document.querySelector('#viewer-host')?.dataset.status === 'rendered'
      && Number(document.querySelector('#atom-count')?.textContent ?? 0) > 0, null, { timeout: 20_000 });
    return (await page.evaluate(() => window.__dataViewer.getState()));
  }

  const controlled429Url = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/controlled-429-fixture/cids/JSON';
  let controlled429Requests = 0;
  const controlled429Route = async route => {
    controlled429Requests++;
    await route.fulfill({ status: 429, headers: { 'content-type': 'application/json', 'retry-after': '17',
      'access-control-allow-origin': '*', 'access-control-expose-headers': 'retry-after' },
      body: JSON.stringify({ Fault: { Code: 'PUGREST.ServerBusy', Message: 'Controlled hosted verifier HTTP 429 fixture; this is not a live PubChem rate-limit observation.' } }) });
  };
  await page.route(controlled429Url, controlled429Route);
  try {
    await search('controlled-429-fixture', 'pubchem');
    const rateLimitStatus = await page.locator('#search-status').innerText();
    assert.match(rateLimitStatus, /PubChem/u, 'controlled 429 UI must identify the human provider name');
    assert.match(rateLimitStatus, /No automatic retry/u, 'controlled 429 UI must state that it did not automatically retry');
    assert.match(rateLimitStatus, /Retry after about 17 seconds/u, 'controlled 429 UI must communicate the bounded Retry-After delay');
    assert.match(rateLimitStatus, /try later|narrow the search/iu, 'controlled 429 UI must offer a next action');
    assert.equal(controlled429Requests, 1, 'single-source search must issue exactly one request for the controlled 429 fixture');
    evidence.controlledRateLimitFixture = { route: new URL(controlled429Url).pathname, responseStatus: 429,
      retryAfterSeconds: 17, requests: controlled429Requests, uiMessage: rateLimitStatus,
      note: 'Controlled browser-route fixture only; not an observation that PubChem rate-limited this run.' };
    evidence.checks.push({ name: 'controlled-429-human-guidance-delay-and-no-automatic-retry', state: 'passed' });
  } finally {
    await page.unroute(controlled429Url, controlled429Route);
  }

  const waterSearches = [];
  for (const query of ['Water', 'water', 'H2O']) {
    const cards = await search(query, 'pubchem');
    const labels = await cards.allTextContents();
    if (query.toUpperCase() === 'H2O') assert.ok(labels.length >= 1, 'formula lookup must return at least one formula-validated water record');
    else assert.equal(labels.length, 1, `${query} name lookup must return only the canonical exact water identity`);
    assert.match(labels[0], /^(?:WaterH2O|Water|H2O)(?:\s|·|$)|\b962\b/iu,
      `${query} first result must identify canonical water, not an unrelated molecule`);
    const state = await loadFirstResult(cards, query);
    assert.equal(state.sourceName, 'PubChem'); assert.equal(state.selectedSource, 'pubchem'); assert.equal(state.atomCount, 3);
    waterSearches.push({ query, resultCount: labels.length, result: labels[0].trim(), atoms: state.atomCount, source: state.sourceName });
  }
  evidence.sourceSearches.push({ family: 'PubChem exact molecule', searches: waterSearches });
  evidence.checks.push({ name: 'water-name-case-and-formula-return-three-atom-water-records', state: 'passed' });

  await page.locator('#search-mode').selectOption('exact');
  for (const word of ['iron', 'gold']) {
    const before = rcsbRequests.length;
    const cards = await search(word, 'rcsb-pdb');
    assert.equal(await cards.count(), 0, `${word} must not become an RCSB identifier or exact macromolecule result`);
    assert.equal(rcsbRequests.length, before, `${word} exact search must not submit a PDB full-text request`);
    assert.match(await page.locator('#search-status').innerText(), /No exact identity matches/u,
      `${word} exact identity search must communicate that no records matched`);
  }
  await page.locator('#search-mode').selectOption('broad');
  const broadGold = await search('gold', 'rcsb-pdb');
  assert.ok((await page.locator('#related-results-section').isVisible()) || (await broadGold.count()) === 0,
    'broad text mentions must be isolated in the related-results section');
  const relatedCards = page.locator('#related-result-list .result-card');
  for (const matchType of await relatedCards.evaluateAll(items => items.map(item => item.dataset.matchType))) assert.equal(matchType, 'related');
  evidence.sourceSearches.push({ family: 'RCSB exact versus opt-in broad text', exactWords: ['iron', 'gold'], exactPdbRequests: 0,
    broadGoldRelatedCount: await relatedCards.count() });
  await page.locator('#search-mode').selectOption('exact');
  evidence.checks.push({ name: 'iron-gold-not-treated-as-pdb-identifiers-and-broad-mentions-labelled-related', state: 'passed' });

  const silicaCards = await search('SiO2', 'optimade-alexandria');
  const silicaApi = await page.evaluate(async () => {
    const api = await import(new URL('clients/index.mjs', location.href));
    const matches = await api.optimadeClients['optimade-alexandria'].search('SiO2');
    return matches.map(item => ({ id: item.id, reducedFormula: item.metadata.reducedFormula, chemicalFormula: item.metadata.chemicalFormula }));
  });
  assert.ok(await silicaCards.count() > 0 && silicaApi.length > 0, 'SiO2 exact-composition search must produce a verified stoichiometric record');
  assert.ok(silicaApi.every(item => /^(?:O2Si|SiO2)$/iu.test(String(item.reducedFormula || item.chemicalFormula || '').replace(/\s+/gu, ''))), 'SiO2 results must preserve exact 1:2 stoichiometry');
  assert.equal(await page.locator('#related-results-section').isVisible(), false, 'exact SiO2 results must not be presented as full-text mentions');
  evidence.sourceSearches.push({ family: 'Alexandria exact composition', query: 'SiO2', count: silicaApi.length, records: silicaApi });

  const diamondCards = await search('diamond', 'optimade-alexandria');
  const diamondEvidence = await page.evaluate(async () => {
    const api = await import(new URL('clients/index.mjs', location.href));
    const matches = await api.optimadeClients['optimade-alexandria'].search('diamond');
    if (!matches.length) return { matches: [] };
    const summary = matches[0];
    const record = await api.loadStructure('optimade-alexandria', summary.id);
    const lines = record.data.trim().split(/\r?\n/u), count = Number(lines[0]);
    const sites = lines.slice(2).map(line => { const [symbol, ...xyz] = line.trim().split(/\s+/u); return { symbol, xyz: xyz.slice(0, 3).map(Number) }; });
    const lattice = record.metadata.latticeVectors;
    const shells = sites.map((site, i) => {
      const distances = [];
      for (let j = 0; j < sites.length; j++) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
        if (i === j && a === 0 && b === 0 && c === 0) continue;
        const point = [0, 1, 2].map(axis => sites[j].xyz[axis] + a * lattice[0][axis] + b * lattice[1][axis] + c * lattice[2][axis]);
        const delta = point.map((value, axis) => value - site.xyz[axis]);
        const distance = Math.hypot(...delta);
        if (distance > 1e-6) distances.push(distance);
      }
      distances.sort((x, y) => x - y);
      const first = distances.slice(0, 4), fifth = distances[4];
      return { firstFour: first, fourthToFifthRatio: first[3] / fifth };
    });
    return { summary: { id: summary.id, title: summary.title, phase: summary.metadata.phaseIdentity,
      reducedFormula: summary.metadata.reducedFormula, spaceGroupITNumber: summary.metadata.spaceGroupITNumber,
      structureIdentity: summary.metadata.structureIdentity }, record: { count, siteSymbols: [...new Set(sites.map(site => site.symbol))],
      formula: record.metadata.reducedFormula, lattice, coordinateUnits: record.metadata.coordinateUnits }, shells };
  });
  assert.ok(await diamondCards.count() > 0, 'phase-alias diamond search must return an exact phase record');
  assert.equal(diamondEvidence.summary.phase, 'diamond'); assert.equal(diamondEvidence.summary.spaceGroupITNumber, 227);
  assert.equal(diamondEvidence.summary.reducedFormula, 'C'); assert.deepEqual(diamondEvidence.record.siteSymbols, ['C']);
  assert.equal(diamondEvidence.record.coordinateUnits, 'angstrom');
  assert.ok(diamondEvidence.shells.every(shell => shell.firstFour.length === 4 && shell.firstFour[0] > 1.45 && shell.firstFour[0] < 1.65
    && shell.fourthToFifthRatio < 0.95), 'phase source must have four tetrahedral first-shell periodic carbon neighbors');
  const diamondState = await loadFirstResult(diamondCards, 'diamond');
  assert.equal(diamondState.selectedSource, 'optimade-alexandria');
  const sourceCellToggle = page.locator('#cell-toggle');
  const sourceCellLabel = page.locator('label.cell-toggle:not(.supercell-toggle)');
  assert.equal(await sourceCellToggle.isEnabled(), true, 'diamond result must expose its periodic unit cell');
  const sourceCellInitiallyChecked = await sourceCellToggle.isChecked();
  if (!sourceCellInitiallyChecked) await sourceCellLabel.click();
  assert.equal(await sourceCellToggle.isChecked(), true, 'unit-cell control must show the cell for the loaded crystal');
  await sourceCellLabel.click();
  assert.equal(await sourceCellToggle.isChecked(), false, 'unit-cell control must hide the cell when disabled');
  await sourceCellLabel.click();
  assert.equal(await sourceCellToggle.isChecked(), true, 'unit-cell control must restore the crystal cell');
  assert.ok(diamondState.atomCount >= 2, 'periodic phase must remain a crystal structure rather than a molecule label');
  evidence.sourceSearches.push({ family: 'Alexandria phase-qualified diamond', ...diamondEvidence,
    displayedAtoms: diamondState.atomCount, cellInitiallyChecked: sourceCellInitiallyChecked,
    unitCellControlChecked: await sourceCellToggle.isChecked() });
  evidence.checks.push({ name: 'diamond-phase-pure-carbon-four-periodic-neighbors-and-unit-cell-control', state: 'passed' });

  const waterGeometryCards = await search('water', 'pubchem');
  const waterGeometryState = await loadFirstResult(waterGeometryCards, 'water geometry before orbital rendering');
  assert.equal(waterGeometryState.sourceName, 'PubChem'); assert.equal(waterGeometryState.atomCount, 3);
  assert.equal(waterGeometryState.orbital.fieldType, null, 'phase render baseline must contain water geometry with no active scalar field');
  await page.locator('#orbital-show-atoms').uncheck();
  const waterBlankCanvas = await page.locator('#viewer-host canvas').first().screenshot();
  retainRenderImage('water-blank.png', waterBlankCanvas);
  await page.locator('#orbital-show-atoms').check();
  await page.locator('#orbital-dataset').selectOption({ value: water.id });
  const waterHomo = water.fields.find(field => field.quantity === 'orbital' && /^HOMO\s*\(/i.test(field.label));
  const waterLumo = water.fields.find(field => field.quantity === 'orbital' && /^LUMO\s*\(/i.test(field.label));
  const waterDensity = water.fields.find(field => field.quantity === 'electron-density');
  for (const field of [waterHomo, waterLumo]) {
    await page.locator('#orbital-field').selectOption({ value: field.id });
    const priorOrbitalState = await page.evaluate(() => window.__dataViewer.getState().orbital);
    if (priorOrbitalState.fieldType !== null) await page.locator('#orbital-clear').click();
    const clearedOrbitalState = await page.evaluate(() => window.__dataViewer.getState().orbital);
    assert.equal(clearedOrbitalState.fieldType, null, 'phase-render baseline must start with no active scalar volume');
    assert.equal(clearedOrbitalState.surfaceCount, 0, 'phase-render baseline must start without volume surfaces');
    const showAtoms = page.locator('#orbital-show-atoms');
    if (!(await showAtoms.isChecked())) await showAtoms.check();
    await page.locator('#orbital-opacity').evaluate(input => { input.value = '0.72'; input.dispatchEvent(new Event('input', { bubbles: true })); });
    const optionText = await page.locator(`#orbital-field option[value="${field.id}"]`).textContent();
    assert.ok(optionText.includes(`${field.energyEV} eV`) && optionText.includes(`${field.occupation} e⁻`), 'orbital control must display its actual eigenvalue and occupation');
    await page.locator('#orbital-mode').selectOption('phase');
    const emptyCanvas = await page.locator('#viewer-host canvas').first().screenshot();
    await page.locator('#orbital-load').click();
    await page.waitForFunction(id => {
      const state = window.__dataViewer?.getState();
      return state?.orbital?.fieldType === 'orbital' && state.orbital.surfaceCount === 2
        && document.querySelector('#orbital-message')?.textContent?.includes('loaded')
        && document.querySelector('#orbital-field')?.value === id;
    }, field.id, { timeout: 30_000 });
    const state = await page.evaluate(() => window.__dataViewer.getState());
    assert.equal(state.atomCount, 3, 'calculated water field must load its matching three-atom geometry');
    assert.ok(state.orbital.min < -1e-5 && state.orbital.max > 1e-5, 'real orbital amplitudes must retain positive and negative phase values');
    assert.match(await page.locator('#orbital-provenance').innerText(), /RKS\/B3LYP|B3LYP/u);
    assert.match(await page.locator('#orbital-provenance').innerText(), /6-31g\*/u);
    assert.match(await page.locator('#orbital-provenance').innerText(), /bohr/u);
    assert.match(await page.locator('#orbital-provenance').innerText(), /orbital/u);
    assert.equal(await page.locator('#orbital-legend-swatches').isVisible(), true, 'signed orbital phase legend must be visible');
    const fieldCanvas = await page.locator('#viewer-host canvas').first().screenshot();
    retainRenderImage(field === waterHomo ? 'water-homo.png' : 'water-lumo.png', fieldCanvas);
    const changed = pixelChanges(emptyCanvas, fieldCanvas);
    assert.ok(changed.changedPixels > 100, `${field.label} must change rendered canvas pixels`);
    const phaseColorPixels = volumeHuePixels(fieldCanvas);
    const baselineColorPixels = volumeHuePixels(emptyCanvas, phaseColorPixels);
    const phaseColorDelta = { cyan: phaseColorPixels.cyan - baselineColorPixels.cyan,
      orange: phaseColorPixels.orange - baselineColorPixels.orange };
    evidence.currentPhasePixelCheck = { field: field.label, atomOnly: baselineColorPixels,
      phase: phaseColorPixels, addedSurfacePixels: phaseColorDelta };
    assert.ok(phaseColorPixels.cyan > 30 && phaseColorPixels.orange > 30
      && phaseColorDelta.cyan > 30 && phaseColorDelta.orange > 30,
      `${field.label} phase rendering must add >30 cyan and >30 orange surface pixels above matching atom-only canvas; ${JSON.stringify(evidence.currentPhasePixelCheck)}`);
    delete evidence.currentPhasePixelCheck;
    evidence.orbitalLoads.push({ dataset: water.id, field: field.id, quantity: field.quantity, units: field.units,
      energyEV: field.energyEV, occupation: field.occupation, min: state.orbital.min, max: state.orbital.max,
      surfaceCount: state.orbital.surfaceCount, geometryAtomCount: state.atomCount, pixelChange: changed,
      atomOnlyColorPixels: baselineColorPixels, phaseColorPixels, addedSurfacePixels: phaseColorDelta });
    if (field === waterHomo) {
      await page.locator('#orbital-clear').click();
      const cleared = await page.evaluate(() => window.__dataViewer.getState());
      assert.equal(cleared.orbital.fieldType, null); assert.equal(cleared.orbital.surfaceCount, 0);
      await page.locator('#orbital-load').click();
      await page.waitForFunction(id => window.__dataViewer?.getState()?.orbital?.fieldType === 'orbital'
        && window.__dataViewer.getState().orbital.surfaceCount === 2 && document.querySelector('#orbital-field')?.value === id,
      field.id, { timeout: 30_000 });
      const beforeOpacity = await page.locator('#viewer-host canvas').first().screenshot();
      await page.locator('#orbital-opacity').evaluate(input => { input.value = '0.40'; input.dispatchEvent(new Event('input', { bubbles: true })); });
      assert.match(await page.locator('#orbital-opacity-readout').innerText(), /0\.40/u, 'opacity slider must update its displayed value');
      const afterOpacity = await page.locator('#viewer-host canvas').first().screenshot();
      assert.ok(pixelChanges(beforeOpacity, afterOpacity).changedPixels > 10, 'opacity control must change rendered pixels');
      const beforeAtoms = await page.locator('#viewer-host canvas').first().screenshot();
      await page.locator('#orbital-show-atoms').uncheck();
      const hiddenAtoms = await page.locator('#viewer-host canvas').first().screenshot();
      assert.equal((await page.evaluate(() => window.__dataViewer.getState())).atomCount, 3);
      assert.ok(pixelChanges(beforeAtoms, hiddenAtoms).changedPixels > 10, 'show-atoms control must affect the rendered model');
      await page.locator('#orbital-show-atoms').check();
      await page.locator('#orbital-mode').selectOption('probability');
      await page.waitForFunction(() => window.__dataViewer?.getState()?.orbital?.min >= 0
        && document.querySelector('#orbital-provenance')?.textContent?.includes('|ψ|²'), null, { timeout: 10_000 });
      const probability = await page.evaluate(() => window.__dataViewer.getState().orbital);
      assert.equal(probability.surfaceCount, 1, 'orbital probability must be a separate nonnegative scalar representation');
      assert.doesNotMatch(await page.locator('#orbital-provenance').innerText(), /electron-density/u, 'orbital probability must not be mislabeled total electron density');
      const probabilityCanvas = await page.locator('#viewer-host canvas').first().screenshot();
      await page.locator('#orbital-show-atoms').uncheck();
      await page.locator('#orbital-mode').selectOption('cloud');
      await page.waitForFunction(() => /volumetric cloud/u.test(document.querySelector('#orbital-message')?.textContent ?? ''), null, { timeout: 20_000 });
      const cloudCanvas = await page.locator('#viewer-host canvas').first().screenshot();
      retainRenderImage('water-cloud.png', cloudCanvas);
      const cloudColorPixels = volumeHuePixels(cloudCanvas);
      const blankColorPixels = volumeHuePixels(waterBlankCanvas, cloudColorPixels);
      const cloudColorDelta = {
        cyan: cloudColorPixels.cyan - blankColorPixels.cyan,
        orange: cloudColorPixels.orange - blankColorPixels.orange,
        saturated: cloudColorPixels.cyan + cloudColorPixels.orange + cloudColorPixels.otherChromatic
          - blankColorPixels.cyan - blankColorPixels.orange - blankColorPixels.otherChromatic
      };
      const cloudPixelChange = pixelChanges(probabilityCanvas, cloudCanvas);
      evidence.currentCloudPixelCheck = { atomHiddenBlank: blankColorPixels, cloud: cloudColorPixels,
        addedVolumePixels: cloudColorDelta, pixelChange: cloudPixelChange };
      assert.ok(cloudPixelChange.changedPixels > 1000 && cloudColorDelta.saturated > 30,
        `atom-hidden cloud must add >1,000 rendered pixels and >30 saturated transfer-color pixels above blank; ${JSON.stringify(evidence.currentCloudPixelCheck)}`);
      const cloudThreshold = page.locator('#orbital-isovalue');
      const originalCloudThreshold = Number(await cloudThreshold.inputValue());
      const changedCloudThreshold = Math.min(Number(await cloudThreshold.getAttribute('max')), originalCloudThreshold + 0.06);
      await cloudThreshold.evaluate((input, value) => { input.value = String(value); input.dispatchEvent(new Event('input', { bubbles: true })); }, changedCloudThreshold);
      await page.waitForFunction(value => Math.abs((window.__dataViewer?.getState()?.orbital?.isovalue ?? NaN) - value) < 1e-9,
        changedCloudThreshold, { timeout: 10_000 });
      const adjustedCloudCanvas = await page.locator('#viewer-host canvas').first().screenshot();
      const cloudThresholdPixelChange = pixelChanges(cloudCanvas, adjustedCloudCanvas);
      evidence.currentCloudPixelCheck.threshold = { from: originalCloudThreshold, to: changedCloudThreshold,
        pixelChange: cloudThresholdPixelChange };
      assert.ok(cloudThresholdPixelChange.changedPixels > 10, 'changing the cloud threshold must change rendered pixels');
      delete evidence.currentCloudPixelCheck;
      evidence.orbitalLoads.push({ dataset: water.id, field: waterHomo.id, display: 'cloud',
        pixelChange: cloudPixelChange, atomHiddenBlankColorPixels: blankColorPixels,
        cloudColorPixels, addedVolumePixels: cloudColorDelta, threshold: { from: originalCloudThreshold,
          to: changedCloudThreshold, pixelChange: cloudThresholdPixelChange } });
      await page.locator('#orbital-show-atoms').check();
    }
  }

  await page.locator('#orbital-field').selectOption({ value: waterDensity.id });
  assert.equal(await page.locator('#orbital-mode').inputValue(), 'density', 'total density must switch out of signed-orbital mode');
  await page.locator('#orbital-load').click();
  await page.waitForFunction(() => window.__dataViewer?.getState()?.orbital?.fieldType === 'electron-density'
    && window.__dataViewer.getState().orbital.surfaceCount === 1, null, { timeout: 30_000 });
  const densityState = await page.evaluate(() => window.__dataViewer.getState());
  assert.ok(densityState.orbital.min >= -1e-7 && densityState.orbital.max > 0, 'total electron density must remain nonnegative');
  assert.match(await page.locator('#orbital-provenance').innerText(), /electron-density/u);
  assert.doesNotMatch(await page.locator('#orbital-provenance').innerText(), /probability|\|ψ\|²/u);
  evidence.orbitalLoads.push({ dataset: water.id, field: waterDensity.id, quantity: 'electron-density',
    min: densityState.orbital.min, max: densityState.orbital.max, surfaceCount: densityState.orbital.surfaceCount,
    geometryAtomCount: densityState.atomCount, mode: await page.locator('#orbital-mode').inputValue() });
  evidence.checks.push({ name: 'water-signed-homo-lumo-phase-density-probability-opacity-threshold-atoms-and-geometry', state: 'passed' });

  const benzeneHomo = benzene.fields.find(field => field.quantity === 'orbital' && /^HOMO\s*\(/i.test(field.label));
  await page.locator('#orbital-dataset').selectOption({ value: benzene.id });
  await page.locator('#orbital-field').selectOption({ value: benzeneHomo.id });
  await page.locator('#orbital-mode').selectOption('phase');
  await page.locator('#orbital-load').click();
  await page.waitForFunction(() => window.__dataViewer?.getState()?.orbital?.fieldType === 'orbital'
    && window.__dataViewer.getState().atomCount === 12, null, { timeout: 30_000 });
  const benzeneState = await page.evaluate(() => window.__dataViewer.getState());
  assert.equal(benzeneState.atomCount, 12, 'benzene orbital must use its own twelve-atom geometry');
  assert.match(await page.locator('#detail-formula').innerText(), /C6H6/u);
  evidence.orbitalLoads.push({ dataset: benzene.id, field: benzeneHomo.id, quantity: benzeneHomo.quantity,
    units: benzeneHomo.units, energyEV: benzeneHomo.energyEV, occupation: benzeneHomo.occupation, geometryAtomCount: benzeneState.atomCount });

  const diamondDensity = diamond.fields.find(field => field.quantity === 'valence-electron-density');
  await page.locator('#orbital-dataset').selectOption({ value: diamond.id });
  await page.locator('#orbital-field').selectOption({ value: diamondDensity.id });
  assert.equal(await page.locator('#orbital-mode').inputValue(), 'density');
  await page.locator('#orbital-load').click();
  await page.waitForFunction(() => window.__dataViewer?.getState()?.orbital?.fieldType === 'valence-electron-density'
    && window.__dataViewer.getState().atomCount >= 8, null, { timeout: 30_000 });
  const computedDiamond = await page.evaluate(() => window.__dataViewer.getState());
  assert.ok(computedDiamond.orbital.min >= -1e-7 && computedDiamond.orbital.max > 0);
  assert.equal(await page.locator('#cell-toggle').isEnabled(), true, 'periodic calculation geometry must expose its lattice/unit-cell control');
  assert.equal(computedDiamond.atomCount, 8, 'calculated valence density must use the unrepeated eight-atom diamond geometry');
  assert.equal(computedDiamond.periodicDisplay?.repeated, false, 'calculation fields must not repeat their matching unit-cell geometry');
  const calculatedCellToggle = page.locator('#cell-toggle');
  const calculatedCellLabel = page.locator('label.cell-toggle:not(.supercell-toggle)');
  const calculatedCellInitiallyChecked = await calculatedCellToggle.isChecked();
  if (!calculatedCellInitiallyChecked) await calculatedCellLabel.click();
  assert.equal(await calculatedCellToggle.isChecked(), true, 'calculation geometry must display its unit cell');
  await calculatedCellLabel.click();
  assert.equal(await calculatedCellToggle.isChecked(), false, 'calculation unit-cell control must turn off');
  await calculatedCellLabel.click();
  assert.equal(await calculatedCellToggle.isChecked(), true, 'calculation unit-cell control must turn on again');
  evidence.orbitalLoads.push({ dataset: diamond.id, field: diamondDensity.id, quantity: diamondDensity.quantity,
    units: diamondDensity.units, min: computedDiamond.orbital.min, max: computedDiamond.orbital.max,
    geometryAtomCount: computedDiamond.atomCount, repeated: computedDiamond.periodicDisplay?.repeated,
    cellInitiallyChecked: calculatedCellInitiallyChecked, cellToggleChecked: await calculatedCellToggle.isChecked() });
  evidence.checks.push({ name: 'benzene-orbital-and-periodic-diamond-valence-density-use-own-geometry-and-unit-cell', state: 'passed' });

  const waterReload = await search('water', 'pubchem');
  const waterReloadState = await loadFirstResult(waterReload, 'water');
  assert.equal(waterReloadState.orbital.fieldType, null, 'loading a different structure must remove the previous calculation volume');
  assert.equal(waterReloadState.orbital.surfaceCount, 0);

  await page.locator('#orbital-dataset').selectOption({ value: water.id });
  await page.locator('#orbital-field').selectOption({ value: waterHomo.id });
  await page.locator('#orbital-mode').selectOption('phase');
  await page.locator('#orbital-load').click();
  await page.waitForFunction(() => window.__dataViewer?.getState()?.orbital?.fieldType === 'orbital'
    && window.__dataViewer.getState().orbital.surfaceCount === 2, null, { timeout: 30_000 });
  const stateBeforeCancel = await page.evaluate(() => window.__dataViewer.getState());
  const cancelQuery = 'bounded-cancel-smoke-2047';
  const cancelRouteUrl = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/bounded-cancel-smoke-2047/cids/JSON';
  let releaseCancelRoute;
  let heldCancelRoute;
  let routeHandlerFinished;
  const routeFinished = new Promise(resolve => { routeHandlerFinished = resolve; });
  const cancelRouteHeld = new Promise(resolve => { releaseCancelRoute = resolve; });
  const holdSyntheticCancelRequest = async route => {
    heldCancelRoute = route;
    try {
      await cancelRouteHeld;
      try { await route.abort(); } catch {}
    } finally { routeHandlerFinished(); }
  };
  await page.route(cancelRouteUrl, holdSyntheticCancelRequest);
  try {
    const cancelRequestSeen = page.waitForRequest(request => request.url() === cancelRouteUrl, { timeout: 5_000 });
    await page.locator('#query').fill(cancelQuery);
    await page.locator('#search-form button[type="submit"]').click();
    const heldCancelRequestUrl = (await cancelRequestSeen).url();
    await page.locator('#cancel-search').waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal(heldCancelRequestUrl, cancelRouteUrl, 'the synthetic cancellation search must reach its held request');
    await page.locator('#cancel-search').click({ timeout: 5_000 });
    await page.waitForFunction(() => document.querySelector('#search-status')?.textContent === 'Search cancelled.'
      && document.querySelector('#cancel-search')?.hidden === true, null, { timeout: 5_000 });
    assert.equal(await page.locator('#search-status').innerText(), 'Search cancelled.');
    evidence.searchCancellation = { query: cancelQuery, requestUrl: heldCancelRequestUrl, requestHeldBeforeClick: true,
      userInterfaceReportedCancelled: true, routeReleasedAfterCancel: true };
  } finally {
    releaseCancelRoute();
    if (heldCancelRoute) await routeFinished;
    await page.unroute(cancelRouteUrl, holdSyntheticCancelRequest);
  }
  const stateAfterCancel = await page.evaluate(() => window.__dataViewer.getState());
  assert.equal(stateAfterCancel.orbital.fieldType, stateBeforeCancel.orbital.fieldType, 'cancelling a source search must preserve the active scientific field');
  assert.equal(stateAfterCancel.orbital.surfaceCount, stateBeforeCancel.orbital.surfaceCount);
  await page.locator('#orbital-clear').click();
  assert.equal((await page.evaluate(() => window.__dataViewer.getState())).orbital.surfaceCount, 0);

  const cubeValuesA = Array.from({ length: 64 }, (_, index) => (0.01 + (index % 4) * 0.01).toExponential(6));
  const cubeValuesB = Array.from({ length: 64 }, (_, index) => {
    const x = index % 4, y = Math.floor(index / 4) % 4, z = Math.floor(index / 16);
    return ((x - 1.5) * 0.08 + (y - 1.5) * 0.025 + (z - 1.5) * 0.01).toExponential(6);
  });
  const multiCube = [
    'hosted orbital import fixture', 'two signed scalar orbital grids; coordinates and lattice axes in bohr',
    '-2 0 0 0', '4 1 0 0', '4 0.5 1 0', '4 0 0 1',
    '1 0 0 0 0', '1 0 1.4 0 0', '2 5 6', ...cubeValuesA, ...cubeValuesB,
  ].join('\n') + '\n';
  const parsedMultiCube = await page.evaluate(async input => {
    const volume = await import(new URL('orbitals/volume.mjs', location.href));
    const grid = volume.parseCube(input);
    return { units: grid.units, dimensions: grid.dimensions, axes: grid.axes, datasets: grid.datasetCount, orbitalIds: grid.orbitalIds };
  }, multiCube);
  assert.deepEqual(parsedMultiCube.dimensions, [4, 4, 4]); assert.equal(parsedMultiCube.units, 'angstrom');
  assert.equal(parsedMultiCube.datasets, 2); assert.deepEqual(parsedMultiCube.orbitalIds, [5, 6]);
  assert.ok(Math.abs(parsedMultiCube.axes[0][0] - 0.529177210903) < 1e-10, 'Bohr grid axes must convert to angstroms');
  assert.ok(Math.abs(parsedMultiCube.axes[1][0] - 0.2645886054515) < 1e-10, 'oblique CUBE grid axes must be retained and converted');
  await page.locator('#orbital-file-input').setInputFiles({ name: 'two-orbitals-oblique-bohr.cube', mimeType: 'text/plain', buffer: Buffer.from(multiCube) });
  await page.waitForFunction(() => /Imported CUBE scalar field/u.test(document.querySelector('#orbital-message')?.textContent ?? ''), null, { timeout: 20_000 });
  assert.equal(await page.locator('#orbital-field').isDisabled(), false, 'multi-orbital CUBE datasets must be selectable');
  await page.locator('#orbital-field').selectOption({ value: '1' });
  await page.waitForFunction(() => window.__dataViewer?.getState()?.orbital?.min < 0
    && window.__dataViewer.getState().orbital.max > 0 && window.__dataViewer.getState().orbital.surfaceCount === 2, null, { timeout: 10_000 });
  const importedMulti = await page.evaluate(() => window.__dataViewer.getState());
  assert.equal(importedMulti.atomCount, 2, 'imported CUBE atom block must supply the matching geometry');

  await page.locator('#orbital-file-input').setInputFiles({ name: 'invalid.cube', mimeType: 'text/plain', buffer: Buffer.from('not a CUBE volume\n') });
  await page.waitForFunction(() => document.querySelector('#orbital-message')?.classList.contains('is-error'), null, { timeout: 10_000 });
  const afterInvalid = await page.evaluate(() => window.__dataViewer.getState());
  assert.equal(afterInvalid.orbital.fieldType, 'user-imported-scalar', 'invalid volume input must not leave a stale prior calculated field');
  assert.equal(afterInvalid.orbital.surfaceCount, 2);
  const oversized = Buffer.alloc(32 * 1024 * 1024 + 1, 32);
  await page.locator('#orbital-file-input').setInputFiles({ name: 'oversized.cube', mimeType: 'text/plain', buffer: oversized });
  await page.waitForFunction(() => /32 MiB limit/u.test(document.querySelector('#orbital-message')?.textContent ?? ''), null, { timeout: 10_000 });
  assert.equal((await page.evaluate(() => window.__dataViewer.getState())).orbital.fieldType, 'user-imported-scalar');

  const dxValues = Array.from({ length: 27 }, (_, index) => (index / 26).toExponential(6));
  const dx = ['object 1 class gridpositions counts 3 3 3', 'origin 0 0 0', 'delta 0.5 0 0', 'delta 0 0.5 0', 'delta 0 0 0.5',
    'object 2 class gridconnections counts 3 3 3', 'object 3 class array type double rank 0 items 27 data follows', ...dxValues].join('\n') + '\n';
  await page.locator('#orbital-file-input').setInputFiles({ name: 'standalone-density.dx', mimeType: 'text/plain', buffer: Buffer.from(dx) });
  await page.waitForFunction(() => /Imported DX scalar field/u.test(document.querySelector('#orbital-message')?.textContent ?? ''), null, { timeout: 20_000 });
  const dxState = await page.evaluate(() => window.__dataViewer.getState());
  assert.equal(dxState.atomCount, 0, 'OpenDX without coordinates must not inherit the prior geometry');
  assert.equal(dxState.orbital.fieldType, 'user-imported-scalar');
  evidence.imports = { obliqueBohrMultiOrbitalCube: parsedMultiCube, selectedOrbital: 6,
    importedCubeAtoms: importedMulti.atomCount, invalidCUBEGraceful: afterInvalid.orbital.surfaceCount === 2,
    oversizeRejectedAt32MiB: true, axisAlignedOpenDxStandalone: { dimensions: [3, 3, 3], atomCount: dxState.atomCount } };
  evidence.checks.push({ name: 'cube-units-oblique-axes-multi-orbitals-invalid-size-bounds-and-opendx', state: 'passed' });

  const mobile = mobilePage = await browser.newPage({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 1 });
  await mobile.goto(new URL('dataviewer/', rootUrl).href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await mobile.locator('#orbital-dataset').waitFor({ state: 'visible', timeout: 20_000 });
  await mobile.waitForFunction(() => /source-attributed calculations/u.test(document.querySelector('#orbital-library-status')?.textContent ?? ''), null, { timeout: 30_000 });
  await mobile.locator('#orbital-dataset').selectOption({ value: water.id });
  await mobile.locator('#orbital-field').selectOption({ value: waterHomo.id });
  await mobile.locator('#orbital-mode').selectOption('phase');
  await mobile.locator('#orbital-load').click();
  await mobile.waitForFunction(() => window.__dataViewer?.getState()?.orbital?.fieldType === 'orbital', null, { timeout: 30_000 });
  const mobileGeometry = await mobile.evaluate(() => ({ width: innerWidth, pageWidth: document.documentElement.scrollWidth,
    canvas: document.querySelector('#viewer-host canvas')?.getBoundingClientRect().toJSON(),
    controls: [...document.querySelectorAll('.orbital-controls label')].map(label => ({ width: label.getBoundingClientRect().width,
      right: label.getBoundingClientRect().right, text: label.innerText.slice(0, 50) })) }));
  assert.ok(mobileGeometry.pageWidth <= mobileGeometry.width, '375px orbital layout must not introduce horizontal page overflow');
  assert.ok(mobileGeometry.canvas && mobileGeometry.canvas.width >= 100, 'mobile 3D canvas must stay visible and usable');
  assert.ok(mobileGeometry.controls.every(control => control.width > 0 && control.right <= 376), 'orbital controls must remain inside the phone viewport');
  evidence.mobile = mobileGeometry;
  evidence.checks.push({ name: '375px-mobile-orbital-controls-and-canvas', state: 'passed' });

  const cache = await page.evaluate(async () => {
    const library = await import(new URL('orbitals/library.mjs', location.href));
    return { state: library.orbitalLibraryState(), limits: library.ORBITAL_LIBRARY_LIMITS };
  });
  assert.equal(cache.state.maxEntries, cache.limits.maxCacheEntries);
  assert.equal(cache.state.maxBytes, cache.limits.maxCacheBytes);
  assert.ok(cache.state.entries <= cache.limits.maxCacheEntries && cache.state.bytes <= cache.limits.maxCacheBytes,
    'interactive volume cache must stay inside its declared memory limits');
  const heap = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? null);
  if (heap != null) assert.ok(heap <= 1024 * 1024 * 1024, 'browser heap exceeded the hosted verifier memory ceiling');
  evidence.performance = { cache: cache.state, cacheLimits: cache.limits, usedHeapBytes: heap, browserVersion: browser.version() };
  assert.deepEqual(pageErrors, [], 'hosted DataViewer must not emit uncaught browser exceptions');
  evidence.pageErrors = pageErrors; evidence.consoleErrors = consoleErrors.slice(0, 40);
  evidence.checks.push({ name: 'bounded-browser-cache-and-no-uncaught-errors', state: 'passed' });
  evidence.state = 'passed'; evidence.finishedAt = new Date().toISOString();
}

try {
  await main();
} catch (error) {
  evidence.state = 'failed'; evidence.error = { name: error?.name ?? 'Error', message: String(error?.message ?? error).slice(0, 1000) };
  const allowedOrigin = baseUrl ? new URL(baseUrl).origin : localBase ? new URL(localBase).origin : null;
  evidence.failureContext = [];
  for (const candidate of [mainPage, mobilePage].filter(Boolean)) {
    try {
      const current = new URL(candidate.url());
      if (!allowedOrigin || current.origin !== allowedOrigin || !current.pathname.includes('/dataviewer/')) continue;
      const context = await candidate.evaluate(() => {
        const state = window.__dataViewer?.getState?.();
        const short = selector => (document.querySelector(selector)?.innerText ?? '').trim().slice(0, 240);
        return { pathname: location.pathname, searchStatus: short('#search-status'), orbitalMessage: short('#orbital-message'),
          viewerStatus: document.querySelector('#render-state')?.dataset?.state ?? null,
          atomCount: state?.atomCount ?? null, selectedSource: state?.selectedSource ?? null,
          orbital: state?.orbital ? { fieldType: state.orbital.fieldType, min: state.orbital.min, max: state.orbital.max,
            surfaceCount: state.orbital.surfaceCount, gridDimensions: state.orbital.gridDimensions } : null };
      });
      evidence.failureContext.push(context);
    } catch (diagnosticError) {
      evidence.failureContext.push({ diagnostic: String(diagnosticError?.message ?? diagnosticError).slice(0, 160) });
    }
  }
  evidence.finishedAt = new Date().toISOString();
  throw error;
} finally {
  save();
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
console.log(JSON.stringify({ state: evidence.state, checks: evidence.checks.length, sourceSearches: evidence.sourceSearches.length,
  orbitalLoads: evidence.orbitalLoads.length }));
