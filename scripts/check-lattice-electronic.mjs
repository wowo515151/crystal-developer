import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { assertHostedEnvironment } from './acquisition.mjs';
import { bandInkMetrics, decodePngRgb, sceneInkMetrics } from './dataviewer-band-metrics.mjs';
import { RENDER_IMAGE_BUDGET_NAMES, recordRenderImage } from './render-image-budget.mjs';
import { expandCompactQh9Fields } from '../dataviewer/orbitals/library.mjs';
import { CONTROLLED_WATER_FIXTURE, CONTROLLED_WATER_FIXTURE_ID, installControlledProviderFixtures } from './dataviewer-provider-fixtures.mjs';
import { assertPublicElectronicInventory } from './public-electronic-rights-projection.mjs';
import { isPublicProfileVerification, isPublicPagesProfileCheck } from './public-profile-verification-identity.mjs';

// Keep all release and workstation guards ahead of loading the hosted browser.
assertHostedEnvironment();
const verificationScope = process.env.DATAVIEWER_VERIFY_SCOPE ?? 'live';
assert.ok(['live', 'controlled-static'].includes(verificationScope), 'DATAVIEWER_VERIFY_SCOPE must be exactly live or controlled-static');
const baseUrl = process.env.PAGES_URL;
const publicProfile = process.env.DATAVIEWER_PUBLIC_RIGHTS_PROFILE !== undefined;
if (publicProfile) {
  assert.equal(process.env.DATAVIEWER_PUBLIC_RIGHTS_PROFILE, 'al-only-v1');
  assert.ok(isPublicProfileVerification(process.env) || isPublicPagesProfileCheck(process.env), 'exact hosted public profile identity required');
  assert.equal(verificationScope, 'controlled-static', 'public lattice qualification is controlled-static only');
  assert.ok(!baseUrl, 'published-origin numerical qualification remains a separate review');
}
const expectedCommit = process.env.EXPECTED_SOURCE_COMMIT;
const expectedRepository = process.env.GITHUB_REPOSITORY;
const expectedRef = process.env.GITHUB_REF;
const expectedRunId = process.env.GITHUB_RUN_ID;
const expectedAttempt = process.env.GITHUB_RUN_ATTEMPT;
const browserChannel = process.env.BROWSER_CHANNEL || null;
const runnerImageVersion = process.env.ImageVersion || process.env.RUNNER_IMAGE_VERSION || null;
assert.ok(browserChannel === null || browserChannel === 'chrome', 'BROWSER_CHANNEL only permits the pinned preinstalled Chrome channel');
const reviewedChromeImages = new Map([
  ['20261122.23.1', { browserVersion: '158.0.8127.36', manifestUrl: 'https://github.com/actions/runner-images/blob/ubuntu24/20261122.23/images/ubuntu/Ubuntu2404-Readme.md' }],
  ['20261129.29.1', { browserVersion: '158.0.8127.88', manifestUrl: 'https://github.com/actions/runner-images/blob/ubuntu24/20261129.29/images/ubuntu/Ubuntu2404-Readme.md' }],
]);
const runnerImageAliases = new Map([
  ['20261122.23', '20261122.23.1'], ['20261129.29', '20261129.29.1'],
]);
if (baseUrl) {
  assert.match(expectedCommit || '', /^[a-f0-9]{40}$/iu, 'a Pages check must bind to EXPECTED_SOURCE_COMMIT');
  assert.equal(expectedRepository, 'wowo515151/crystal-developer', 'Pages verification is pinned to the expected repository');
  const pageUrl = new URL(baseUrl);
  assert.equal(pageUrl.protocol, 'https:');
  assert.equal(pageUrl.origin, 'https://wowo515151.github.io', 'Pages verifier origin is fixed');
  assert.equal(pageUrl.pathname.replace(/\/+$/u, ''), '/crystal-developer', 'Pages verifier project path is fixed');
  assert.equal(pageUrl.username + pageUrl.password + pageUrl.search + pageUrl.hash, '', 'Pages URL cannot carry credentials or extra URL state');
}
const { chromium } = await import('playwright');

const sha256 = value => createHash('sha256').update(value).digest('hex');
const exactUrlPattern = value => new RegExp(`^${value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}$`, 'u');
const targetRoot = path.resolve('dist');
const evidencePath = path.resolve(verificationScope === 'controlled-static'
  ? 'dataviewer-evidence/upgrade-controlled-static.json' : 'dataviewer-evidence/upgrade.json');
const imageDirectory = path.resolve(verificationScope === 'controlled-static'
  ? 'dataviewer-evidence/controlled-static-render-images' : 'dataviewer-evidence/render-images');
const evidence = {
  schema: 1, state: 'running', verificationScope, url: baseUrl ?? null, startedAt: new Date().toISOString(), checks: [], pagesGetRetries: [], pagesGetRetryOverflow: 0,
  sourceSearches: [], orbitalLoads: [], renderImages: [], limitations: [
    'Live provider results describe this hosted run; provider contents and availability can change.',
    'The verifier checks source attribution, retrieved bytes, UI geometry, plotted values and rendered pixels. It does not run or validate an electronic-structure solver.',
    'NOMAD OPTIMADE structure searches and electronic archive reads have shown intermittent provider timeouts. Prior successful structure and bands/DOS UI receipts are retained alongside current timeout observations; a timeout is not treated as permanent provider failure.'
  ]
};
let server, browser, page, mobilePage;
const networkObservations = [];
const controlledRouteObservations = [];
let activeSearchContext = null;
let recentSearchContext = null;
let activeMockFixture = null;
let controlledProviderFixtures = null;

function save() {
  mkdirSync(path.dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
}
function check(name, detail = {}) { evidence.checks.push({ name, state: 'passed', ...detail }); save(); }
function saveImage(name, bytes) {
  assert.match(name, /^[a-z0-9-]+\.png$/u);
  assert.ok(RENDER_IMAGE_BUDGET_NAMES.includes(name), `screenshot name is outside the reviewed finite image budget: ${name}`);
  assert.ok(bytes.length > 0 && bytes.length <= 8 * 1024 * 1024, 'retained screenshot is empty or exceeds the 8 MiB evidence limit');
  recordRenderImage(evidence.renderImages, name, { bytes: bytes.length, sha256: sha256(bytes) });
  mkdirSync(imageDirectory, { recursive: true }); writeFileSync(path.join(imageDirectory, name), bytes);
  save();
}
const canvasPng = async locator => Buffer.from((await locator.evaluate(canvas => canvas.toDataURL('image/png'))).split(',')[1], 'base64');

function compareCameraPixels(beforeBytes, afterBytes) {
  const before = decodePngRgb(beforeBytes), after = decodePngRgb(afterBytes);
  assert.deepEqual([after.width, after.height, after.channels], [before.width, before.height, before.channels], 'camera reset screenshots must have identical geometry');
  let changedPixels = 0, maxChannelDelta = 0, totalMaxPixelDelta = 0;
  const pixelCount = before.width * before.height;
  for (let pixel = 0; pixel < pixelCount; pixel++) {
    const offset = pixel * before.channels; let pixelDelta = 0;
    for (let channel = 0; channel < 3; channel++) {
      const delta = Math.abs(before.pixels[offset + channel] - after.pixels[offset + channel]);
      maxChannelDelta = Math.max(maxChannelDelta, delta); pixelDelta = Math.max(pixelDelta, delta);
    }
    if (pixelDelta > 0) changedPixels++;
    totalMaxPixelDelta += pixelDelta;
  }
  return { width: before.width, height: before.height, changedPixels, maxChannelDelta,
    meanMaxChannelDeltaRaw: totalMaxPixelDelta / pixelCount };
}

async function captureStableCanvas(locator, { maskOverlay = false, attempts = 12 } = {}) {
  const mask = maskOverlay ? await page.addStyleTag({ content: '.viewer-overlay{visibility:hidden!important}' }) : null;
  let priorHash = null, bytes = null;
  try {
    for (let attempt = 1; attempt <= attempts; attempt++) {
      bytes = await locator.screenshot();
      const hash = sha256(bytes);
      if (hash === priorHash) return { bytes, sha256: hash, stable: true, captures: attempt };
      priorHash = hash;
      await page.waitForTimeout(80);
    }
    return { bytes, sha256: priorHash, stable: false, captures: attempts };
  } finally {
    if (mask) await mask.evaluate(style => style.remove());
  }
}

async function fetchBounded(url, maximumBytes = 32 * 1024 * 1024) {
  const target = new URL(url);
  const isOwnPagesGet = Boolean(baseUrl) && target.origin === 'https://wowo515151.github.io'
    && (target.pathname === '/crystal-developer' || target.pathname.startsWith('/crystal-developer/'));
  let response = await fetch(target, { redirect: 'error', signal: AbortSignal.timeout(20_000) });
  if (isOwnPagesGet && [502, 503, 504].includes(response.status)) {
    const retryAfter = response.headers.get('retry-after');
    let waitMs = 1000;
    if (retryAfter != null && retryAfter.trim() !== '') {
      const value = retryAfter.trim();
      if (/^\d{1,6}$/u.test(value)) waitMs = Number(value) * 1000;
      else {
        const date = Date.parse(value);
        waitMs = Number.isFinite(date) ? Math.max(0, date - Date.now()) : null;
      }
    }
    const retryEvidence = { path: target.pathname, firstStatus: response.status, retryAfter,
      waitMs, retried: false, retryStatus: null };
    if (evidence.pagesGetRetries.length < 64) evidence.pagesGetRetries.push(retryEvidence);
    else evidence.pagesGetRetryOverflow++;
    save();
    if (waitMs == null || waitMs > 5000) {
      throw new Error(`Published Pages GET returned ${response.status}; Retry-After ${retryAfter ?? '(invalid)'} exceeds the 5 second recovery bound. Rerun the read-only deployed check after the origin recovers.`);
    }
    retryEvidence.retried = true; save();
    if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, waitMs));
    response = await fetch(target, { redirect: 'error', signal: AbortSignal.timeout(20_000) });
    retryEvidence.retryStatus = response.status; save();
  }
  if (!response.ok) throw new Error(`GET ${new URL(url).pathname}: HTTP ${response.status}`);
  const claimed = Number(response.headers.get('content-length') || 0);
  if (claimed && claimed > maximumBytes) {
    evidence.boundaryFailure = { url: target.href, status: response.status, claimedContentLength: claimed,
      maximumBytes, contentType: response.headers.get('content-type') || null };
    save();
    throw new Error(`GET ${target.href} declared Content-Length ${claimed} bytes; verifier bound is ${maximumBytes} bytes`);
  }
  const reader = response.body.getReader(), chunks = []; let length = 0;
  for (;;) { const { value, done } = await reader.read(); if (done) break; length += value.byteLength;
    if (length > maximumBytes) { await reader.cancel(); assert.fail('response exceeds verifier byte bound'); } chunks.push(Buffer.from(value)); }
  return { response, bytes: Buffer.concat(chunks, length) };
}

function serveLocalDist() {
  assert.ok(existsSync(path.join(targetRoot, 'index.html')), 'hosted packaged dist is required for local HTTP verification');
  const rootStat = lstatSync(targetRoot); assert.ok(rootStat.isDirectory() && !rootStat.isSymbolicLink(), 'dist root must be an ordinary directory');
  server = createServer((request, response) => {
    let pathname;
    try { pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname); } catch { response.writeHead(400).end(); return; }
    const normalized = path.posix.normalize(pathname.replace(/^\/+/, ''));
    const relative = normalized.startsWith('crystal-developer/') ? normalized.slice('crystal-developer/'.length) : normalized;
    const file = path.resolve(targetRoot, relative.endsWith('/') ? `${relative}index.html` : relative || 'index.html');
    if (!['GET', 'HEAD'].includes(request.method) || relative.startsWith('..') || relative.includes('\\') || !file.startsWith(targetRoot + path.sep)) { response.writeHead(400).end(); return; }
    try {
      const stat = lstatSync(file); if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('not an ordinary file');
      const bytes = readFileSync(file), ext = path.extname(file).toLowerCase();
      const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.cube': 'text/plain', '.dx': 'text/plain', '.xyz': 'text/plain', '.gz': 'application/gzip', '.wasm': 'application/wasm', '.txt': 'text/plain' };
      response.writeHead(200, { 'content-type': `${types[ext] || 'application/octet-stream'}; charset=utf-8`, 'cache-control': 'no-store', 'content-length': bytes.length });
      if (request.method === 'HEAD') response.end(); else response.end(bytes);
    } catch { response.writeHead(404).end(); }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}/crystal-developer/`)));
}

function parseCube(text) {
  const lines = text.replace(/\r\n?/gu, '\n').split('\n'); assert.ok(lines.length > 7, 'CUBE header or values are missing');
  const header = lines[2].trim().split(/\s+/u).map(Number), signedAtoms = header[0];
  assert.ok(Number.isSafeInteger(signedAtoms) && Math.abs(signedAtoms) > 0, 'CUBE atom count is invalid');
  const dimensions = [], axes = []; let unit = null;
  for (let i = 0; i < 3; i++) { const row = lines[3 + i].trim().split(/\s+/u).map(Number), n = row[0];
    assert.ok(Number.isSafeInteger(n) && n !== 0 && row.slice(1, 4).every(Number.isFinite), 'CUBE grid row is invalid');
    if (unit !== null) assert.equal(unit, n < 0 ? 'angstrom' : 'bohr', 'CUBE grid units are mixed');
    unit = n < 0 ? 'angstrom' : 'bohr'; dimensions.push(Math.abs(n)); axes.push(row.slice(1, 4)); }
  const atomCount = Math.abs(signedAtoms); let valueStart = 6 + atomCount, datasets = 1;
  const atomSymbols = ['', 'H','He','Li','Be','B','C','N','O','F','Ne','Na','Mg','Al','Si','P','S','Cl','Ar','K','Ca','Sc','Ti','V','Cr','Mn','Fe','Co','Ni','Cu','Zn','Ga','Ge','As','Se','Br','Kr','Rb','Sr','Y','Zr','Nb','Mo','Tc','Ru','Rh','Pd','Ag','Cd','In','Sn','Sb','Te','I','Xe','Cs','Ba','La','Ce','Pr','Nd','Pm','Sm','Eu','Gd','Tb','Dy','Ho','Er','Tm','Yb','Lu','Hf','Ta','W','Re','Os','Ir','Pt','Au','Hg','Tl','Pb','Bi','Po','At','Rn','Fr','Ra','Ac','Th','Pa','U','Np','Pu','Am','Cm','Bk','Cf','Es','Fm','Md','No','Lr','Rf','Db','Sg','Bh','Hs','Mt','Ds','Rg','Cn','Nh','Fl','Mc','Lv','Ts','Og'];
  const atomUnitScale = unit === 'bohr' ? 0.529177210903 : 1;
  const atoms = lines.slice(6, 6 + atomCount).map((line, index) => {
    const row = line.trim().split(/\s+/u).map(Number), atomicNumber = Math.abs(Math.trunc(row[0]));
    assert.ok(row.length >= 5 && Number.isSafeInteger(atomicNumber) && atomSymbols[atomicNumber] && row.slice(2,5).every(Number.isFinite), `CUBE atom ${index + 1} is invalid`);
    return { element: atomSymbols[atomicNumber], position: row.slice(2,5).map(value => value * atomUnitScale) };
  });
  if (signedAtoms < 0) { const ids = lines[valueStart]?.trim().split(/\s+/u).map(Number); assert.ok(ids && ids[0] >= 1 && ids[0] <= 64 && ids.length >= ids[0] + 1); datasets = ids[0]; valueStart++; }
  const tokens = lines.slice(valueStart).join(' ').trim().split(/\s+/u).filter(Boolean), voxelCount = dimensions.reduce((a,b) => a*b, 1);
  assert.equal(tokens.length, voxelCount * datasets, 'CUBE samples do not match grid dimensions'); let min = Infinity, max = -Infinity;
  for (const token of tokens) { const value = Number(token); assert.ok(Number.isFinite(value), 'CUBE contains a nonfinite sample'); min = Math.min(min, value); max = Math.max(max, value); }
  const gridScale = unit === 'bohr' ? 0.529177210903 : 1;
  return { atomCount, atoms, dimensions, axes: axes.map(axis => axis.map(value => value * gridScale)),
    origin: lines[2].trim().split(/\s+/u).slice(1, 4).map(Number).map(value => value * gridScale), voxelCount, datasets, min, max };
}

function assertGeometryMatchesCube(geometry, cube, label) {
  const lines = geometry.data.replace(/\r\n?/gu, '\n').trimEnd().split('\n');
  const count = Number(lines[0]); assert.equal(count, cube.atoms.length, `${label} CUBE atom block and XYZ geometry counts differ`);
  for (let i = 0; i < count; i++) {
    const row = lines[i + 2].trim().split(/\s+/u), coords = row.slice(1,4).map(Number), atom = cube.atoms[i];
    assert.equal(row[0], atom.element, `${label} atom ${i + 1} element/order differs between CUBE and XYZ`);
    assert.ok(coords.length === 3 && coords.every((value, axis) => Number.isFinite(value) && Math.abs(value - atom.position[axis]) <= 2e-5),
      `${label} atom ${i + 1} position differs between CUBE and XYZ`);
  }
}

function assertVectorClose(actual, expected, label, tolerance = 2e-5) {
  assert.ok(Array.isArray(actual) && actual.length === expected.length, `${label} vector dimensions differ`);
  actual.forEach((value, index) => assert.ok(Number.isFinite(value) && Math.abs(value - expected[index]) <= tolerance,
    `${label} component ${index + 1} differs: ${value} vs ${expected[index]}`));
}

async function main() {
  const rootUrl = baseUrl ? new URL('/crystal-developer/', new URL(baseUrl).origin).href : await serveLocalDist();
  if (baseUrl) evidence.url = rootUrl;
  const releaseResponse = await fetchBounded(new URL('site-release.json', rootUrl), 2 * 1024 * 1024);
  const release = JSON.parse(releaseResponse.bytes.toString('utf8'));
  assert.equal(release.schema, 1); assert.equal(release.source?.repository, 'wowo515151/crystal-developer');
  if (expectedCommit) assert.equal(release.source.commit, expectedCommit, 'published source commit differs from this run');
  if (expectedRef) assert.equal(release.source.ref, expectedRef, 'published source ref differs from this run');
  if (expectedRunId) assert.equal(String(release.source.workflowRunId), expectedRunId, 'published workflow run differs from this run');
  if (expectedAttempt) assert.equal(String(release.source.workflowRunAttempt), expectedAttempt, 'published attempt differs from this run');
  const libraryRelease = release.orbitalLibrary;
  assert.ok(libraryRelease?.path === 'dataviewer/orbitals/library.json' && /^[a-f0-9]{64}$/iu.test(libraryRelease.sha256 || ''), 'site release must bind a hashed electronic-data manifest');
  assert.equal(libraryRelease.noSolvers, true, 'release must record that no solver was used');
  const manifestResponse = await fetchBounded(new URL(libraryRelease.path, rootUrl), 1_000_000);
  assert.equal(sha256(manifestResponse.bytes), libraryRelease.sha256, 'published source-acquired manifest hash differs from release');
  const manifest = expandCompactQh9Fields(JSON.parse(manifestResponse.bytes.toString('utf8')));
  assert.equal(manifest.schema, 1); assert.equal(manifest.sourceCommit, release.source.commit);
  assert.equal(manifest.sourceRepository, release.source.repository); assert.equal(manifest.sourceRef, release.source.ref);
  assert.equal(String(manifest.workflowRunId), String(release.source.workflowRunId));
  assert.equal(String(manifest.workflowRunAttempt), String(release.source.workflowRunAttempt));
  let archivedWater, aluminum, nioProjectors, nioField;
  if (publicProfile) {
    assertPublicElectronicInventory(manifest);
    assert.equal(manifest.datasets.length, 101);
    assert.equal(manifest.datasets.filter(dataset => dataset.providerId === 'cafes-qm9-spatial').length, 100);
    assert.equal(manifest.datasets.reduce((sum, dataset) => sum + dataset.fields.length, 0), 9338);
    aluminum = manifest.datasets.find(dataset => dataset.id === 'materials-cloud-al-neutral');
    assert.ok(aluminum?.provenance?.kind === 'retrieved-data');
    assert.ok(aluminum.source?.id && /^https:\/\//u.test(aluminum.source.url || '') && aluminum.source.doi
      && Array.isArray(aluminum.source.creators) && aluminum.source.creators.length);
    assert.ok(aluminum.provenance?.sourceUrl?.startsWith('https://') && aluminum.provenance.changes?.length);
    assert.ok(!manifest.datasets.some(dataset => dataset.providerId === 'archived-orbital-fields'
      || dataset.providerId === 'materials-cloud-nio-spin-projectors'));
    evidence.withheldElectronic = manifest.publicAvailability.withheld;
  } else {
  const cafesDatasets = manifest.datasets.filter(dataset => dataset.providerId === 'cafes-qm9-spatial');
  const baselineDatasets = manifest.datasets.filter(dataset => dataset.providerId !== 'cafes-qm9-spatial');
  assert.ok(Array.isArray(manifest.datasets) && manifest.datasets.length === 109 && cafesDatasets.length === 100 && baselineDatasets.length === 9,
    'manifest must retain the exact nine-dataset baseline plus the reviewed CAFES subset');
  assert.equal(baselineDatasets.filter(dataset => dataset.providerId === 'archived-orbital-fields').length, 7);
  assert.equal(baselineDatasets.filter(dataset => dataset.providerId === 'materials-cloud-electron-density').length, 1);
  assert.equal(baselineDatasets.filter(dataset => dataset.providerId === 'materials-cloud-nio-spin-projectors').length, 1);
  assert.equal(manifest.datasets.reduce((sum, dataset) => sum + dataset.fields.length, 0), 9_369);
  assert.ok(!manifest.datasets.some(dataset => dataset.providerId === 'iochem-bd-pubchemdft'),
    'the deferred ioChem prototype is not part of this release');
  const excludedAlumina = manifest.excludedDatasets?.find(item => String(item.formula).replace(/\s+/gu, '') === 'Al2O3');
  assert.ok(excludedAlumina, 'manifest must retain the unresolved Al2O3 source exclusion');
  assert.ok(excludedAlumina.atomicNumberZeroCount > 0 && excludedAlumina.referenceAtomicNumberZeroCount > 0,
    'excluded Al2O3 evidence must retain unresolved target/reference atomic-number-zero counts');
  assert.match(excludedAlumina.reason || '', /atomic number 0|Z=0/iu);
  assert.match(excludedAlumina.reason || '', /sapphire_relaxed\.xyz/iu);
  assert.ok(!manifest.datasets.some(dataset => dataset.providerId === 'materials-cloud-electron-density'
    && String(dataset.formula).replace(/\s+/gu, '') === 'Al2O3'), 'no unresolved Al2O3 field may be advertised as available');
  const releaseExclusion = release.orbitalLibrary?.excludedDatasets?.find(item => item.candidateId === excludedAlumina.candidateId);
  assert.ok(releaseExclusion, 'public release metadata must expose the excluded candidate and reason');
  assert.equal(releaseExclusion.reason, excludedAlumina.reason);
  archivedWater = manifest.datasets.find(dataset => dataset.providerId === 'archived-orbital-fields' && dataset.formula === 'H2O');
  assert.ok(archivedWater?.fields.some(field => field.quantity === 'orbital' && /HOMO/iu.test(field.label)), 'archived water HOMO field is required');
  const materialsCloudDatasets = manifest.datasets.filter(dataset => dataset.providerId === 'materials-cloud-electron-density' && dataset.provenance?.kind === 'retrieved-data');
  assert.ok(materialsCloudDatasets.length >= 1, 'the verified source-retrieved Materials Cloud Al density is required');
  aluminum = materialsCloudDatasets.find(dataset => String(dataset.formula).replace(/\s+/gu, '') === 'Al');
  assert.ok(aluminum, 'retrieved neutral aluminum density dataset is required');
  assert.equal(materialsCloudDatasets.length, 1, 'only the source-verified neutral Al density is currently indexed');
  assert.equal(manifest.datasets.filter(dataset => dataset.providerId === 'archived-orbital-fields').length, 7, 'all seven archived datasets remain available');
  assert.match(aluminum.license || aluminum.source?.license || '', /CC\s*BY\s*4\.0/iu, 'retrieved dataset must retain its CC BY 4.0 license');
  assert.ok(aluminum.source?.id && /^https:\/\//iu.test(aluminum.source.url || '') && aluminum.source.doi && Array.isArray(aluminum.source.creators) && aluminum.source.creators.length,
    'retrieved dataset must bind its source record, URL, DOI, and creators');
  assert.ok(aluminum.provenance?.sourceUrl?.startsWith('https://') && typeof aluminum.provenance.changes === 'string' && aluminum.provenance.changes.length,
    'retrieval provenance must retain source URL and sampling changes');
  nioProjectors = manifest.datasets.find(dataset => dataset.providerId === 'materials-cloud-nio-spin-projectors'
    && String(dataset.formula).replace(/\s+/gu, '') === 'NiO');
  assert.ok(nioProjectors, 'the selected CC BY Materials Cloud NiO projector field must be in the source-locked manifest');
  assert.equal(nioProjectors.id, 'materialscloud-nio-down-projectors');
  assert.equal(nioProjectors.source?.id, '8ag45-80d77'); assert.match(nioProjectors.source?.doi || '', /10\.24435\/materialscloud:zb-sz/iu);
  assert.match(nioProjectors.license || nioProjectors.source?.license || '', /CC\s*BY\s*4\.0/iu);
  const nioGeometryLines = nioProjectors.geometry.data.trimEnd().split(/\r?\n/u);
  assert.equal(Number(nioGeometryLines[0]), 572, 'NiO field geometry must retain the full 572-atom CUBE frame');
  const nioElements = nioGeometryLines.slice(2).map(line => line.trim().split(/\s+/u)[0]);
  assert.equal(nioElements.filter(element => element === 'Ni').length, 308);
  assert.equal(nioElements.filter(element => element === 'O').length, 264);
  nioField = nioProjectors.fields.find(field => field.id === 'nio-dn-00001');
  assert.ok(nioField, 'selected source member must resolve to the stable NiO field ID');
  assert.equal(nioField.sourceMember, 'linscott-2026-dftuv-is-equivalent-version-1/NiO/01-wannierization/04-wannierize-down/03-w90/NiO.dn_00001.cube');
  assert.equal(nioField.sourceMemberSHA256, 'f1d1f75058ee63e7d6c66adc43ca98f83c1b04073d6f5b0974293ef02f10a967');
  assert.equal(nioField.geometryFrameSHA256, '42c9063c2a4ff3f9cf312e8412212d2cdba36b8b01ad442edae6332e3e9dcb9e');
  assert.equal(nioProjectors.provenance?.sourceMemberSHA256, nioField.sourceMemberSHA256);
  assert.equal(nioField.quantity, 'orbital'); assert.equal(nioField.orbitalKind, 'wannier-function-projector');
  assert.equal(nioField.displayLabel, 'NiO spin-down Wannier/projector field 1 (as deposited)');
  assert.equal(nioField.rawDeclaredScalarUnits, null); assert.equal(nioField.units, 'source units (not supplied)');
  assert.equal(nioField.unitsUnknown, true); assert.equal(nioField.probabilityAllowed, false);
  assert.ok(nioField.grid?.size?.reduce((a, b) => a * b, 1) <= 300_000, 'sampled NiO grid must fit the bounded interactive renderer');
  }

  evidence.deferredSources = [{ sourceId: 'iochem-bd-pubchemdft', status: 'not-included-in-release', furtherRequests: 0,
    note: publicProfile
      ? 'The public baseline retains only reviewed Al density. No ioChem payload is acquired or requested.'
      : 'The reviewed nine-dataset baseline is retained. A prior one-case stored-MO prototype remains historical evidence; no ioChem density was acquired and this release makes no ioChem payload requests.' }];

  const verifiedFields = [];
  const storedGaussianPayloadCache = new Map();
  for (const dataset of manifest.datasets) {
    const geometryBytes = Buffer.from(dataset.geometry?.data || '', 'utf8');
    assert.ok(geometryBytes.length > 0 && geometryBytes.length <= 2 * 1024 * 1024);
    assert.equal(sha256(geometryBytes), dataset.geometry.sha256, `${dataset.id} source geometry hash mismatch`);
    assert.equal(dataset.geometry.units, 'angstrom');
    assert.ok(Array.isArray(dataset.fields) && dataset.fields.length);
    for (const field of dataset.fields) {
      assert.ok(['orbital','electron-density','valence-electron-density'].includes(field.quantity));
      assert.match(field.sha256 || '', /^[a-f0-9]{64}$/iu); assert.match(field.textSHA256 || '', /^[a-f0-9]{64}$/iu);
      assert.ok(Number.isSafeInteger(field.bytes) && field.bytes > 0 && field.bytes <= 32 * 1024 * 1024);
      assert.ok(typeof field.file === 'string' && !field.file.startsWith('/') && !field.file.includes('\\') && field.file.split('/').every(part => part && part !== '.' && part !== '..'));
      if (dataset.providerId === 'cafes-qm9-spatial') {
        assert.ok(field.evaluator?.type === 'stored-qh9-rhf-mo' || field.evaluator?.type === 'stored-qh9-ccsd-density');
        assert.equal(field.evaluator.sourceItemId, dataset.source.moleculeId);
        assert.equal(field.evaluator.sourceSampleId, dataset.source.sampleId);
        assert.equal(field.evaluator.sourceShardSHA256, dataset.source.shardSHA256);
        assert.equal(field.evaluator.geometryFrameSHA256, dataset.geometry.frameSHA256);
        verifiedFields.push({ datasetId: dataset.id, fieldId: field.id, quantity: field.quantity, bytes: field.bytes,
          sha256: field.sha256, verification: 'manifest identity; payload bytes and interactive rendering checked by CAFES package and UI suites' });
        continue;
      }
      const encodedPath = field.file.split('/').map(encodeURIComponent).join('/');
      let decoded = storedGaussianPayloadCache.get(field.file);
      if (!decoded) {
        const { bytes } = await fetchBounded(new URL(`dataviewer/orbitals/${encodedPath}`, rootUrl), field.bytes + 1);
        assert.equal(bytes.length, field.bytes, `${dataset.id}/${field.id} retrieved bytes differ from manifest`);
        assert.equal(sha256(bytes), field.sha256, `${dataset.id}/${field.id} compressed hash mismatch`);
        decoded = field.compression === 'gzip' ? gunzipSync(bytes, { maxOutputLength: 32 * 1024 * 1024 }) : bytes;
        assert.equal(decoded.length, field.textBytes); assert.equal(sha256(decoded), field.textSHA256);
        if (field.evaluator?.type === 'stored-gaussian-sp-mo') storedGaussianPayloadCache.set(field.file, decoded);
      }
      const cube = parseCube(decoded.toString('ascii'));
      assert.deepEqual(cube.dimensions, field.grid.size); assert.ok(cube.max > 0 || cube.min < 0);
      assertGeometryMatchesCube(dataset.geometry, cube, `${dataset.id}/${field.id}`);
      if (dataset === aluminum) assert.equal(field.quantity, 'electron-density', 'retrieved aluminum field must be density, never an orbital');
      verifiedFields.push({ datasetId: dataset.id, fieldId: field.id, quantity: field.quantity, bytes: field.bytes, sha256: field.sha256,
        dimensions: cube.dimensions, gridOriginAngstrom: cube.origin, gridAxesAngstrom: cube.axes, atomCount: cube.atomCount });
    }
  }
  assert.ok(aluminum.fields.some(field => field.quantity === 'electron-density'));
  assert.equal(libraryRelease.datasetCount, manifest.datasets.length);
  assert.equal(libraryRelease.fieldCount, verifiedFields.length);
  evidence.source = { repository: manifest.sourceRepository, ref: manifest.sourceRef, commit: manifest.sourceCommit,
    workflowRunId: manifest.workflowRunId, workflowRunAttempt: String(manifest.workflowRunAttempt) };
  evidence.library = { path: libraryRelease.path, sha256: libraryRelease.sha256, datasetCount: manifest.datasets.length,
    fieldCount: verifiedFields.length, archivedWaterDataset: archivedWater?.id ?? null,
    materialsCloud: { datasetId: aluminum.id, sourceId: aluminum.source.id, doi: aluminum.source.doi, license: aluminum.license || aluminum.source.license, fields: aluminum.fields.map(field => field.id) } };
  check('source-acquired-manifest-source-identity-and-volume-hashes', { verifiedFields: verifiedFields.length });

  browser = await chromium.launch({ headless: true, ...(browserChannel ? { channel: browserChannel } : {}), args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  const browserVersion = browser.version();
  const browserImage = [...reviewedChromeImages.values()].find(image => image.browserVersion === browserVersion);
  if (browserChannel === 'chrome') {
    assert.ok(browserImage, `preinstalled Google Chrome ${browserVersion} is not in the reviewed runner image allowlist`);
    if (runnerImageVersion) {
      const normalizedRunnerImageVersion = runnerImageVersion.replace(/^ubuntu24\//u, '').replace(/\/$/u, '');
      const canonicalRunnerImageVersion = runnerImageAliases.get(normalizedRunnerImageVersion) || normalizedRunnerImageVersion;
      const reviewedImage = reviewedChromeImages.get(canonicalRunnerImageVersion);
      assert.ok(reviewedImage, `hosted runner image ${runnerImageVersion} is not in the reviewed image allowlist`);
      assert.equal(browserVersion, reviewedImage.browserVersion, 'Google Chrome version does not match the reported runner image');
    }
  }
  evidence.browser = { channel: browserChannel || 'playwright-chromium', version: browserVersion,
    runnerImageVersion, runnerImageIdentityAvailable: Boolean(runnerImageVersion),
    officialRunnerManifestUrl: browserChannel === 'chrome' ? browserImage?.manifestUrl || null : null };
  save();
  const pageErrors = [], consoleErrors = [];
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, acceptDownloads: true });
  page.on('pageerror', error => pageErrors.push(String(error.message).slice(0, 300)));
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(String(message.text()).slice(0, 300)); });
  page.on('response', response => {
    if (networkObservations.length >= 160) return;
    try { const url = new URL(response.url()); if (url.protocol === 'https:' && !url.hostname.endsWith('github.io')) networkObservations.push({ kind: 'response', host: url.host, path: url.pathname.slice(0, 180), status: response.status(), ...(url.hostname === 'pubchem.ncbi.nlm.nih.gov' && /\/SDF$/u.test(url.pathname) ? { recordType: url.searchParams.get('record_type'), retryAfter: response.headers()['retry-after'] || null } : {}), search: activeSearchContext || recentSearchContext, mockFixture: activeMockFixture }); } catch { /* ignore non-URL browser responses */ }
  });
  page.on('requestfailed', request => {
    if (networkObservations.length >= 160) return;
    try { const url = new URL(request.url()); if (url.protocol === 'https:' && !url.hostname.endsWith('github.io')) networkObservations.push({ kind: 'requestfailed', host: url.host, path: url.pathname.slice(0, 180), method: request.method(), failure: request.failure()?.errorText?.slice(0, 160) || null, search: activeSearchContext || recentSearchContext, mockFixture: activeMockFixture }); } catch { /* ignore non-URL browser requests */ }
  });
  if (verificationScope === 'controlled-static') {
    activeMockFixture = CONTROLLED_WATER_FIXTURE_ID;
    controlledProviderFixtures = await installControlledProviderFixtures(page, {
      applicationOrigin: new URL(rootUrl).origin, getFixtureId: () => activeMockFixture,
    });
  }
  await page.goto(new URL('dataviewer/', rootUrl).href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.locator('#viewer-host canvas').first().waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForFunction(() => window.__dataViewer?.getState()?.status === 'rendered', null, { timeout: 30_000 });
  await page.locator('#source-list [data-source-id]').first().waitFor({ state: 'visible', timeout: 30_000 });
  const frame = await page.locator('.viewer-frame').boundingBox();
  assert.ok(frame && frame.height >= 540, `1440×1000 viewer should be large, got ${JSON.stringify(frame)}`);
  assert.equal(await page.locator('#orbital-panel').getAttribute('open'), null, 'volume drawer must start collapsed');
  assert.equal(await page.locator('.viewer-column #orbital-panel').count(), 0, 'the old large field panel must not sit below the viewer');
  assert.ok(await page.locator('.details-panel #orbital-panel').count() === 1, 'volume controls must be in the right details drawer');
  const capabilitySnapshot = await page.evaluate(async () => {
    const appScript = [...document.scripts].find(script => script.type === 'module' && new URL(script.src).pathname.endsWith('/app.mjs'));
    if (!appScript) throw new Error('Could not locate the loaded app module for version-bound client inspection.');
    const version = new URL(appScript.src).search;
    const clientsUrl = new URL(`./clients/index.mjs${version}`, location.href);
    const { sources } = await import(clientsUrl.href);
    const expected = {}, matterverse = sources.find(source => source.id === 'optimade-matterverse');
    for (const kind of ['structures','crystals','electronic','volumes']) {
      const tag = kind === 'structures' ? 'structure' : kind === 'crystals' ? 'crystal' : kind === 'volumes' ? 'volume' : 'electronic';
      expected[kind] = sources.filter(source => source.supported !== false && source.available !== false && source.capabilities?.includes(tag)).map(source => source.id).sort();
    }
    const alexandria = sources.find(source => source.id === 'optimade-alexandria');
    const odbx = sources.filter(source => ['optimade-odbx-gnome', 'optimade-odbx-misc'].includes(source.id));
    return { expected,
      matterverse: matterverse ? { id: matterverse.id, available: matterverse.available !== false, unavailableReason: matterverse.unavailableReason || null } : null,
      alexandria: alexandria ? { id: alexandria.id, available: alexandria.available !== false, unavailableReason: alexandria.unavailableReason || null } : null,
      odbx: odbx.map(source => ({ id: source.id, available: source.available !== false, unavailableReason: source.unavailableReason || null })) };
  });
  const capabilityIds = capabilitySnapshot.expected;
  assert.deepEqual(capabilitySnapshot.matterverse, { id: 'optimade-matterverse', available: false,
    unavailableReason: 'Normal UI exact-ID search for verified candidate mv-31000000 timed out at 12 seconds in hosted run 47044775061. Hidden after this single UI attempt; no further query was sent.' },
  'the single normal-UI Matterverse exact-ID timeout must be disclosed and hidden pending later review');
  evidence.sourceAvailabilityObservations = [{ sourceId: 'optimade-matterverse', recordId: 'mv-31000000', priorMetadataOnlySiteCount: 28,
    uiRunId: '47044775061', uiOutcome: 'bounded 12-second explicit exact-ID timeout', modelPreserved: true, availability: 'hidden', furtherQueries: 0 }];
  check('matterverse-hidden-after-single-explicit-ui-timeout', evidence.sourceAvailabilityObservations[0]);
  const alexandriaReason = 'A fresh published-Pages UI search for diamond failed with browser net::ERR_FAILED and no HTTP response in run 47054743322; this does not distinguish browser networking from provider/CORS. Earlier Si and SiO2 UI searches loaded and rendered in run 46952665312, so this is an intermittent observation. Hidden pending a later review; no further query was sent.';
  assert.deepEqual(capabilitySnapshot.alexandria, { id: 'optimade-alexandria', available: false, unavailableReason: alexandriaReason },
    'Alexandria must be hidden after the fresh no-response UI failure while retaining its prior successful observations');
  evidence.sourceAvailabilityObservations.push({ sourceId: 'optimade-alexandria', query: 'diamond', uiRunId: '47054743322', uiOutcome: 'net::ERR_FAILED without HTTP response',
    priorSuccessfulUiRunId: '46952665312', priorSuccessfulQueries: ['Si', 'SiO2'], availability: 'hidden', furtherQueries: 0, cause: 'unknown' });
  check('alexandria-hidden-after-fresh-no-response-with-prior-success-retained', evidence.sourceAvailabilityObservations.at(-1));
  const odbxReason = 'Temporarily hidden after strict TLS validation failed with ERR_CERT_DATE_INVALID: the validly matched Let’s Encrypt YE1 certificate expired 2026-12-03T14:16:56Z (run 47160555353). No HTTP request was sent. A human operator directed us to move on; restore only after a normal valid-certificate connection is verified.';
  assert.deepEqual(capabilitySnapshot.odbx, ['optimade-odbx-gnome', 'optimade-odbx-misc'].map(id => ({
    id, available: false, unavailableReason: odbxReason,
  })), 'both ODBX collections stay hidden after the same strict certificate failure');
  evidence.sourceAvailabilityObservations.push(...capabilitySnapshot.odbx.map(item => ({ sourceId: item.id,
    uiRunId: '47160555353', uiOutcome: 'strict certificate date validation failed before HTTP',
    certificateIssuer: 'Let’s Encrypt YE1', certificateExpiresAt: '2026-12-03T14:16:56Z',
    priorSuccessfulUiRunId: '47044775061', availability: 'deferred-hidden', furtherQueries: 0,
    reason: item.unavailableReason })));
  check('odbx-hidden-after-measured-expired-certificate-with-history-preserved', evidence.sourceAvailabilityObservations.slice(-2));
  async function ensureSearchWorkspace(targetPage = page) {
    if (await targetPage.locator('#results-tab').getAttribute('aria-selected') === 'true') {
      const editSearch = targetPage.locator('#edit-search');
      if (await editSearch.isVisible()) await editSearch.click();
    }
    if (await targetPage.locator('#search-tab').getAttribute('aria-selected') !== 'true') await targetPage.locator('#search-tab').click();
    assert.equal(await targetPage.locator('#search-tab').getAttribute('aria-selected'), 'true', 'visible Search navigation must complete before changing search controls');
  }
  for (const kind of ['structures','crystals','electronic','volumes']) {
    await ensureSearchWorkspace();
    await page.locator('#data-kind').selectOption(kind);
    const visible = await page.locator('#source-list [data-source-id]').evaluateAll(nodes => nodes.map(node => node.dataset.sourceId).sort());
    assert.deepEqual(visible, capabilityIds[kind], `${kind} filter must exactly match available source capability tags`);
    assert.equal(Number(await page.locator('#source-count').innerText()), visible.length);
  }
  const expectedActiveSourceIds = [...new Set(Object.values(capabilityIds).flat())].sort();
  const loadedSourceIds = new Set();
  const intermittentSourceOutcomes = new Map();
  const noHttpSourceOutcomes = new Map();
  const blockingSourceFailures = [];
  await ensureSearchWorkspace();
  await page.locator('#data-kind').selectOption('structures');
  assert.equal(await page.locator('#search-tab').getAttribute('role'), 'tab');
  assert.equal(await page.locator('#results-tab').getAttribute('role'), 'tab');
  assert.equal(await page.locator('#results-pane').getAttribute('role'), 'tabpanel');
  check('default-closed-volume-drawer-large-viewer-and-capability-filtered-sources', { frame, capabilityIds });

  async function selectSource(id, kind) {
    await ensureSearchWorkspace();
    if (kind && await page.locator('#data-kind').inputValue() !== kind) await page.locator('#data-kind').selectOption(kind);
    const row = page.locator(`#source-list [data-source-id="${id}"]`);
    await row.waitFor({ state: 'visible', timeout: 15_000 });
    if (await row.getAttribute('aria-pressed') !== 'true') await row.click();
    assert.equal(await row.getAttribute('aria-pressed'), 'true', `${id} must be selected`);
  }
  async function search(query, id, kind, timeoutMs = 35_000) {
    const before = await page.evaluate(() => { const state = window.__dataViewer.getState(); return { recordId: state.recordId, atomCount: state.atomCount }; });
    await selectSource(id, kind); await page.locator('#query').fill(query);
    const context = { stage: 'visible UI search', query: String(query).slice(0, 100), sourceId: id, kind };
    recentSearchContext = context;
    activeSearchContext = context;
    try {
      await page.locator('#search-form button[type="submit"]').click();
      await page.waitForFunction(() => document.querySelector('#search-status')?.textContent !== 'Searching available sources…'
        && document.querySelector('#cancel-search')?.hidden === true, null, { timeout: timeoutMs });
    } finally { if (activeSearchContext === context) activeSearchContext = null; }
    assert.equal(await page.locator('#results-tab').getAttribute('aria-selected'), 'true', 'search must show the Results workspace automatically');
    assert.equal(await page.locator('#results-pane').isVisible(), true, 'results pane must be visible after search');
    await page.waitForFunction(() => document.activeElement?.id === 'results-heading', null, { timeout: 5_000 });
    const layout = await page.evaluate(() => ({ pane: document.querySelector('#results-pane').getBoundingClientRect().toJSON(),
      titleSize: parseFloat(getComputedStyle(document.querySelector('.result-title') || document.querySelector('#results-heading')).fontSize),
      metaSize: parseFloat(getComputedStyle(document.querySelector('.result-meta') || document.querySelector('#search-status')).fontSize),
      viewer: document.querySelector('.viewer-frame').getBoundingClientRect().toJSON(), state: window.__dataViewer.getState() }));
    assert.ok(layout.pane.height >= 500, `results pane must use available desktop height: ${JSON.stringify(layout.pane)}`);
    assert.ok(layout.titleSize >= 14 && layout.metaSize >= 12, 'result titles and metadata must be readable');
    assert.ok(layout.viewer.height >= 540, 'opening results must preserve the large 3D viewer');
    assert.equal(layout.state.recordId, before.recordId, 'search must preserve the active source record');
    assert.equal(layout.state.atomCount, before.atomCount, 'search must preserve the active model');
    if (!evidence.resultsWorkspace) evidence.resultsWorkspace = { desktopPane: layout.pane, titleFontPx: layout.titleSize, metadataFontPx: layout.metaSize, viewerFrame: layout.viewer };
    return page.locator('#result-list .result-card');
  }
  async function searchAllSources(query, kind, timeoutMs = 60_000) {
    await ensureSearchWorkspace();
    if (kind && await page.locator('#data-kind').inputValue() !== kind) await page.locator('#data-kind').selectOption(kind);
    const all = page.locator('#source-list .source-row').filter({ hasText: 'All available sources' });
    await all.waitFor({ state: 'visible', timeout: 15_000 });
    if (await all.getAttribute('aria-pressed') !== 'true') await all.click();
    assert.equal(await all.getAttribute('aria-pressed'), 'true', 'all-source search must use every available source in this data type');
    const visibleBefore = { title: await page.locator('#model-title').innerText(), id: await page.locator('#detail-id').innerText(), atoms: await page.locator('#atom-count').innerText() };
    await page.locator('#query').fill(query);
    const context = { stage: 'visible UI search', query: String(query).slice(0, 100), sourceId: 'all', kind };
    recentSearchContext = context;
    activeSearchContext = context;
    try {
      await page.locator('#search-form button[type="submit"]').click();
      await page.waitForFunction(() => document.querySelector('#search-status')?.textContent !== 'Searching available sources…'
        && document.querySelector('#cancel-search')?.hidden === true, null, { timeout: timeoutMs });
    } finally { if (activeSearchContext === context) activeSearchContext = null; }
    assert.equal(await page.locator('#results-tab').getAttribute('aria-selected'), 'true');
    await page.waitForFunction(() => document.activeElement?.id === 'results-heading', null, { timeout: 5_000 });
    assert.deepEqual({ title: await page.locator('#model-title').innerText(), id: await page.locator('#detail-id').innerText(), atoms: await page.locator('#atom-count').innerText() },
      visibleBefore, 'searching all sources must preserve the actually displayed model and metadata');
    return page.locator('#result-list .result-card');
  }
  async function loadCardOutcome(card, timeoutMs = 35_000, activation = 'click') {
    if (activation === 'keyboard') { await card.focus(); await page.keyboard.press('Enter'); }
    else if (activation && typeof activation === 'object' && activation.position) await card.click({ position: activation.position });
    else await card.click();
    const handle = await card.elementHandle();
    const outcomeHandle = await page.waitForFunction(element => {
      const status = document.querySelector('#search-status')?.textContent?.trim() || '';
      const expectedRecord = element?.dataset?.recordId;
      const expectedSource = element?.dataset?.sourceId;
      const expectedDataset = element?.dataset?.volumeDatasetId;
      const expectedField = element?.dataset?.volumeFieldId;
      const state = window.__dataViewer?.getState?.();
      const overlay = document.querySelector('#viewer-overlay');
      const loadSettled = state?.status !== 'loading' && (overlay?.hidden || !overlay?.querySelector('.spinner'));
      if (loadSettled && /^(?:Load failed\.|Structure loaded; matching source volume could not be displayed\.)/u.test(status)) return 'failed';
      if (element && !element.isConnected && document.querySelector('#viewer-overlay')?.hidden
        && document.querySelector('#cancel-search')?.hidden && document.querySelector('#viewer-host')?.dataset.status === 'rendered') return 'superseded';
      if (element?.isConnected && expectedSource && state?.status === 'rendered'
        && state.selectedSource !== expectedSource && document.querySelector('#viewer-overlay')?.hidden
        && document.querySelector('#cancel-search')?.hidden) return 'superseded';
      if (document.querySelector('#viewer-overlay')?.hidden && /^Loaded /u.test(status)
        && element?.getAttribute('aria-pressed') !== 'true' && document.querySelector('#viewer-host')?.dataset.status === 'rendered') return 'superseded';
      const matchingVolume = expectedDataset && expectedField
        && state?.orbital?.datasetId === expectedDataset && state?.orbital?.fieldId === expectedField;
      if (loadSettled && /^Loaded /u.test(status) && element?.getAttribute('aria-pressed') === 'true' && state?.status === 'rendered'
        && (matchingVolume || (expectedRecord && state?.recordId === expectedRecord))
        && (!expectedSource || state.selectedSource === expectedSource)) return 'selected';
      return false;
    }, handle, { timeout: timeoutMs });
    const outcome = await outcomeHandle.jsonValue(); await outcomeHandle.dispose();
    if (outcome === 'failed') return { state: await page.evaluate(() => window.__dataViewer.getState()), failure: await page.locator('#search-status').innerText(), resultText: await card.innerText() };
    if (outcome === 'superseded') return { state: await page.evaluate(() => window.__dataViewer.getState()), failure: null, superseded: true, resultText: await card.innerText().catch(() => '') };
    await page.waitForFunction(() => document.querySelector('#viewer-host')?.dataset.status === 'rendered' && Number(document.querySelector('#atom-count')?.textContent || 0) > 0, null, { timeout: timeoutMs });
    return { state: await page.evaluate(() => window.__dataViewer.getState()), failure: null, resultText: await card.innerText() };
  }
  async function gateOneGet(url) {
    let signalRequest, releaseRequest;
    const started = new Promise(resolve => { signalRequest = resolve; });
    const held = new Promise(resolve => { releaseRequest = resolve; });
    let requestCount = 0, routeError = null;
    const handler = async route => {
      requestCount++; signalRequest(); await held;
      try { await route.continue(); } catch (error) { routeError = String(error?.message || error).slice(0, 200); }
    };
    await page.route(url, handler);
    return { started, release: releaseRequest, close: () => page.unroute(url, handler), get requestCount() { return requestCount; }, get routeError() { return routeError; } };
  }
  async function verifyNomadGraphVisuals(recordId) {
    const caption = await page.locator('#electronic-caption').innerText();
    assert.match(caption, /fractional reciprocal coordinates with segment gaps.*scaled independently/iu);
    await page.locator('[data-view-mode="bands"]').click();
    await page.waitForFunction(() => !document.querySelector('#electronic-plot')?.hidden, null, { timeout: 5_000 });
    const initial = await canvasPng(page.locator('#electronic-plot'));
    const initialMetrics = bandInkMetrics(initial);
    assert.ok(initialMetrics.inkPixels > 200, `NOMAD ${recordId} band plot must visibly render its colored series: ${JSON.stringify(initialMetrics)}`);
    assert.ok(initialMetrics.coverageX >= 0.35 && initialMetrics.coverageY >= 0.35,
      `NOMAD ${recordId} band plot must use a readable canvas area: ${JSON.stringify(initialMetrics)}`);
    await page.locator('#electronic-plot').hover({ position: { x: Math.round(initialMetrics.width * .52), y: Math.round(initialMetrics.height * .48) } });
    await page.mouse.down(); await page.mouse.move(Math.round(initialMetrics.width * .66), Math.round(initialMetrics.height * .58), { steps: 5 }); await page.mouse.up();
    const moved = await canvasPng(page.locator('#electronic-plot'));
    assert.notEqual(sha256(moved), sha256(initial), `NOMAD ${recordId} band plot drag must visibly change the orientation`);
    await page.locator('#reset-button').click();
    const reset = await canvasPng(page.locator('#electronic-plot'));
    assert.equal(sha256(reset), sha256(initial), `NOMAD ${recordId} band plot reset must restore its initial view`);
    await page.locator('[data-view-mode="dos"]').click();
    const dos = await canvasPng(page.locator('#dos-plot'));
    assert.notEqual(sha256(dos), sha256(initial), `NOMAD ${recordId} DOS plot must remain a separate rendered graph`);
    assert.match(await page.locator('#dos-plot').getAttribute('aria-label'), /states per electron volt.*energy in electron volts/iu);
    return { bandInitial: { ...initialMetrics, sha256: sha256(initial) }, bandMoved: sha256(moved), bandReset: sha256(reset),
      dosSha256: sha256(dos), movedPixels: sha256(moved) !== sha256(initial), resetMatchesInitial: sha256(reset) === sha256(initial),
      caption, canvasLabel: await page.locator('#electronic-plot').getAttribute('aria-label') };
  }
  async function attemptNomadElectronic(query, recordId) {
    const priorModel = await page.evaluate(() => {
      const state = window.__dataViewer.getState();
      return { selectedSource: state.selectedSource, recordId: state.recordId, sourceUrl: state.sourceUrl, atomCount: state.atomCount,
        viewerMode: state.viewerMode, repeat: state.lattice?.repeat || null, electronic: state.electronic };
    });
    const cards = await search(query, 'nomad-electronic', 'electronic', 90_000);
    if (!(await cards.count())) {
      const status = await page.locator('#search-status').innerText();
      if (/^Search failed\. NOMAD bands & DOS: The request timed out\./u.test(status)) {
        const requestFailure = networkObservations.findLast(item => item.kind === 'requestfailed' && item.host === 'nomad-lab.eu'
          && /\/prod\/v1\/api\/v1\/entries\/query$/u.test(item.path) && item.search?.stage === 'visible UI search'
          && item.search?.query === query && item.search?.sourceId === 'nomad-electronic' && item.mockFixture == null);
        assert.ok(requestFailure, `NOMAD ${query} search timeout must match a failed electronic entry request`);
        const after = await page.evaluate(() => {
          const state = window.__dataViewer.getState();
          return { selectedSource: state.selectedSource, recordId: state.recordId, sourceUrl: state.sourceUrl, atomCount: state.atomCount,
            viewerMode: state.viewerMode, repeat: state.lattice?.repeat || null, electronic: state.electronic };
        });
        assert.deepEqual(after, priorModel, `NOMAD ${query} search timeout must preserve the previous source, model and graph`);
        const priorSuccessfulUiReceipt = { runId: '46992732264', description: 'Accepted baseline recorded successful NOMAD Si and Al2O3 bands/DOS UI graph loads.' };
        const failure = { source: 'nomad-electronic', query, recordId, stage: 'visible UI search', status, priorModelPreserved: after, requestFailure, priorSuccessfulUiReceipt };
        evidence.sourceSearches.push({ ...failure, outcome: 'provider-search-timeout' });
        const previous = intermittentSourceOutcomes.get('nomad-electronic');
        intermittentSourceOutcomes.set('nomad-electronic', { priorSuccessfulUiReceipt, outcomes: [...(previous?.outcomes || []), failure] });
        check('nomad-electronic-bounded-timeout-preserves-prior-model-with-prior-ui-receipt', { query, recordId, requestFailure, priorModelPreserved: after, priorSuccessfulUiReceipt });
        return null;
      }
      const failure = { source: 'nomad-electronic', query, stage: 'visible UI search', status,
        requestObservations: networkObservations.filter(item => item.search?.query === query && item.search?.sourceId === 'nomad-electronic') };
      blockingSourceFailures.push(failure); evidence.sourceSearches.push({ ...failure, outcome: 'provider-search-failure' });
      check('nomad-electronic-search-failure-retained-for-final-acceptance', { query, status });
      return null;
    }
    const card = page.locator(`#result-list .result-card[data-record-id="${recordId}"]`);
    assert.equal(await card.count(), 1, `NOMAD ${query} search must expose the receipt-bound record ${recordId}`);
    assert.match(await card.locator('.result-id').innerText(), new RegExp(recordId, 'u'));
    const loadContext = { stage: 'visible UI load', query: String(query).slice(0, 100), sourceId: 'nomad-electronic', kind: 'electronic', recordId };
    activeSearchContext = loadContext;
    let outcome;
    try { outcome = await loadCardOutcome(card, 105_000); }
    finally { if (activeSearchContext === loadContext) activeSearchContext = null; }
    if (outcome.failure) {
      assert.match(outcome.failure, /^Load failed\. NOMAD bands & DOS: The request timed out\./u,
        `NOMAD ${query} may continue only after its exact source reports a provider timeout`);
      const requestFailure = networkObservations.findLast(item => item.kind === 'requestfailed' && item.host === 'nomad-lab.eu'
        && /\/prod\/v1\/api\/v1\/entries\//u.test(item.path) && /\/archive\/query$/u.test(item.path)
        && item.search?.stage === 'visible UI load' && item.search?.query === query && item.search?.sourceId === 'nomad-electronic'
        && item.search?.recordId === recordId && item.mockFixture == null);
      assert.ok(requestFailure, `NOMAD ${query} timeout must correspond to a failed archive request`);
      const after = await page.evaluate(() => {
        const state = window.__dataViewer.getState();
        return { selectedSource: state.selectedSource, recordId: state.recordId, sourceUrl: state.sourceUrl, atomCount: state.atomCount,
          viewerMode: state.viewerMode, repeat: state.lattice?.repeat || null, electronic: state.electronic };
      });
      assert.deepEqual(after, priorModel, `NOMAD ${query} timeout must preserve the active model and its source-bound graph`);
      const priorSuccessfulUiReceipt = { runId: '46992732264', description: 'Accepted baseline recorded successful NOMAD Si and Al2O3 bands/DOS UI graph loads.' };
      const failure = { source: 'nomad-electronic', query, recordId, status: outcome.failure, resultText: outcome.resultText,
        priorModelPreserved: after, requestFailure, priorSuccessfulUiReceipt };
      evidence.sourceSearches.push({ ...failure, outcome: 'provider-timeout' });
      const prior = intermittentSourceOutcomes.get('nomad-electronic');
      intermittentSourceOutcomes.set('nomad-electronic', { priorSuccessfulUiReceipt, outcomes: [...(prior?.outcomes || []), failure] });
      check('nomad-electronic-bounded-timeout-preserves-prior-model-with-prior-ui-receipt', { query, recordId, requestFailure, priorModelPreserved: after, priorSuccessfulUiReceipt });
      return null;
    }
    const state = outcome.state;
    assert.equal(state.selectedSource, 'nomad-electronic'); assert.equal(state.recordId, recordId);
    assert.ok(state.electronic.bandLineCount > 0 && state.electronic.bandPointCount > 0);
    assert.ok(state.electronic.dosCurveCount > 0 && state.electronic.dosPointCount > 1);
    assert.equal(state.electronic.energyUnits, 'eV'); assert.match(state.electronic.energyReference, /Fermi level|absolute/u);
    const graphVisuals = await verifyNomadGraphVisuals(recordId);
    loadedSourceIds.add('nomad-electronic');
    evidence.sourceSearches.push({ source: 'nomad-electronic', query, recordId, bandLineCount: state.electronic.bandLineCount,
      bandPointCount: state.electronic.bandPointCount, dosCurveCount: state.electronic.dosCurveCount, dosPointCount: state.electronic.dosPointCount,
      energyReference: state.electronic.energyReference, units: state.electronic.energyUnits, graphVisuals });
    check('nomad-band-plot-uses-readable-independent-axis-fit-with-source-ticks-and-reset', { recordId, graphVisuals });
    return state;
  }
  async function loadCard(card, timeoutMs = 35_000) {
    const outcome = await loadCardOutcome(card, timeoutMs);
    if (outcome.failure) throw new Error(`Selected source record failed to load: ${outcome.failure}; result: ${outcome.resultText}`);
    if (outcome.state.selectedSource) loadedSourceIds.add(outcome.state.selectedSource);
    return outcome.state;
  }
  async function verifySourceStructure({ source, query, kind, host, id, atoms, requireCell = false, cellFallback = false,
    allowIntermittentTimeout = false, allowObservedNoHttpFailure = false, priorSuccess = null }) {
    const priorModel = await page.evaluate(() => { const state = window.__dataViewer.getState(); return { source: state.selectedSource, recordId: state.recordId, sourceUrl: state.sourceUrl, atomCount: state.atomCount }; });
    const observationStartIndex = networkObservations.length;
    const cards = await search(query, source, kind, 60_000);
    if (allowIntermittentTimeout && source === 'optimade-nomad' && query === 'SiO2' && !(await cards.count())) {
      const status = await page.locator('#search-status').innerText();
      const providerName = 'NOMAD';
      assert.match(status, /^Search failed\. NOMAD: The request timed out\./u, `${source} may continue only for its documented exact-query timeout`);
      const afterTimeout = await page.evaluate(() => { const state = window.__dataViewer.getState(); return { source: state.selectedSource, recordId: state.recordId, sourceUrl: state.sourceUrl, atomCount: state.atomCount }; });
      assert.deepEqual(afterTimeout, priorModel, `${providerName} timeout must preserve the previously loaded model and source identity`);
      const requestFailure = networkObservations.findLast(item => item.kind === 'requestfailed' && item.host === 'nomad-lab.eu'
        && /\/structures\/?$/u.test(item.path) && item.search?.query === query && item.search?.sourceId === source && item.mockFixture == null);
      assert.ok(requestFailure, `${providerName} timeout must correspond to an actual failed OPTIMADE request`);
      const timeoutEvidence = { source, query, status, priorModelPreserved: afterTimeout, requestFailure };
      evidence.sourceSearches.push({ ...timeoutEvidence, outcome: 'provider-timeout' });
      const priorSuccess = { runId: '47042551356', recordId: '-2nsqKeGm9AP7ql3dm8vVyPRt_3K', atomCount: 12, parsedSourceCell: true,
        receipt: '.runtime/evidence-fail-47042551356/dataviewer-evidence/upgrade.json' };
      intermittentSourceOutcomes.set(source, { ...timeoutEvidence, priorSuccess });
      evidence.sourceSearches.at(-1).priorSuccessfulUiReceipt = priorSuccess;
      check('nomad-optimade-timeout-ui-preserves-prior-model-with-prior-success-receipt', { status, priorModelPreserved: afterTimeout, requestFailure, priorSuccessfulUiReceipt: priorSuccess });
      return { source, query, outcome: 'provider-timeout', status };
    }
    if (allowObservedNoHttpFailure && !(await cards.count())) {
      const status = await page.locator('#search-status').innerText();
      const requestFailures = networkObservations.slice(observationStartIndex).filter(item => item.kind === 'requestfailed'
        && item.host === host && item.search?.stage === 'visible UI search' && item.search?.query === query
        && item.search?.sourceId === source && item.mockFixture == null);
      if (/^Search failed\./u.test(status) && requestFailures.length > 0) {
        assert.ok(priorSuccess?.runId && priorSuccess?.recordId && Number.isInteger(priorSuccess?.sites),
          `${source} may be treated as a current no-HTTP outcome only with a receipt for a prior successful UI load`);
        const afterFailure = await page.evaluate(() => { const state = window.__dataViewer.getState(); return { source: state.selectedSource, recordId: state.recordId, sourceUrl: state.sourceUrl, atomCount: state.atomCount }; });
        assert.deepEqual(afterFailure, priorModel, `${source} no-HTTP search failure must leave the previously displayed structure and source identity unchanged`);
        const outcome = { source, query, recordId: id, status, httpStatus: null, requestFailures, priorModelPreserved: afterFailure,
          priorSuccessfulUiReceipt: priorSuccess, classification: 'Browser request failed before an HTTP response; exact error text is preserved and permanence is not inferred.' };
        noHttpSourceOutcomes.set(source, [...(noHttpSourceOutcomes.get(source) || []), outcome]);
        evidence.sourceSearches.push({ ...outcome, outcome: 'browser-request-failed-no-http' });
        check('source-specific-no-http-search-failure-recorded-with-prior-ui-success', outcome);
        return { source, query, recordId: id, outcome: 'browser-request-failed-no-http', status, requestFailures, priorSuccessfulUiReceipt: priorSuccess };
      }
    }
    if (!(await cards.count())) {
      const status = await page.locator('#search-status').innerText();
      if (/^Search failed\./u.test(status)) {
        const requestObservations = networkObservations.filter(item => item.search?.query === query && item.search?.sourceId === source);
        const failure = { source, query, stage: 'visible UI search', status, priorModelPreserved: await page.evaluate(() => {
          const state = window.__dataViewer.getState(); return { source: state.selectedSource, recordId: state.recordId, sourceUrl: state.sourceUrl, atomCount: state.atomCount };
        }), requestObservations };
        blockingSourceFailures.push(failure); evidence.sourceSearches.push({ ...failure, outcome: 'provider-search-failure' });
        check('source-search-failure-retained-for-final-acceptance', { source, query, status, requestCount: requestObservations.length });
        return { source, query, outcome: 'provider-search-failure', status };
      }
    }
    assert.ok(await cards.count() > 0, `${source} returned no UI cards for ${query}: ${await page.locator('#search-status').innerText()}`);
    const card = id ? page.locator(`#result-list .result-card[data-record-id="${id}"]`) : cards.first();
    assert.equal(await card.count(), 1, `${source} must expose its verified result ID ${id || '(from the exact live result)'}`);
    const resultId = await card.getAttribute('data-record-id'); assert.ok(resultId, `${source} result must have a public record ID`);
    assert.ok((await card.innerText()).includes(`Record ${resultId}`), `${source} card must show its public record ID`);
    const beforePixels = await page.locator('#viewer-host canvas').first().screenshot();
    const load = await loadCardOutcome(card, 60_000);
    if (load.failure) {
      const failure = { source, query, recordId: resultId, stage: 'visible UI load', status: load.failure, resultText: load.resultText,
        requestObservations: networkObservations.filter(item => item.search?.query === query && item.search?.sourceId === source) };
      blockingSourceFailures.push(failure); evidence.sourceSearches.push({ ...failure, outcome: 'provider-load-failure' });
      check('source-load-failure-retained-for-final-acceptance', { source, query, recordId: resultId, status: load.failure });
      return { source, query, recordId: resultId, outcome: 'provider-load-failure', status: load.failure };
    }
    const state = load.state;
    assert.equal(state.selectedSource, source); assert.equal(state.recordId, resultId);
    assert.equal(new URL(state.sourceUrl).host, host, `${source} selected record must remain bound to its source URL`);
    assert.ok(Number.isInteger(state.atomCount) && state.atomCount > 0, `${source} viewer geometry must contain atoms`);
    if (atoms != null) assert.equal(state.atomCount, atoms, `${source} geometry count must match the verified record`);
    if (requireCell) assert.ok(state.lattice.sourceCell && state.lattice.sourceSiteCount > 0, `${source} should retain its provider lattice`);
    if (cellFallback && !state.lattice.sourceCell) {
      assert.ok(state.lattice.warnings.length > 0, `${source} singular/missing cell must be explained while keeping Cartesian atoms`);
      assert.equal(state.periodicDisplay.repeated, false);
      assert.equal(await page.locator('#cell-toggle').isDisabled(), true, 'an invalid provider cell must not be drawn as a valid unit cell');
      assert.match(await page.locator('#cell-note').innerText(), /unavailable/iu);
      assert.equal(await page.locator('#repeat-apply').isDisabled(), true, 'an invalid provider cell must not be repeated');
    }
    loadedSourceIds.add(source);
    const afterPixels = await page.locator('#viewer-host canvas').first().screenshot();
    assert.notEqual(sha256(afterPixels), sha256(beforePixels), `${source} loaded geometry must change the 3D viewer pixels`);
    return { source, query, recordId: resultId, sourceUrl: state.sourceUrl, atomCount: state.atomCount,
      sourceSiteCount: state.lattice.sourceSiteCount, lattice: state.lattice.sourceCell, pixelsChanged: true };
  }

  async function downloadEvidence(buttonSelector) {
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator(buttonSelector).click()]);
    assert.equal(await download.failure(), null, `${buttonSelector} download must complete`);
    const downloadedPath = await download.path(); assert.ok(downloadedPath, `${buttonSelector} download must have a temporary hosted-runner file`);
    const bytes = readFileSync(downloadedPath);
    assert.ok(bytes.length > 0 && bytes.length <= 32 * 1024 * 1024, `${buttonSelector} download must stay in the bounded evidence size`);
    return { filename: download.suggestedFilename(), bytes, sha256: sha256(bytes) };
  }

  async function exerciseLoadedStructureControls({ expectedSource, expectedId, expectedAtoms }) {
    const state = await page.evaluate(() => window.__dataViewer.getState());
    assert.equal(state.selectedSource, expectedSource); assert.equal(state.recordId, expectedId); assert.equal(state.atomCount, expectedAtoms);
    const canvas = page.locator('#viewer-host canvas').first();
    const resetButton = page.locator('#reset-button');
    let lastStableCapture = null;
    const capture = async () => {
      const focusMask = await page.addStyleTag({ content: '.viewer-host:focus-visible{outline:none!important}' });
      let previousHash = null, previousBytes = null;
      try {
        for (let attempt = 0; attempt < 8; attempt++) {
          const bytes = await canvas.screenshot(); const hash = sha256(bytes);
          if (hash === previousHash) { lastStableCapture = bytes; return hash; }
          previousHash = hash; previousBytes = bytes;
          await page.waitForTimeout(80);
        }
        lastStableCapture = previousBytes;
        return previousHash;
      } finally { await focusMask.evaluate(style => style.remove()); }
    };
    const basePixels = await capture();
    const readRendererView = async () => page.evaluate(() => window.__dataViewer.getRendererView());
    const assertUsableView = view => {
      assert.ok(Array.isArray(view) && view.length > 0 && view.every(Number.isFinite), 'the live renderer must expose a finite camera view vector');
      return view;
    };
    assertUsableView(await readRendererView());
    const maxViewDelta = (left, right) => {
      assert.equal(right.length, left.length, 'renderer camera view vector length must remain stable');
      return Math.max(...left.map((value, index) => Math.abs(value - right[index])));
    };
    const viewMatches = (left, right) => left.every((value, index) => Math.abs(value - right[index]) <= 1e-9 + 1e-9 * Math.abs(value));
    const styleResults = []; let previousStylePixels = basePixels;
    for (const style of ['stick', 'sphere', 'cartoon']) {
      const button = page.locator(`[data-representation="${style}"]`);
      await button.click(); await page.waitForTimeout(100);
      assert.equal(await button.getAttribute('aria-pressed'), 'true', `${style} style button state`);
      const stylePixels = await capture();
      if (style === 'stick') assert.equal(stylePixels, basePixels, 'selecting the active Stick style should preserve its actual pixels');
      else assert.notEqual(stylePixels, previousStylePixels, `${style} style must visibly change the prior source rendering`);
      assert.equal((await page.evaluate(() => window.__dataViewer.getState())).recordId, expectedId, `${style} must keep the selected source record`);
      styleResults.push({ style, canvasSHA256: stylePixels, differsFromBaseline: stylePixels !== basePixels });
      previousStylePixels = stylePixels;
    }
    await page.locator('[data-representation="stick"]').click(); await page.waitForTimeout(100);
    const stickBaseline = await capture();
    const stickBaselinePixels = lastStableCapture;
    const stickBaselineView = assertUsableView(await readRendererView());
    async function gesture(name, action) {
      await action(); await page.waitForTimeout(120);
      const moved = await capture();
      assert.notEqual(moved, stickBaseline, `${name} must change the visible molecular camera view`);
      const movedView = assertUsableView(await readRendererView());
      const movedViewDelta = maxViewDelta(stickBaselineView, movedView);
      assert.ok(movedViewDelta > 1e-9, `${name} must change the live renderer camera view`);
      await resetButton.click(); await page.waitForTimeout(120);
      const reset = await capture();
      const resetPixels = lastStableCapture;
      const resetView = assertUsableView(await readRendererView());
      const resetViewMatchesInitial = viewMatches(stickBaselineView, resetView);
      const pixelComparison = compareCameraPixels(stickBaselinePixels, resetPixels);
      const pixelsWithinRasterTolerance = pixelComparison.changedPixels <= 100
        && pixelComparison.maxChannelDelta <= 16 && pixelComparison.meanMaxChannelDeltaRaw <= 0.001;
      if (!resetViewMatchesInitial || !pixelsWithinRasterTolerance) {
        saveImage('camera-reset-before.png', stickBaselinePixels);
        saveImage('camera-reset-after.png', resetPixels);
      }
      assert.ok(resetViewMatchesInitial, `Reset camera must restore the live renderer view for ${name}; max component delta ${maxViewDelta(stickBaselineView, resetView)}`);
      assert.ok(pixelsWithinRasterTolerance, `Reset camera pixels must match within the bounded raster tolerance for ${name}: ${JSON.stringify(pixelComparison)}`);
      return { gesture: name, beforeSHA256: stickBaseline, changedSHA256: moved, resetSHA256: reset,
        movedViewDelta, resetViewMatchesInitial, resetViewMaxComponentDelta: maxViewDelta(stickBaselineView, resetView), pixelComparison,
        resetMatchesInitial: true };
    }
    const box = await canvas.boundingBox(); assert.ok(box && box.width > 200 && box.height > 200);
    const center = { x: box.width / 2, y: box.height / 2 };
    const rotate = await gesture('drag-rotate', async () => {
      await canvas.hover({ position: center }); await page.mouse.down();
      await page.mouse.move(box.x + center.x + 82, box.y + center.y + 35, { steps: 6 }); await page.mouse.up();
    });
    const zoom = await gesture('wheel-zoom', async () => { await canvas.hover({ position: center }); await page.mouse.wheel(0, -420); });
    const pan = await gesture('shift-drag-pan', async () => {
      await page.keyboard.down('Shift'); await canvas.hover({ position: center }); await page.mouse.down();
      await page.mouse.move(box.x + center.x + 48, box.y + center.y + 28, { steps: 5 }); await page.mouse.up(); await page.keyboard.up('Shift');
    });
    let keyboardFocusState = null;
    const keyboard = await gesture('focused-arrow-key-rotate', async () => {
      await page.locator('#viewer-host').focus();
      keyboardFocusState = await page.locator('#viewer-host').evaluate(element => ({ active: document.activeElement === element,
        outlineStyle: getComputedStyle(element).outlineStyle, outlineWidth: getComputedStyle(element).outlineWidth }));
      assert.equal(keyboardFocusState.active, true, 'the viewer must receive visible keyboard focus before arrow-key rotation');
      assert.notEqual(keyboardFocusState.outlineStyle, 'none'); assert.notEqual(keyboardFocusState.outlineWidth, '0px');
      await page.keyboard.press('ArrowRight');
    });

    const structureExport = await downloadEvidence('#export-button');
    assert.equal(structureExport.filename, `${expectedId}.json`);
    const structurePayload = JSON.parse(structureExport.bytes.toString('utf8'));
    assert.equal(structurePayload.id, expectedId); assert.equal(structurePayload.source, expectedSource);
    assert.equal(structurePayload.data.length > 0, true); assert.match(structurePayload.sourceUrl, /^https:\/\//u);
    const rawExport = await downloadEvidence('#export-original-button');
    assert.equal(rawExport.filename, `${expectedId}.${String(structurePayload.format).toLowerCase() === 'cif' ? 'cif' : 'pdb'}`);
    assert.equal(rawExport.bytes.toString('utf8'), structurePayload.data, 'Raw text download must exactly match the selected original record data');
    return { source: expectedSource, recordId: expectedId, atomCount: expectedAtoms, styles: styleResults,
      camera: [rotate, zoom, pan, keyboard], resetMatchesInitial: true,
      keyboardFocus: keyboardFocusState,
      cameraPixelComparison: 'Live viewer.getView vectors must restore within 1e-9 absolute plus relative tolerance. Stable screenshots mask only the focus-visible outline and must remain within 100 changed pixels, 16 maximum channel delta, and mean of per-pixel maximum RGB delta <= 0.001 raw channel units; focus visibility is asserted separately.',
      exports: { record: { filename: structureExport.filename, bytes: structureExport.bytes.length, sha256: structureExport.sha256,
        payloadId: structurePayload.id, payloadSource: structurePayload.source, payloadFormat: structurePayload.format },
        raw: { filename: rawExport.filename, bytes: rawExport.bytes.length, sha256: rawExport.sha256, exactBytesMatchRecord: true } } };
  }

  // Authored P1 skew cell verifies deduplication, nonorthogonal metrics, bounded repeat and rollback.
  const cif = `data_ui_repeat\n_cell_length_a 4\n_cell_length_b 4\n_cell_length_c 5\n_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 60\n_space_group_IT_number 1\nloop_\n_atom_site.type_symbol\n_atom_site.fract_x\n_atom_site.fract_y\n_atom_site.fract_z\nC 0 0 0\nO 0.25 0.5 0.75\nC 1 0 0\n`;
  await page.locator('#file-input').setInputFiles({ name: 'skew-p1.cif', mimeType: 'chemical/x-cif', buffer: Buffer.from(cif) });
  await page.waitForFunction(() => document.querySelector('#viewer-host')?.dataset.status === 'rendered', null, { timeout: 20_000 });
  assert.equal((await page.evaluate(() => window.__dataViewer.getState())).lattice.sourceSiteCount, 2, 'fractional boundary duplicate must deduplicate to two sites');
  await page.locator('#repeat-x').fill('3'); await page.locator('#repeat-y').fill('2'); await page.locator('#repeat-z').fill('1');
  const sourceImage = await page.locator('#viewer-host canvas').first().screenshot();
  await page.locator('#repeat-apply').click();
  await page.waitForFunction(() => window.__dataViewer?.getState()?.periodicDisplay?.cells?.join(',') === '3,2,1', null, { timeout: 15_000 });
  const repeated = await page.evaluate(() => window.__dataViewer.getState());
  assert.equal(repeated.atomCount, 12); assert.equal(repeated.lattice.sourceSiteCount, 2);
  assert.deepEqual(repeated.lattice.repeat, [3,2,1]);
  assert.ok(Math.abs(repeated.lattice.sourceCell.volume - 69.2820323027551) < 0.001);
  assert.ok(Math.abs(repeated.lattice.displayCell.volume - 415.6921938165305) < 0.002);
  assert.deepEqual(repeated.lattice.sourceCell.vectors[0], [4,0,0]);
  assert.deepEqual(repeated.lattice.displayCell.vectors[0], [12,0,0]);
  assert.match(await page.locator('#viewer-caption-text').innerText(), /Amber outline marks the source cell; blue-gray outline marks the display cell/u);
  const repeatImage = await page.locator('#viewer-host canvas').first().screenshot();
  assert.notEqual(sha256(repeatImage), sha256(sourceImage), 'repeat and source cell outlines must change rendered pixels');
  await page.locator('#repeat-reset').click();
  await page.waitForFunction(() => window.__dataViewer?.getState()?.periodicDisplay?.cells?.join(',') === '1,1,1', null, { timeout: 15_000 });
  const reset = await page.evaluate(() => window.__dataViewer.getState()); assert.equal(reset.atomCount, 2);
  await page.locator('#repeat-x').fill('9'); await page.locator('#repeat-apply').click();
  await page.waitForFunction(() => /1 to 8/u.test(document.querySelector('#viewer-caption-text')?.textContent || ''), null, { timeout: 5_000 });
  const invalidRepeat = await page.evaluate(() => window.__dataViewer.getState()); assert.equal(invalidRepeat.atomCount, 2); assert.deepEqual(invalidRepeat.lattice.repeat, [1,1,1]);
  evidence.latticeFixture = { sourceSites: repeated.lattice.sourceSiteCount, repeatedAtoms: repeated.atomCount, sourceVolumeA3: repeated.lattice.sourceCell.volume,
    displayVolumeA3: repeated.lattice.displayCell.volume, sourceVectors: repeated.lattice.sourceCell.vectors,
    displayVectors: repeated.lattice.displayCell.vectors, resetAtoms: reset.atomCount, invalidAxisPreservedAtoms: invalidRepeat.atomCount };
  check('cif-oblique-p1-dedup-repeat-metrics-outlines-reset-and-invalid-axis-rollback', evidence.latticeFixture);

  // Exact identity structure still resolves through the normal public UI.
  const waterCards = await search('water', 'pubchem', 'structures');
  const waterCardCount = await waterCards.count();
  if (waterCardCount === 0) {
    const status = (await page.locator('#search-status').innerText()).slice(0, 500);
    const requestObservations = networkObservations.filter(item => item.search?.sourceId === 'pubchem'
      && item.search?.query === 'water' && item.search?.kind === 'structures').slice(-20).map(item => ({
      kind: item.kind, host: item.host || null, path: item.path || null, status: item.status ?? null,
      method: item.method || null, failure: item.failure || null, recordType: item.recordType || null,
      searchStage: item.search?.stage || null, mockFixture: item.mockFixture || null,
    }));
    const failure = { source: 'pubchem', query: 'water', kind: 'structures', stage: 'visible UI search',
      cardCount: waterCardCount, status, requestObservations };
    evidence.sourceSearches.push({ ...failure, outcome: 'provider-search-empty-result' });
    blockingSourceFailures.push(failure);
    save();
    assert.fail(`PubChem water search returned no result cards; visible status: ${status}`);
  }
  assert.match(await waterCards.first().innerText(), /Record\s+\d+/u, 'result cards should show stable provider record IDs');
  await page.locator('#results-tab').press('ArrowLeft');
  assert.equal(await page.locator('#search-tab').getAttribute('aria-selected'), 'true', 'left arrow activates the Search tab');
  await page.locator('#search-tab').press('ArrowRight');
  assert.equal(await page.locator('#results-tab').getAttribute('aria-selected'), 'true', 'right arrow restores the Results tab');
  assert.equal((await page.evaluate(() => window.__dataViewer.getState())).atomCount, 2, 'tab changes must not discard the existing structure');
  await page.setViewportSize({ width: 1440, height: 640 });
  const compactHeight = await page.evaluate(() => ({ viewportHeight: innerHeight, pane: document.querySelector('#results-pane').getBoundingClientRect().toJSON(),
    cards: document.querySelectorAll('#result-list .result-card').length, firstCard: document.querySelector('#result-list .result-card')?.getBoundingClientRect().toJSON(),
    viewer: document.querySelector('.viewer-frame').getBoundingClientRect().toJSON(),
    viewerColumn: document.querySelector('.viewer-column').getBoundingClientRect().toJSON(),
    repeatButton: document.querySelector('#repeat-apply').getBoundingClientRect().toJSON() }));
  assert.ok(compactHeight.pane.height >= 300 && compactHeight.firstCard?.width >= 300, 'results and cards must remain usable in a short desktop viewport');
  assert.ok(compactHeight.cards > 0, 'short-height Results still show exact records');
  assert.ok(compactHeight.repeatButton.left >= compactHeight.viewerColumn.left && compactHeight.repeatButton.right <= compactHeight.viewerColumn.right + 1,
    'repeat Apply must stay inside the viewer column at 1440x640');
  evidence.resultsWorkspace.smallHeight = compactHeight;
  await page.setViewportSize({ width: 1440, height: 1000 });
  check('readable-auto-focused-results-workspace-preserves-viewer-and-supports-keyboard-tabs', evidence.resultsWorkspace);
  let waterState = await loadCard(waterCards.first());
  assert.equal(waterState.sourceName, 'PubChem'); assert.equal(waterState.atomCount, 3);
  evidence.sourceSearches.push({ source: 'pubchem', query: 'water', atoms: waterState.atomCount,
    ...(verificationScope === 'controlled-static' ? { fixtureId: CONTROLLED_WATER_FIXTURE_ID, origin: 'first-party fixture, not a provider observation' } : {}) });
  if (verificationScope === 'controlled-static') {
    const waterFixture = controlledProviderFixtures.snapshot();
    assert.deepEqual(waterFixture.matched.map(item => item.endpoint).sort(), ['cid962-3d-sdf', 'cid962-properties', 'name-cid']);
    evidence.controlledWaterFixture = { ...waterFixture.fixture, matched: waterFixture.matched,
      sourceRecordId: waterState.recordId, sourceName: waterState.sourceName, atomCount: waterState.atomCount,
      origin: 'first-party controlled fixture; not current PubChem content' };
    check('controlled-water-name-properties-sdf-visible-load-three-atoms', evidence.controlledWaterFixture);
    activeMockFixture = null;
  } else check('pubchem-water-exact-identity-three-atom-structure');

  await runControlledUiFixtures();
  if (verificationScope === 'controlled-static') {
    if (publicProfile) {
      await verifyAluminum();
      check('materials-cloud-retrieved-al-density-attribution-geometry-render-and-unrelated-structure-clear', evidence.orbitalLoads.at(-1));
      const availabilityPage = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      try {
        await availabilityPage.goto(new URL('dataviewer/', rootUrl).href, { waitUntil: 'domcontentloaded' });
        await availabilityPage.waitForFunction(() => document.querySelector('#orbital-library-status')?.textContent.includes('101 source-attributed datasets'));
        await availabilityPage.locator('#orbital-panel > summary').click();
        await availabilityPage.locator('#orbital-withheld-panel > summary').click();
        const ids = await availabilityPage.locator('#orbital-withheld-list li').evaluateAll(nodes => nodes.map(node => node.dataset.withheldId).sort());
        assert.deepEqual(ids, manifest.publicAvailability.withheld.map(item => item.id).sort());
        const options = await availabilityPage.locator('#orbital-dataset option').evaluateAll(nodes => nodes.map(node => node.value));
        for (const id of ids) assert.ok(!options.includes(id));
        check('public-electronic-withheld-datasets-not-selectable', { ids });
      } finally { await availabilityPage.close(); }
    }
    const fixtureSummary = controlledProviderFixtures.snapshot();
    assert.deepEqual(fixtureSummary.unmatchedExternal, [], 'controlled profile must abort and report every unmatched external request');
    const requiredCaseIds = [
      'source-acquired-manifest-source-identity-and-volume-hashes',
      'matterverse-hidden-after-single-explicit-ui-timeout',
      'alexandria-hidden-after-fresh-no-response-with-prior-success-retained',
      'odbx-hidden-after-measured-expired-certificate-with-history-preserved',
      'default-closed-volume-drawer-large-viewer-and-capability-filtered-sources',
      'cif-oblique-p1-dedup-repeat-metrics-outlines-reset-and-invalid-axis-rollback',
      'readable-auto-focused-results-workspace-preserves-viewer-and-supports-keyboard-tabs',
      'missing-3d-and-2d-representation-keeps-prior-model-unselected-card-and-visible-prior-identity',
      'mock-429-during-3d-load-honors-retry-after-and-does-not-attempt-2d-fallback',
      'related-text-mentions-stay-separate-from-exact-identity-cards',
      'results-workspace-empty-error-partial-and-cancel-states',
      'controlled-water-name-properties-sdf-visible-load-three-atoms',
      'controlled-fixture-requests-exact-bounded-no-unmatched-external-traffic',
      'controlled-static-prefix-complete-and-later-field-ui-live-deferred-explicit',
    ];
    if (publicProfile) requiredCaseIds.push(
      'invalid-local-structure-import-preserves-loaded-field-transactionally',
      'materials-cloud-retrieved-al-density-attribution-geometry-render-and-unrelated-structure-clear',
      'public-electronic-withheld-datasets-not-selectable');
    let deferredCaseIds = [
      'search-discovered-archived-water-homo-hash-locked-signed-volume-and-display-controls',
      'invalid-local-structure-import-preserves-loaded-field-transactionally',
      'search-discovered-nio-projector-units-and-live-affine-oblique-grid-rendering',
      'materials-cloud-retrieved-al-density-attribution-geometry-render-and-unrelated-structure-clear',
      'mock-429-retry-after-guidance-and-no-automatic-retry',
      'mobile-375px-long-source-field-result-wraps-without-overflow',
      'mobile-nioprojector-result-loads-exact-volume-identity-and-frame',
      '375px-mobile-large-viewer-and-compact-volume-drawer',
      'latest-structure-selection-supersedes-delayed-acquired-field',
      'new-search-owns-results-status-after-delayed-field-completes',
      'local-structure-import-supersedes-delayed-provider-selection',
      'invalid-local-import-supersedes-provider-and-keeps-last-good-scene-with-error-visible',
      'local-cube-import-supersedes-delayed-acquired-field',
    ];
    const withheldCaseIds = publicProfile ? [
      'search-discovered-archived-water-homo-hash-locked-signed-volume-and-display-controls',
      'search-discovered-nio-projector-units-and-live-affine-oblique-grid-rendering',
      'mobile-nioprojector-result-loads-exact-volume-identity-and-frame',
    ] : [];
    if (publicProfile) {
      const qualified = ['invalid-local-structure-import-preserves-loaded-field-transactionally',
        'materials-cloud-retrieved-al-density-attribution-geometry-render-and-unrelated-structure-clear'];
      deferredCaseIds = deferredCaseIds.filter(id => !withheldCaseIds.includes(id) && !qualified.includes(id));
    }
    evidence.controlledRouteSummary = { fixtureId: CONTROLLED_WATER_FIXTURE_ID, endpoints: fixtureSummary.fixture.endpoints,
      matched: fixtureSummary.matched, unmatchedExternal: fixtureSummary.unmatchedExternal,
      unmatchedExternalCount: fixtureSummary.unmatchedExternalCount,
      unmatchedExternalOverflow: fixtureSummary.unmatchedExternalOverflow,
      controlledPartialErrorRequests: controlledRouteObservations.filter(item => item.fixture === 'controlled-h2o-partial-failure').length };
    check('controlled-fixture-requests-exact-bounded-no-unmatched-external-traffic', evidence.controlledRouteSummary);
    evidence.pageErrors = pageErrors.slice(0, 32);
    evidence.consoleErrors = consoleErrors.slice(0, 32);
    assert.deepEqual(pageErrors, [], 'controlled-static prefix must not conceal uncaught browser page errors');
    const priorObservedCaseIds = evidence.checks.map(item => item.name);
    check('controlled-static-prefix-complete-and-later-field-ui-live-deferred-explicit', {
      requiredCaseIds, observedCaseIds: requiredCaseIds.filter(id => priorObservedCaseIds.includes(id)
        || id === 'controlled-static-prefix-complete-and-later-field-ui-live-deferred-explicit'), deferredCaseIds,
      deferredStrictLiveGroups: [
        'Unmocked PubChem Water exact identity/load and repeated real Water reloads (separate single published probe is reported independently)',
        'All-source ZnO exact PubChem/MC3D/ODBX card identities and real scene replacement',
        'RCSB 1CRN source record and protein/cartoon controls',
        'OPTIMADE structure/expansion and NOMAD structure/electronic live coverage',
        'Final all-available-sources current outcomes and prior-live-receipt comparison',
      ],
      completionScope: 'static source/data bytes, local CIF/UI, controlled search-state UI and browser solver checks only',
      notQualified: ['later live source integrations', 'later bundled-field UI and race cases', 'scientific solver validity'],
    });
    const observedCaseIds = evidence.checks.map(item => item.name);
    assert.deepEqual(requiredCaseIds.filter(id => !observedCaseIds.includes(id)), [], 'all frozen controlled-prefix case IDs must be observed');
    await controlledProviderFixtures.cleanup();
    evidence.verificationCases = { version: publicProfile ? 'public-controlled-static-v1' : 'controlled-static-v1',
      requiredCaseIds, observedCaseIds: requiredCaseIds.filter(id => observedCaseIds.includes(id)), deferredCaseIds,
      ...(publicProfile ? { withheldCaseIds, withheldReason: 'Archived and NiO source data are unavailable in the public rights profile.' } : {}) };
    evidence.state = 'passed-scoped'; evidence.finishedAt = new Date().toISOString(); save();
    return;
  }
  const waterAfterFixtures = await search('water', 'pubchem', 'structures');
  waterState = await loadCard(waterAfterFixtures.first());
  assert.equal(waterState.recordId, '962'); assert.equal(waterState.atomCount, 3);
  evidence.sourceSearches.push({ source: 'pubchem', query: 'water', recordId: waterState.recordId, atoms: waterState.atomCount, afterControlledFixtureIsolation: true });

  const waterPixelsBeforeZnO = await page.locator('#viewer-host canvas').first().screenshot();
  const pubchemPacing = { requests: 0, waitedMs: 0, lastStartedAt: 0 };
  const pacedPubchemPassThrough = async route => {
    const waitMs = Math.max(0, 650 - (Date.now() - pubchemPacing.lastStartedAt));
    if (waitMs) { pubchemPacing.waitedMs += waitMs; await new Promise(resolve => setTimeout(resolve, waitMs)); }
    pubchemPacing.lastStartedAt = Date.now(); pubchemPacing.requests++;
    await route.continue();
  };
  await page.route('https://pubchem.ncbi.nlm.nih.gov/**', pacedPubchemPassThrough);
  const znOCards = await searchAllSources('ZnO', 'structures');
  const znOCardCount = await znOCards.count();
  const pubChemZnO = page.locator('#result-list .result-card[data-source-id="pubchem"][data-record-id="3007857"]');
  const mc3dZnO = page.locator('#result-list .result-card[data-source-id="materials-cloud-mc3d-pbe-v1"][data-record-id="4423310c-1ab9-467f-96c5-258a41b3fce1"]');
  const odbxZnO = page.locator('#result-list .result-card[data-source-id="optimade-odbx-misc"][data-record-id="camd-oqmd_4908"]');
  assert.equal(await pubChemZnO.count(), 1, 'default all-source ZnO search must expose the exact PubChem CID 3007857 result');
  assert.equal(await mc3dZnO.count(), 1, 'default all-source ZnO search must expose the verified MC3D crystal record');
  let currentOdbxZnOOutcome = null;
  if (!capabilityIds.structures.includes('optimade-odbx-misc')) {
    assert.equal(await odbxZnO.count(), 0, 'hidden ODBX rows cannot appear in the available-source result list');
    currentOdbxZnOOutcome = { outcome: 'hidden-before-search', query: 'ZnO', requestFailures: [],
      availability: 'deferred-hidden', reason: odbxReason, priorSuccessfulUiRunId: '47044775061', providerRequestsSent: 0 };
  } else if (await odbxZnO.count() === 0) {
    const currentStatus = await page.locator('#search-status').innerText();
    const odbxHosts = new Set(['optimade-gnome.odbx.science', 'optimade-misc.odbx.science']);
    const currentOdbxRequestFailures = networkObservations.filter(item => item.kind === 'requestfailed' && odbxHosts.has(item.host)
      && item.search?.stage === 'visible UI search' && item.search?.query === 'ZnO' && item.search?.sourceId === 'all' && item.mockFixture == null);
    assert.match(currentStatus, /could not be searched/u, 'a missing ODBX ZnO result must have a visible partial-search failure');
    assert.ok(currentOdbxRequestFailures.length > 0, 'a missing ODBX ZnO card must be bound to an observed request failure in this search');
    currentOdbxZnOOutcome = { outcome: 'unavailable-in-this-search', query: 'ZnO', status: currentStatus,
      requestFailures: currentOdbxRequestFailures, httpStatus: null,
      classification: currentOdbxRequestFailures.every(item => item.failure === 'net::ERR_CERT_DATE_INVALID')
        ? 'Browser TLS certificate date validation failed; there was no HTTP response and no permanence is inferred.'
        : 'Browser requests failed before an HTTP response; see exact failure strings and infer no permanence.',
      priorSuccessfulUiRunId: '47122109605' };
  } else assert.equal(await odbxZnO.count(), 1, 'if ODBX returns its verified ZnO card, retain the exact card contract');
  assert.match(await pubChemZnO.innerText(), /Zinc Oxide[\s\S]*OZn[\s\S]*PubChem[\s\S]*Record 3007857/u);
  const pubChemContext = { stage: 'visible UI load', query: 'ZnO', sourceId: 'pubchem', kind: 'structures', recordId: '3007857' };
  activeSearchContext = pubChemContext;
  let pubChemZnOOutcome;
  try { pubChemZnOOutcome = await loadCardOutcome(pubChemZnO, 30_000, { position: { x: 48, y: 18 } }); }
  finally { if (activeSearchContext === pubChemContext) activeSearchContext = null; }
  assert.equal(pubChemZnOOutcome.failure, null, `PubChem ZnO must load its same-CID source representation: ${pubChemZnOOutcome.failure || ''}`);
  assert.equal(await page.locator('#detail-id').innerText(), '3007857');
  assert.equal(await page.locator('#detail-source').innerText(), 'PubChem');
  assert.match(await page.locator('#model-title').innerText(), /Zinc Oxide/u);
  assert.match(await page.locator('#model-summary').innerText(), /PubChem 2D structure depiction/u);
  assert.match(await page.locator('#model-summary').innerText(), /not physical 3D distances/u);
  assert.match(await page.locator('#viewer-caption-text').innerText(), /source 2D depiction, not physical 3D geometry/u);
  assert.match(await page.locator('#search-status').innerText(), /2D depiction; its coordinates are not physical 3D distances/u);
  assert.equal(await page.locator('#atom-count').innerText(), '2');
  const waterToZnOPixels = await page.locator('#viewer-host canvas').first().screenshot();
  assert.notEqual(sha256(waterPixelsBeforeZnO), sha256(waterToZnOPixels), 'same-user ZnO selection must replace Water with visibly different rendered coordinates');
  saveImage('zno-pubchem-2d-visible.png', await page.locator('.viewer-column').screenshot());
  const znORepresentationObservations = networkObservations.filter(item => item.host === 'pubchem.ncbi.nlm.nih.gov'
    && item.path.endsWith('/cid/3007857/SDF') && item.search?.stage === 'visible UI load' && item.search?.query === 'ZnO' && item.mockFixture == null);
  assert.deepEqual(znORepresentationObservations.map(item => [item.recordType, item.status]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    [['2d', 200], ['3d', 404]], 'ZnO must use the one observed same-CID 2D fallback after the genuine 3D-missing response');
  loadedSourceIds.add('pubchem');
  evidence.znOSelection = { query: 'ZnO', kind: 'structures', sourceSelection: 'All available sources', exactCards: znOCardCount, currentOdbxZnOOutcome,
    selectedCard: { source: 'pubchem', recordId: '3007857', title: await pubChemZnO.locator('.result-title').innerText(), metadata: await pubChemZnO.locator('.result-meta').innerText() },
    loadedRepresentation: { dimension: 2, label: await page.locator('#model-summary').innerText(), sourceId: await page.locator('#detail-source').innerText(), recordId: await page.locator('#detail-id').innerText(), atoms: 2,
      status: await page.locator('#search-status').innerText(), canvasBeforeSHA256: sha256(waterPixelsBeforeZnO), canvasAfterSHA256: sha256(waterToZnOPixels) },
    providerResponses: znORepresentationObservations };
  check('default-all-source-zno-pubchem-2d-fallback-replaces-water-with-visible-same-cid-geometry', evidence.znOSelection);

  const beforeCrystalPixels = await page.locator('#viewer-host canvas').first().screenshot();
  const mc3dOutcome = await loadCardOutcome(mc3dZnO, 35_000, { position: { x: 320, y: 70 } });
  assert.equal(mc3dOutcome.failure, null, `MC3D ZnO crystal selection must load: ${mc3dOutcome.failure || ''}`);
  assert.equal(await page.locator('#detail-id').innerText(), '4423310c-1ab9-467f-96c5-258a41b3fce1');
  assert.match(await page.locator('#model-summary').innerText(), /periodic crystal structure.*source\/display cell/u);
  assert.equal(await page.locator('#atom-count').innerText(), '4');
  assert.notEqual(sha256(await page.locator('#viewer-host canvas').first().screenshot()), sha256(beforeCrystalPixels), 'MC3D crystal must replace the same-CID molecule depiction with crystal pixels');
  const mc3dPixelHash = sha256(await page.locator('#viewer-host canvas').first().screenshot());
  saveImage('zno-mc3d-crystal-3d-visible.png', await page.locator('.viewer-column').screenshot());
  const crystalTransitions = [
    { source: 'materials-cloud-mc3d-pbe-v1', recordId: '4423310c-1ab9-467f-96c5-258a41b3fce1', atoms: 4, canvasSHA256: mc3dPixelHash, activatedCardArea: 'whitespace' },
  ];
  if (await odbxZnO.count()) {
    const odbxOutcome = await loadCardOutcome(odbxZnO, 35_000, { position: { x: 320, y: 70 } });
    assert.equal(odbxOutcome.failure, null, `returned ODBX ZnO crystal selection must load from card whitespace: ${odbxOutcome.failure || ''}`);
    assert.equal(await page.locator('#detail-id').innerText(), 'camd-oqmd_4908');
    assert.match(await page.locator('#detail-source').innerText(), /Open Database of Xtals/u);
    assert.equal(await page.locator('#atom-count').innerText(), '4');
    const odbxPixelHash = sha256(await page.locator('#viewer-host canvas').first().screenshot());
    assert.notEqual(odbxPixelHash, mc3dPixelHash, 'the clicked ODBX card must replace the MC3D record in the rendered scene');
    crystalTransitions.push({ source: 'optimade-odbx-misc', recordId: 'camd-oqmd_4908', atoms: 4, canvasSHA256: odbxPixelHash, activatedCardArea: 'whitespace' });
    loadedSourceIds.add('optimade-odbx-misc');
  }
  evidence.znOSelection.crystalTransitions = crystalTransitions;
  loadedSourceIds.add('materials-cloud-mc3d-pbe-v1');
  check('zno-cross-source-crystal-cards-update-source-identity-and-rendered-scene', evidence.znOSelection.crystalTransitions);

  const coveredZnOIds = new Set([
    'pubchem\u00003007857',
    'materials-cloud-mc3d-pbe-v1\u00004423310c-1ab9-467f-96c5-258a41b3fce1',
    ...(capabilityIds.structures.includes('optimade-odbx-misc') ? ['optimade-odbx-misc\u0000camd-oqmd_4908'] : []),
  ]);
  const blockedZnOSources = new Map(); const remainingZnOCards = []; const coveredZnOIdsPresent = new Set();
  let disorderedNomadImagesRetained = false;
  for (let index = 0; index < znOCardCount; index++) {
    const card = znOCards.nth(index), recordId = await card.getAttribute('data-record-id'), sourceId = await card.getAttribute('data-source-id');
    const coveredKey = `${sourceId}\u0000${recordId}`;
    if (coveredZnOIds.has(coveredKey)) { coveredZnOIdsPresent.add(coveredKey); continue; }
    if (blockedZnOSources.has(sourceId)) { remainingZnOCards.push({ sourceId, recordId, outcome: 'not-requested-after-same-source-rate-limit' }); continue; }
    const sceneCanvas = page.locator('#viewer-host canvas').first();
    const beforeCapture = await captureStableCanvas(sceneCanvas);
    const before = beforeCapture.bytes;
    const priorModel = await page.evaluate(() => {
      const state = window.__dataViewer?.getState?.();
      return { recordId: state?.recordId ?? null, sourceId: state?.selectedSource ?? null, sourceUrl: state?.sourceUrl ?? null,
        sourceName: state?.sourceName ?? null, format: state?.format ?? null, atomCount: state?.atomCount ?? null,
        title: document.querySelector('#model-title')?.textContent?.trim() ?? null };
    });
    const priorRendererView = await page.evaluate(() => window.__dataViewer?.getRendererView?.() ?? null);
    const priorDetailSource = await page.locator('#detail-source').innerText();
    const context = { stage: 'visible UI load', query: 'ZnO', sourceId, kind: 'structures', recordId };
    activeSearchContext = context;
    let outcome;
    try { outcome = await loadCardOutcome(card, 30_000); }
    finally { if (activeSearchContext === context) activeSearchContext = null; }
    const afterCapture = await captureStableCanvas(sceneCanvas, { maskOverlay: Boolean(outcome.failure) });
    const after = afterCapture.bytes;
    if (outcome.failure) {
      evidence.znOSelection.lastCardFailure = { sourceId, recordId, status: outcome.failure, priorRecordId: priorModel.recordId,
        beforeCanvas: { sha256: beforeCapture.sha256, stable: beforeCapture.stable, captures: beforeCapture.captures },
        afterCanvas: { sha256: afterCapture.sha256, stable: afterCapture.stable, captures: afterCapture.captures } };
      evidence.znOSelection.remainingCards = remainingZnOCards; save();
      if (/rate-limited this request/u.test(outcome.failure)) {
        blockedZnOSources.set(sourceId, { reason: 'one visible UI load returned provider rate limit; no more records from this source were requested', recordId, status: outcome.failure });
        remainingZnOCards.push({ sourceId, recordId, outcome: 'source-stopped-after-rate-limit', status: outcome.failure });
        continue;
      }
      if (sourceId === 'pubchem' && /no retrievable 2D SDF record|no usable 2D SDF/u.test(outcome.failure)) {
        assert.equal(await page.locator('#detail-id').innerText(), outcome.state.recordId, 'a missing PubChem representation must preserve the preceding record identity');
        assert.equal(await page.locator('#viewer-overlay [role="alert"]').isVisible(), true, 'unavailable depiction must be explained over the retained scene');
        remainingZnOCards.push({ sourceId, recordId, outcome: 'no-2d-or-3d-representation', status: outcome.failure,
          previousRecordId: outcome.state.recordId, visibleAlert: await page.locator('#viewer-overlay [role="alert"]').innerText() });
        evidence.znOSelection.remainingCards = remainingZnOCards; save();
        continue;
      }
      if (sourceId === 'optimade-nomad'
        && outcome.failure === 'Load failed. Data source: NOMAD: disordered or non-element species cannot be represented as XYZ atoms') {
        const overlay = page.locator('#viewer-overlay');
        const visibleAlert = overlay.locator('[role="alert"]');
        const overlayDiagnostic = await overlay.evaluate(element => ({
          id: element.id, className: element.className, hidden: element.hidden,
          roleAlertCount: element.querySelectorAll('[role="alert"]').length,
          text: (element.innerText || '').slice(0, 500), html: element.innerHTML.slice(0, 1000),
        }));
        evidence.znOSelection.lastCardFailure = { ...evidence.znOSelection.lastCardFailure, overlayDiagnostic };
        save();
        assert.equal(overlayDiagnostic.roleAlertCount, 1,
          `the settled failed selection must leave one accessible alert in #viewer-overlay: ${JSON.stringify(overlayDiagnostic)}`);
        const visibleAlertBounds = await visibleAlert.boundingBox();
        const viewerHudBounds = await page.locator('.viewer-hud').boundingBox();
        const visibleFailureFrame = await page.locator('.viewer-column').screenshot();
        const disorderImagesRetained = !disorderedNomadImagesRetained;
        if (disorderImagesRetained) {
          saveImage('nomad-disordered-before.png', before);
          saveImage('nomad-disordered-after-masked.png', after);
          saveImage('nomad-disordered-visible.png', visibleFailureFrame);
          disorderedNomadImagesRetained = true;
        }
        evidence.znOSelection.lastCardFailure = { ...evidence.znOSelection.lastCardFailure,
          overlayBounds: visibleAlertBounds, hudBounds: viewerHudBounds,
          visibleFailureScreenshotSHA256: sha256(visibleFailureFrame), screenshotSetRetained: disorderImagesRetained };
        save();
        assert.ok(priorModel.recordId, 'the unsupported NOMAD entry must leave a prior model to compare');
        assert.ok(priorModel.title, 'the prior model title must be available for failure attribution');
        assert.equal(outcome.state.recordId, priorModel.recordId, 'a disordered source entry must not replace the prior model identity');
        assert.equal(outcome.state.selectedSource, priorModel.sourceId, 'a disordered source entry must not change active source identity');
        assert.equal(outcome.state.sourceUrl, priorModel.sourceUrl, 'source URL provenance must remain bound to the retained record');
        assert.equal(outcome.state.format, priorModel.format, 'the retained record format must remain unchanged');
        assert.equal(await page.locator('#detail-id').innerText(), priorModel.recordId, 'retained detail identity must remain visible');
        assert.equal(await page.locator('#detail-source').innerText(), priorDetailSource, 'retained source details must remain visible');
        assert.equal(await page.locator('#model-title').innerText(), priorModel.title, 'retained model title must remain visible');
        const pressedCards = page.locator('#result-list .result-card[aria-pressed="true"]');
        assert.equal(await pressedCards.count(), 1, 'exactly the prior successfully rendered card must remain selected');
        assert.equal(await pressedCards.getAttribute('data-record-id'), priorModel.recordId);
        assert.equal(await pressedCards.getAttribute('data-source-id'), priorModel.sourceId);
        assert.equal(Number((await page.locator('#atom-count').innerText()).replace(/,/gu, '')), priorModel.atomCount,
          'the retained model atom count must remain unchanged');
        assert.equal(await card.getAttribute('aria-pressed'), 'false', 'an unrenderable card must not appear selected');
        const alert = visibleAlert;
        assert.equal(await alert.isVisible(), true, 'the failed source record must have a visible retained-model notice');
        assert.ok(visibleAlertBounds?.width > 0 && visibleAlertBounds.height > 0, 'the visible error notice must have measurable bounds');
        assert.ok(viewerHudBounds?.width > 0 && viewerHudBounds.height > 0, 'the viewer HUD must have measurable bounds');
        assert.ok(visibleAlertBounds.y >= viewerHudBounds.y + viewerHudBounds.height,
          'the retained-model notice must not overlap the viewer HUD');
        assert.match(await alert.innerText(), /Could not load .*Still displaying /u);
        assert.match(await alert.innerText(), new RegExp(priorModel.title.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'));
        const afterRendererView = await page.evaluate(() => window.__dataViewer?.getRendererView?.() ?? null);
        assert.ok(Array.isArray(priorRendererView) && priorRendererView.length > 0 && priorRendererView.every(Number.isFinite), 'the retained scene must expose a valid renderer view');
        assert.ok(Array.isArray(afterRendererView) && afterRendererView.length === priorRendererView.length && afterRendererView.every(Number.isFinite), 'failed selection must preserve a valid renderer view');
        const rendererViewMaxDelta = Math.max(...priorRendererView.map((value, index) => Math.abs(afterRendererView[index] - value)));
        assert.ok(priorRendererView.every((value, index) => Math.abs(afterRendererView[index] - value) <= 1e-9 + 1e-9 * Math.abs(value)),
          `rejecting disordered sites must preserve the renderer view; max delta ${rendererViewMaxDelta}`);
        const preservedScenePixels = compareCameraPixels(before, after);
        const priorSceneInk = sceneInkMetrics(before);
        assert.ok(priorSceneInk.dominantBackgroundPixels > priorSceneInk.width * priorSceneInk.height * 0.5,
          'the canvas must have a dominant background for a reliable nonblank-scene comparison');
        assert.ok(priorSceneInk.sceneInkPixels > 100,
          'the central plot region must contain visible model pixels, not only a HUD/footer or cleared frame');
        const preservedSceneEvidence = { before: { sha256: beforeCapture.sha256, stable: beforeCapture.stable, captures: beforeCapture.captures },
          after: { sha256: afterCapture.sha256, stable: afterCapture.stable, captures: afterCapture.captures },
          changedPixels: preservedScenePixels.changedPixels, maxChannelDelta: preservedScenePixels.maxChannelDelta,
          meanMaxChannelDeltaRaw: preservedScenePixels.meanMaxChannelDeltaRaw, rendererViewMaxDelta, priorSceneInk,
          overlayBounds: visibleAlertBounds, hudBounds: viewerHudBounds,
          comparison: 'Stable canvas-element screenshots before/after; full viewer screenshot retained separately with the error alert visible.' };
        evidence.znOSelection.lastCardFailure = { sourceId, recordId, status: outcome.failure, priorRecordId: priorModel.recordId,
          ...preservedSceneEvidence };
        save();
        assert.ok(beforeCapture.stable && afterCapture.stable, 'scene comparison requires stable before and after canvas frames');
        assert.ok(preservedScenePixels.changedPixels <= 100 && preservedScenePixels.maxChannelDelta <= 16
          && preservedScenePixels.meanMaxChannelDeltaRaw <= 0.001,
        `rejecting disordered sites must preserve the rendered prior scene within the reviewed raster tolerance: ${JSON.stringify(preservedScenePixels)}`);
        assert.equal(await page.locator('#export-button').isDisabled(), false, 'the retained record must remain exportable');
        assert.equal(await page.locator('#reset-button').isDisabled(), false, 'viewer controls must remain usable after this rejected selection');
        await page.locator('#reset-button').click(); await page.waitForTimeout(100);
        assert.equal(await page.locator('#detail-id').innerText(), priorModel.recordId, 'using Reset after rejection must retain the prior model');
        assert.equal(await alert.isVisible(), true, 'using viewer controls must not hide the rejected-result notice');
        const exportResult = await downloadEvidence('#export-button');
        const exportedRecord = JSON.parse(exportResult.bytes.toString('utf8'));
        assert.equal(exportedRecord.id, priorModel.recordId, 'export must retain the previous record ID');
        assert.equal(exportedRecord.source, priorModel.sourceId, 'export must retain the previous source identity');
        assert.equal(exportedRecord.sourceUrl, priorModel.sourceUrl, 'export must retain the previous source URL');
        remainingZnOCards.push({ sourceId, recordId, resultText: outcome.resultText, outcome: 'source-record-not-representable',
          reason: 'disordered or non-element species cannot be represented as XYZ atoms', previousRecordId: priorModel.recordId,
          previousSourceId: priorModel.sourceId, previousSourceUrl: priorModel.sourceUrl, previousSourceName: priorModel.sourceName,
          previousDetailSource: priorDetailSource, previousTitle: priorModel.title, previousFormat: priorModel.format,
          previousAtomCount: priorModel.atomCount, visibleAlert: await alert.innerText(), status: outcome.failure, priorScenePreserved: true,
          screenshotSetRetained: disorderImagesRetained,
          rendererViewMaxDelta, preservedScenePixels,
          exportedRecord: { filename: exportResult.filename, sha256: exportResult.sha256, recordId: exportedRecord.id, sourceId: exportedRecord.source,
            sourceUrl: exportedRecord.sourceUrl }, controlsEnabled: true });
        evidence.znOSelection.remainingCards = remainingZnOCards; save();
        continue;
      }
      throw new Error(`ZnO record ${sourceId}/${recordId} failed instead of loading or reporting an expected unavailable depiction: ${outcome.failure}`);
    }
    assert.equal(await card.getAttribute('aria-pressed'), 'true', `${sourceId}/${recordId} selected card identity`);
    assert.equal(await page.locator('#detail-id').innerText(), recordId, `${sourceId}/${recordId} visible detail identity`);
    const cardMetadata = await card.locator('.result-meta').innerText(), displayedSource = await page.locator('#detail-source').innerText();
    assert.ok(cardMetadata.includes(displayedSource), `${sourceId}/${recordId} visible provider identity must match the selected card metadata`);
    const atoms = Number(await page.locator('#atom-count').innerText().then(value => value.replace(/,/gu, '')));
    assert.ok(Number.isInteger(atoms) && atoms > 0, `${sourceId}/${recordId} must render a nonempty model`);
    remainingZnOCards.push({ sourceId, recordId, outcome: 'loaded-and-rendered', title: await page.locator('#model-title').innerText(), atoms,
      canvasSHA256: sha256(after), canvasChanged: sha256(after) !== sha256(before), status: await page.locator('#search-status').innerText() });
    evidence.znOSelection.remainingCards = remainingZnOCards; save();
    loadedSourceIds.add(sourceId);
  }
  evidence.znOSelection.remainingCards = remainingZnOCards;
  evidence.znOSelection.stoppedSourcesAfterSingleRateLimit = [...blockedZnOSources.entries()].map(([sourceId, detail]) => ({ sourceId, ...detail }));
  assert.equal(remainingZnOCards.length + coveredZnOIdsPresent.size, znOCardCount, 'every selectable ZnO card must be visited once unless later same-source records are blocked after a single 429');
  evidence.znOSelection.precoveredReturnedCards = [...coveredZnOIdsPresent];
  check('every-returned-zno-result-card-visited-once-without-retrying-throttled-sources', { totalCards: znOCardCount,
    visited: remainingZnOCards.length, precoveredReturned: coveredZnOIdsPresent.size,
    stoppedSourcesAfterRateLimit: evidence.znOSelection.stoppedSourcesAfterSingleRateLimit });

  const pubchemOnlyZnO = await search('ZnO', 'pubchem', 'structures');
  const exactPubchemZnO = page.locator('#result-list .result-card[data-source-id="pubchem"][data-record-id="3007857"]');
  assert.equal(await exactPubchemZnO.count(), 1, 'PubChem-only ZnO results must include the exact CID 3007857');
  evidence.znOSelection.pubchemOnly = { exactResults: await pubchemOnlyZnO.count(), selectedSource: 'pubchem', exactCidPresent: true };
  check('zno-pubchem-only-search-shows-exact-cid-result', evidence.znOSelection.pubchemOnly);
  const crystalBeforeWater = await page.locator('#viewer-host canvas').first().screenshot();
  const waterAfterCrystalCards = await search('water', 'pubchem', 'structures');
  const waterKeyboard = await loadCardOutcome(waterAfterCrystalCards.first(), 30_000, 'keyboard');
  assert.equal(waterKeyboard.failure, null); assert.equal(await page.locator('#detail-id').innerText(), '962');
  assert.equal(await page.locator('#detail-source').innerText(), 'PubChem'); assert.match(await page.locator('#model-title').innerText(), /Water/u);
  assert.notEqual(sha256(await page.locator('#viewer-host canvas').first().screenshot()), sha256(crystalBeforeWater), 'keyboard-activated PubChem molecule must replace the prior crystal pixels');
  evidence.znOSelection.crystalToMolecule = { source: 'pubchem', recordId: '962', atoms: Number(await page.locator('#atom-count').innerText()), activation: 'keyboard Enter', canvasChanged: true };
  evidence.znOSelection.pubchemRequestPacing = { minimumIntervalMs: 650, requests: pubchemPacing.requests, totalWaitedMs: pubchemPacing.waitedMs,
    observedRecords: networkObservations.filter(item => item.host === 'pubchem.ncbi.nlm.nih.gov' && item.search?.query === 'ZnO' && item.mockFixture == null).length };
  await page.unroute('https://pubchem.ncbi.nlm.nih.gov/**', pacedPubchemPassThrough);
  check('crystal-to-molecule-keyboard-selection-updates-visible-record-and-rendered-scene', evidence.znOSelection.crystalToMolecule);

  async function runControlledUiFixtures() {
  const mockJsonHeaders = { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'no-store' };
  const noRepresentationCid = '9999999998'; let noRepresentationRequests = 0;
  const noRepresentation3dUrl = `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${noRepresentationCid}/SDF?record_type=3d`;
  const noRepresentation2dUrl = `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${noRepresentationCid}/SDF?record_type=2d`;
  const noRepresentation3dRoute = exactUrlPattern(noRepresentation3dUrl);
  const noRepresentation2dRoute = exactUrlPattern(noRepresentation2dUrl);
  const sentinelLeakPattern = new RegExp(`^https://pubchem\\.ncbi\\.nlm\\.nih\\.gov/rest/pug/compound/cid/${noRepresentationCid}/SDF(?:\\?.*)?$`, 'u');
  let noRepresentationSentinelLeaks = 0;
  const noRepresentationSentinelGuard = async route => { noRepresentationSentinelLeaks++; await route.abort('blockedbyclient'); };
  const notFoundFixture = async route => { noRepresentationRequests++; await route.fulfill({ status: 404, headers: mockJsonHeaders, body: 'Verifier-controlled no-record fixture; not a provider observation.' }); };
  await page.route(sentinelLeakPattern, noRepresentationSentinelGuard);
  await page.route(noRepresentation3dRoute, notFoundFixture); await page.route(noRepresentation2dRoute, notFoundFixture);
  activeMockFixture = 'controlled-pubchem-no-representation';
  const noRepresentationContext = { stage: 'visible UI load', query: noRepresentationCid, sourceId: 'pubchem', kind: 'structures', recordId: noRepresentationCid, mockFixture: activeMockFixture };
  try {
    const impossibleCidCard = (await search(noRepresentationCid, 'pubchem', 'structures')).first();
    const priorWaterPixels = await page.locator('#viewer-host canvas').first().screenshot();
    activeSearchContext = noRepresentationContext;
    const failure = await loadCardOutcome(impossibleCidCard, 15_000);
    assert.match(failure.failure || '', /^Load failed\. PubChem: PubChem has no 3D conformer/u);
    assert.equal(noRepresentationRequests, 2, 'controlled unavailable representation performs one 3D and one same-CID 2D request');
    assert.equal(noRepresentationSentinelLeaks, 0, 'controlled fake CID requests cannot leak to the live provider if an exact fixture matcher is stale');
    const controlledNoRepresentationResponses = networkObservations.filter(item => item.host === 'pubchem.ncbi.nlm.nih.gov'
      && item.path === `/rest/pug/compound/cid/${noRepresentationCid}/SDF` && item.search?.recordId === noRepresentationCid
      && item.mockFixture === 'controlled-pubchem-no-representation');
    assert.deepEqual(controlledNoRepresentationResponses.map(item => [item.recordType, item.status]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      [['2d', 404], ['3d', 404]], 'both representation failures must come from the explicit controlled route fixture');
    assert.equal(await impossibleCidCard.getAttribute('aria-pressed'), 'false', 'failed record must not be marked as selected');
    assert.equal(await page.locator('#detail-id').innerText(), '962'); assert.match(await page.locator('#model-title').innerText(), /Water/u);
    const alert = page.locator('#viewer-overlay [role="alert"]'); assert.equal(await alert.isVisible(), true);
    assert.match(await alert.innerText(), /Could not load PubChem CID 9999999998[\s\S]*Still displaying Water.*PubChem/u);
    const visibleFailureFrame = await page.locator('.viewer-column').screenshot();
    const overlayMask = await page.addStyleTag({ content: '.viewer-overlay{visibility:hidden!important}' });
    let unchangedWaterPixels;
    try { unchangedWaterPixels = await page.locator('#viewer-host canvas').first().screenshot(); }
    finally { await overlayMask.evaluate(style => style.remove()); }
    const unchangedWaterHash = sha256(unchangedWaterPixels);
    assert.equal(unchangedWaterHash, sha256(priorWaterPixels), 'failed load preserves the prior Water canvas under identical Results layout with only the alert masked for comparison');
    evidence.resultsWorkspace.unavailableRepresentation = { kind: 'controlled same-origin interception, not a provider observation', cid: noRepresentationCid,
      requests: noRepresentationRequests, selectedCardPressed: await impossibleCidCard.getAttribute('aria-pressed'), displayedPriorId: await page.locator('#detail-id').innerText(),
      responses: controlledNoRepresentationResponses, sentinelLeaks: noRepresentationSentinelLeaks, overlay: await alert.innerText(),
      visibleAlertScreenshotSHA256: sha256(visibleFailureFrame), screenshotName: null, screenshotRetained: false,
      comparison: 'Same Results layout; the full translucent overlay was temporarily masked in a supplemental screenshot because its backdrop and blur cover the canvas clip.',
      unchangedCanvasSHA256: unchangedWaterHash, status: failure.failure };
  } finally { activeSearchContext = null; activeMockFixture = null; await page.unroute(noRepresentation3dRoute, notFoundFixture); await page.unroute(noRepresentation2dRoute, notFoundFixture); await page.unroute(sentinelLeakPattern, noRepresentationSentinelGuard); }
  check('missing-3d-and-2d-representation-keeps-prior-model-unselected-card-and-visible-prior-identity', evidence.resultsWorkspace.unavailableRepresentation);

  const emptyFixtureUrl = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/controlled-empty-result-fixture/cids/JSON';
  const emptyFixture = route => route.fulfill({ status: 200, headers: mockJsonHeaders, body: JSON.stringify({ IdentifierList: { CID: [] } }) });
  await page.route(emptyFixtureUrl, emptyFixture);
  try {
    const emptyCards = await search('controlled-empty-result-fixture', 'pubchem', 'structures');
    assert.equal(await emptyCards.count(), 0);
    assert.match(await page.locator('#search-status').innerText(), /No exact identity matches/u);
    assert.equal((await page.evaluate(() => window.__dataViewer.getState())).atomCount, 3);
    evidence.resultsWorkspace.empty = { kind: 'controlled same-origin browser route fixture, not a provider observation', status: await page.locator('#search-status').innerText() };
  } finally { await page.unroute(emptyFixtureUrl, emptyFixture); }

  const errorFixtureUrl = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/controlled-error-fixture/cids/JSON';
  // A 503 establishes provider-wide backoff. Use a 500 for this UI outage case;
  // the partial-source fixture below separately covers 503 responses.
  const errorFixture = route => route.fulfill({ status: 500, headers: mockJsonHeaders, body: JSON.stringify({ Fault: { Message: 'Verifier-controlled temporary outage.' } }) });
  await page.route(errorFixtureUrl, errorFixture);
  try {
    const errorCards = await search('controlled-error-fixture', 'pubchem', 'structures');
    assert.equal(await errorCards.count(), 0);
    assert.match(await page.locator('#search-status').innerText(), /Search failed\..*PubChem.*temporarily unavailable/iu);
    evidence.resultsWorkspace.error = { kind: 'controlled same-origin browser route fixture, not a provider observation', status: await page.locator('#search-status').innerText() };
  } finally { await page.unroute(errorFixtureUrl, errorFixture); }

  const relatedFixtureUrl = 'https://search.rcsb.org/rcsbsearch/v2/query';
  const relatedFixture = async route => {
    const requestBody = route.request().postData() || '';
    assert.match(requestBody, /controlled-related-ui-fixture/u, 'visible related-mode query text must be sent to the mocked RCSB search');
    await route.fulfill({ status: 200, headers: mockJsonHeaders,
      body: JSON.stringify({ result_set: [{ identifier: '1CRN', score: 0.5 }] }) });
  };
  await page.route(relatedFixtureUrl, relatedFixture);
  activeMockFixture = 'controlled-related-mentions-ui-fixture';
  try {
    await selectSource('rcsb-pdb', 'structures');
    await page.locator('#search-mode').selectOption('broad');
    await page.locator('#query').fill('controlled-related-ui-fixture');
    await page.locator('#results-tab').click();
    const priorRelatedScene = { id: await page.locator('#detail-id').innerText(), source: await page.locator('#detail-source').innerText(),
      atoms: await page.locator('#atom-count').innerText(), pixels: sha256(await page.locator('#viewer-host canvas').first().screenshot()) };
    const relatedContext = { stage: 'visible UI search', query: 'controlled-related-ui-fixture', sourceId: 'rcsb-pdb', kind: 'structures', mockFixture: activeMockFixture };
    await page.locator('#edit-search').click();
    activeSearchContext = relatedContext;
    await page.locator('#search-form button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector('#search-status')?.textContent !== 'Searching available sources…'
      && document.querySelector('#cancel-search')?.hidden === true, null, { timeout: 15_000 });
    activeSearchContext = null;
    const relatedCard = page.locator('#related-result-list .result-card');
    assert.equal(await page.locator('#result-list .result-card').count(), 0, 'related text hits must not enter exact identity results');
    assert.equal(await relatedCard.count(), 1); assert.equal(await relatedCard.getAttribute('data-match-type'), 'related');
    assert.equal(await relatedCard.getAttribute('data-record-id'), '1CRN'); assert.equal(await relatedCard.getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('#related-results-section').isVisible(), true);
    assert.equal(await page.locator('#related-results-heading').innerText(), 'RELATED MENTIONS');
    assert.deepEqual({ id: await page.locator('#detail-id').innerText(), source: await page.locator('#detail-source').innerText(),
      atoms: await page.locator('#atom-count').innerText(), pixels: sha256(await page.locator('#viewer-host canvas').first().screenshot()) }, priorRelatedScene,
    'searching related mentions does not select or replace the current model');
    evidence.resultsWorkspace.related = { kind: 'controlled browser route fixture, not a provider observation', query: 'controlled-related-ui-fixture',
      exactCards: 0, relatedCards: 1, relatedRecordId: '1CRN', separateSection: true, selected: false, priorScenePreserved: true };
  } finally { activeSearchContext = null; activeMockFixture = null; await page.unroute(relatedFixtureUrl, relatedFixture); }
  await ensureSearchWorkspace();
  await page.locator('#search-mode').selectOption('exact');
  check('related-text-mentions-stay-separate-from-exact-identity-cards', evidence.resultsWorkspace.related);

  const cancelFixtureUrl = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/controlled-cancel-fixture/cids/JSON';
  const cancelFixture = async route => { await new Promise(resolve => setTimeout(resolve, 1_200)); try { await route.fulfill({ status: 200, headers: mockJsonHeaders, body: JSON.stringify({ IdentifierList: { CID: [] } }) }); } catch { /* cancellation may dispose of the pending route */ } };
  await page.route(cancelFixtureUrl, cancelFixture);
  try {
    await selectSource('pubchem', 'structures'); await page.locator('#query').fill('controlled-cancel-fixture'); await page.locator('#search-form button[type="submit"]').click();
    await page.locator('#cancel-search').waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal(await page.locator('#search-status').innerText(), 'Searching available sources…');
    assert.equal(await page.locator('#search-tab').isDisabled(), true, 'Search cannot hide the only Cancel control while a request is pending');
    await page.locator('#cancel-search').click();
    assert.equal(await page.locator('#search-status').innerText(), 'Search cancelled. No results from this search are shown.');
    assert.equal(await page.locator('#search-tab').isDisabled(), false, 'cancel restores access to the Search tab');
    assert.equal(await page.locator('#result-list .result-card').count(), 0);
    assert.equal((await page.evaluate(() => window.__dataViewer.getState())).atomCount, 3);
    evidence.resultsWorkspace.cancelled = { kind: 'controlled delayed browser route fixture, not a provider observation', modelAtomsPreserved: 3 };
  } finally { await page.unroute(cancelFixtureUrl, cancelFixture); }

  let controlledFailureRequests = 0;
  const genericErrorFixture = async route => {
    const requestUrl = new URL(route.request().url());
    const applicationUrl = new URL(page.url());
    // On the deployed origin, the same-origin electronic library is part of
    // the application under test. Fail only external provider traffic.
    if (requestUrl.origin === applicationUrl.origin && requestUrl.pathname.startsWith(applicationUrl.pathname)) {
      await route.continue();
      return;
    }
    controlledFailureRequests++;
    try { if (controlledRouteObservations.length < 32) controlledRouteObservations.push({ fixture: activeMockFixture,
      search: activeSearchContext, host: requestUrl.host, path: requestUrl.pathname.slice(0, 180), method: route.request().method(), status: 503 }); } catch { /* bounded mock receipt only */ }
    await route.fulfill({ status: 503, headers: mockJsonHeaders, body: JSON.stringify({ error: 'Verifier-only partial failure fixture.' }) });
  };
  const partialPubChemCidsUrl = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/fastformula/H2O/cids/JSON';
  const partialPubChemPropertiesUrl = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/962/property/Title,IUPACName,MolecularFormula/JSON';
  const partialPubChemCidsFixture = route => route.fulfill({ status: 200, headers: mockJsonHeaders, body: JSON.stringify({ IdentifierList: { CID: [962] } }) });
  const partialPubChemPropertiesFixture = route => route.fulfill({ status: 200, headers: mockJsonHeaders,
    body: JSON.stringify({ PropertyTable: { Properties: [{ CID: 962, Title: 'Water', IUPACName: 'oxidane', MolecularFormula: 'H2O' }] } }) });
  activeMockFixture = 'controlled-h2o-partial-failure';
  await page.route('https://**/*', genericErrorFixture);
  await page.route(partialPubChemCidsUrl, partialPubChemCidsFixture);
  await page.route(partialPubChemPropertiesUrl, partialPubChemPropertiesFixture);
  try {
    await page.locator('#edit-search').click();
    const allSourcesRow = page.locator('#source-list .source-row').filter({ hasText: 'All available sources' });
    await allSourcesRow.click();
    assert.equal(await allSourcesRow.getAttribute('aria-pressed'), 'true', 'partial-failure fixture must search every available source');
    await page.locator('#query').fill('H2O'); await page.locator('#search-form button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector('#search-status')?.textContent !== 'Searching available sources…'
      && document.querySelector('#cancel-search')?.hidden === true, null, { timeout: 35_000 });
    assert.equal(await page.locator('#results-tab').getAttribute('aria-selected'), 'true');
    const partialCards = page.locator('#result-list .result-card');
    assert.equal(await partialCards.count(), 2, 'the mocked PubChem record and local CAFES H2O record remain visible beside partial errors');
    const partialPubchem = page.locator('#result-list .result-card[data-source-id="pubchem"][data-record-id="962"]');
    const partialCafes = page.locator('#result-list .result-card[data-source-id="cafes-qm9-spatial"][data-record-id="qm9_000003"]');
    assert.equal(await partialPubchem.count(), 1, 'the mocked PubChem H2O identity remains exact');
    assert.equal(await partialCafes.count(), 1, 'the local CAFES H2O source record remains separately identified');
    const partialStatus = await page.locator('#search-status').innerText();
    assert.match(partialStatus, /Found 2 exact records/u);
    assert.match(partialStatus, /sources could not be searched/u);
    assert.ok(controlledFailureRequests > 0, 'at least one other available source must make a request and receive the controlled failure');
    evidence.resultsWorkspace.partial = { kind: 'controlled browser routes: PubChem H2O/CID 962 and local CAFES H2O qm9_000003 exact hits plus synthetic HTTP 503 responses, not provider observations',
      retainedExactCards: 2, retainedExactSourceRecords: [{ source: 'pubchem', recordId: '962' }, { source: 'cafes-qm9-spatial', recordId: 'qm9_000003' }],
      controlledFailureRequests, controlledRoutes: controlledRouteObservations.slice(-16), status: partialStatus };
  } finally {
    await page.unroute('https://**/*', genericErrorFixture);
    await page.unroute(partialPubChemCidsUrl, partialPubChemCidsFixture);
    await page.unroute(partialPubChemPropertiesUrl, partialPubChemPropertiesFixture);
    activeMockFixture = null;
  }
  // The intentional 429 sets provider-wide backoff in this page. Run it last,
  // then reload to isolate later requests from the synthetic cooldown.
  const rateLimitCid = '9999999997'; let rate3dRequests = 0, rate2dRequests = 0;
  const rate3dUrl = `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${rateLimitCid}/SDF?record_type=3d`;
  const rate2dUrl = `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${rateLimitCid}/SDF?record_type=2d`;
  const rate3dRoute = exactUrlPattern(rate3dUrl);
  const rate2dRoute = exactUrlPattern(rate2dUrl);
  const rateSentinelPattern = new RegExp(`^https://pubchem\\.ncbi\\.nlm\\.nih\\.gov/rest/pug/compound/cid/${rateLimitCid}/SDF(?:\\?.*)?$`, 'u');
  let rateSentinelLeaks = 0;
  const rateSentinelGuard = async route => { rateSentinelLeaks++; await route.abort('blockedbyclient'); };
  const mockRate3d = async route => { rate3dRequests++; await route.fulfill({ status: 429,
    headers: { ...mockJsonHeaders, 'retry-after': '17', 'access-control-expose-headers': 'Retry-After' }, body: 'Verifier-controlled 429 fixture; not a provider observation.' }); };
  const mockRate2d = async route => { rate2dRequests++; await route.fulfill({ status: 200, headers: { ...mockJsonHeaders, 'content-type': 'chemical/x-mdl-sdfile' }, body: 'unexpected fallback must not be requested' }); };
  await page.route(rateSentinelPattern, rateSentinelGuard);
  await page.route(rate3dRoute, mockRate3d); await page.route(rate2dRoute, mockRate2d);
  activeMockFixture = 'controlled-pubchem-rate-limit';
  const rateContext = { stage: 'visible UI load', query: rateLimitCid, sourceId: 'pubchem', kind: 'structures', recordId: rateLimitCid, mockFixture: activeMockFixture };
  try {
    const rateCard = (await search(rateLimitCid, 'pubchem', 'structures')).first();
    activeSearchContext = rateContext;
    const outcome = await loadCardOutcome(rateCard, 15_000);
    assert.match(outcome.failure || '', /rate-limited this request\. No automatic retry was made[\s\S]*17 seconds/u);
    assert.equal(rate3dRequests, 1); assert.equal(rate2dRequests, 0, '429 must stop before a 2D fallback request');
    assert.equal(rateSentinelLeaks, 0, 'controlled fake CID must not leak to PubChem if the route matcher misses');
    const controlledRateResponses = networkObservations.filter(item => item.kind === 'response'
      && item.host === 'pubchem.ncbi.nlm.nih.gov' && item.path === `/rest/pug/compound/cid/${rateLimitCid}/SDF`
      && item.search?.stage === 'visible UI load' && item.search?.recordId === rateLimitCid
      && item.search?.sourceId === 'pubchem' && item.status === 429 && item.recordType === '3d'
      && item.mockFixture === 'controlled-pubchem-rate-limit');
    assert.equal(controlledRateResponses.length, 1, 'the visible 429 and Retry-After must come from exactly one controlled response for this exact record request');
    assert.equal(controlledRateResponses[0].retryAfter, '17', 'the exact controlled 429 response must carry the declared Retry-After header');
    assert.equal(await page.locator('#detail-id').innerText(), '962');
    evidence.resultsWorkspace.load429 = { kind: 'controlled browser route fixture, not a live provider observation', recordId: rateLimitCid,
      recordType3dRequests: rate3dRequests, recordType2dRequests: rate2dRequests, sentinelLeaks: rateSentinelLeaks,
      controlledResponses: controlledRateResponses, status: outcome.failure };
  } finally { activeSearchContext = null; activeMockFixture = null; await page.unroute(rate3dRoute, mockRate3d); await page.unroute(rate2dRoute, mockRate2d); await page.unroute(rateSentinelPattern, rateSentinelGuard); }
  check('mock-429-during-3d-load-honors-retry-after-and-does-not-attempt-2d-fallback', evidence.resultsWorkspace.load429);

  recentSearchContext = null;
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.locator('#viewer-host canvas').first().waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForFunction(() => window.__dataViewer?.getState()?.status === 'rendered', null, { timeout: 30_000 });
  await page.locator('#source-list [data-source-id]').first().waitFor({ state: 'visible', timeout: 30_000 });
  evidence.resultsWorkspace.fixtureIsolation = { routeCleanup: true, freshApplicationReload: true,
    mockRequestCount: controlledFailureRequests, mockRequestObservations: controlledRouteObservations.slice(-16),
    followingSearchesCarryMockMarker: false };
  check('results-workspace-empty-error-partial-and-cancel-states', evidence.resultsWorkspace);
  }

  const activeStructureRecords = [
    { source: 'rcsb-pdb', query: '1CRN', kind: 'structures', id: '1CRN', host: 'files.rcsb.org', atoms: 327 },
    { source: 'materials-cloud-mc3d-pbesol-v2', query: 'Si', kind: 'crystals', id: 'e0680921-2121-47f5-b5e3-c536835594d8', host: 'optimade.materialscloud.org', requireCell: true },
  ];
  const activeStructureVisuals = [];
  for (const expected of activeStructureRecords) {
    activeStructureVisuals.push(await verifySourceStructure(expected));
    if (expected.source === 'rcsb-pdb') {
      evidence.viewerControls = await exerciseLoadedStructureControls({ expectedSource: expected.source, expectedId: expected.id, expectedAtoms: expected.atoms });
      check('rcsb-structure-camera-gestures-reset-style-buttons-and-record-exports', evidence.viewerControls);
    }
  }
  evidence.sourceSearches.push(...activeStructureVisuals);
  check('all-active-legacy-structure-clients-search-load-and-render', { records: activeStructureVisuals });

  const expansionRecords = [
    { source: 'materials-cloud-mc3d-pbe-v1', query: 'P2Zn', id: '3f646254-95ef-45a8-a2b4-236a6fb174a6', host: 'optimade.materialscloud.org', sites: 24 },
    { source: 'optimade-odbx-gnome', query: 'CsS6Zr3', id: '000006a8c4', host: 'optimade-gnome.odbx.science', sites: 10,
      allowObservedNoHttpFailure: true, priorSuccess: { runId: '47028585688', query: 'CsS6Zr3', recordId: '000006a8c4', sites: 10 } },
    { source: 'optimade-odbx-misc', query: 'Ge2Li2O5', id: 'law-gnn-Li2Ge2O5_icsd_280481_1', host: 'optimade-misc.odbx.science', sites: 36,
      allowObservedNoHttpFailure: true, priorSuccess: { runId: '47028585688', query: 'Ge2Li2O5', recordId: 'law-gnn-Li2Ge2O5_icsd_280481_1', sites: 36 } },
  ].filter(record => capabilityIds.crystals.includes(record.source));
  const expansionVisuals = [];
  for (const expected of expansionRecords) expansionVisuals.push(await verifySourceStructure({ ...expected, kind: 'crystals', atoms: expected.sites, requireCell: true }));
  evidence.sourceSearches.push(...expansionVisuals);
  check('new-available-optimade-crystal-records-load-and-render-source-bound-3d', { records: expansionVisuals });

  const nomadStructureVisual = await verifySourceStructure({ source: 'optimade-nomad', query: 'SiO2', kind: 'crystals', id: '-2nsqKeGm9AP7ql3dm8vVyPRt_3K',
    host: 'nomad-lab.eu', atoms: 12, requireCell: true, allowIntermittentTimeout: true });
  if (nomadStructureVisual.outcome !== 'intermittent-timeout') evidence.sourceSearches.push(nomadStructureVisual);
  check('nomad-optimade-siO2-search-load-render-or-bounded-intermittent-timeout', { outcome: nomadStructureVisual.outcome || 'loaded-and-rendered', recordId: nomadStructureVisual.recordId || null,
    atomCount: nomadStructureVisual.atomCount || null, hasCell: Boolean(nomadStructureVisual.lattice), timeout: intermittentSourceOutcomes.get('optimade-nomad') || null });

  const nomadSiState = await attemptNomadElectronic('Si', '1EJK0UuAd17kH1qdaTkAR_ISH9nc');
  const knownAluminaId = 'Wq4p4eJG7cDP_W5LiW9rjvowkwUA';
  const nomadAluminaState = await attemptNomadElectronic('Al2O3', knownAluminaId);
  const nomadState = nomadAluminaState || nomadSiState;
  if (nomadState) {
    let retainedErrorOverlay = null;
    if (!nomadAluminaState && nomadSiState) {
      const overlay = page.locator('#viewer-overlay');
      assert.equal(await overlay.isVisible(), true, 'a failed NOMAD replacement must keep its source-specific error alert visible');
      retainedErrorOverlay = await overlay.evaluate(element => ({
        text: element.innerText, passThrough: getComputedStyle(element).pointerEvents === 'none',
        backdropFilter: getComputedStyle(element).backdropFilter,
      }));
      assert.match(retainedErrorOverlay.text, /Still displaying .*NOMAD/iu,
        'the visible alert must name the prior NOMAD record retained behind the failed selection');
      assert.equal(retainedErrorOverlay.passThrough, true, 'a retained graph remains interactive under its nonblocking error alert');
      assert.equal(retainedErrorOverlay.backdropFilter, 'none', 'the retained graph remains readable under the error alert');
    }
    assert.match(await page.locator('#electronic-caption').innerText(), /eV/u);
    await page.locator('[data-view-mode="bands"]').click();
    await page.waitForFunction(() => !document.querySelector('#electronic-plot')?.hidden, null, { timeout: 5_000 });
  const bandImage = await page.locator('#electronic-plot').screenshot();
    await page.locator('#electronic-plot').hover({ position: { x: 280, y: 220 } });
    await page.mouse.down(); await page.mouse.move(410, 290, { steps: 5 }); await page.mouse.up();
    const rotatedBandImage = await page.locator('#electronic-plot').screenshot();
    assert.notEqual(sha256(rotatedBandImage), sha256(bandImage), 'drag must rotate the 3D band plot and change rendered pixels');
    await page.locator('#reset-button').click();
    const resetBandImage = await page.locator('#electronic-plot').screenshot();
    assert.equal(sha256(resetBandImage), sha256(bandImage), 'Reset camera must restore the initial interactive band-plot orientation and pixels');
    evidence.bandRotation = { before: sha256(bandImage), after: sha256(rotatedBandImage), pixelsChanged: true,
      sourceRecordId: nomadState.recordId, reset: { after: sha256(resetBandImage), matchesInitial: true } };
    await page.locator('[data-view-mode="dos"]').click();
    const dosImage = await page.locator('#dos-plot').screenshot(); assert.notEqual(sha256(dosImage), sha256(bandImage));
    assert.match(await page.locator('#dos-plot').getAttribute('aria-label'), /states per electron volt.*energy in electron volts/iu);
    let nomadEnd = await page.evaluate(() => window.__dataViewer.getState());
    assert.equal(nomadEnd.recordId, nomadState.recordId);
    check('nomad-live-bands-dos-numeric-series-units-and-interactive-3d-rotation', { recordId: nomadState.recordId, retainedErrorOverlay,
      bandLineCount: nomadState.electronic.bandLineCount, bandPointCount: nomadState.electronic.bandPointCount,
      dosCurveCount: nomadState.electronic.dosCurveCount, dosPointCount: nomadState.electronic.dosPointCount,
      units: nomadState.electronic.energyUnits, energyReference: nomadState.electronic.energyReference });

    assert.ok(nomadEnd.lattice.sourceCell, 'the selected NOMAD record must expose its source cell for the rollback check');
    assert.equal(nomadEnd.periodicDisplay.atomCount, nomadEnd.atomCount);
    await page.locator('#repeat-x').fill('2'); await page.locator('#repeat-y').fill('1'); await page.locator('#repeat-z').fill('1');
    await page.locator('#repeat-apply').click();
    await page.waitForFunction(() => window.__dataViewer?.getState()?.periodicDisplay?.cells?.join(',') === '2,1,1', null, { timeout: 15_000 });
    await page.locator('[data-view-mode="dos"]').click();
    const graphBeforeRejectedImport = await page.evaluate(() => window.__dataViewer.getState());
    const rejectedCif = `data_invalid_after_electronic\n_cell_length_a 4\n_cell_length_b 4\n_cell_length_c 4\n_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 90\n_space_group_IT_number 1\nloop_\n_atom_site.type_symbol\n_atom_site.fract_x\n_atom_site.fract_y\n_atom_site.fract_z\nC nope 0.5 0.5\n`;
    await page.locator('#file-input').setInputFiles({ name: 'invalid-fractional-coordinate.cif', mimeType: 'chemical/x-cif', buffer: Buffer.from(rejectedCif) });
    await page.waitForFunction(() => document.querySelector('#search-status')?.textContent?.startsWith('File could not be rendered:')
      && document.querySelector('#viewer-host')?.dataset.status === 'rendered', null, { timeout: 20_000 });
    const graphAfterRejectedImport = await page.evaluate(() => window.__dataViewer.getState());
    assert.equal(graphAfterRejectedImport.selectedSource, graphBeforeRejectedImport.selectedSource);
    assert.equal(graphAfterRejectedImport.recordId, graphBeforeRejectedImport.recordId);
    assert.equal(graphAfterRejectedImport.sourceUrl, graphBeforeRejectedImport.sourceUrl);
    assert.equal(graphAfterRejectedImport.viewerMode, 'dos');
    assert.deepEqual(graphAfterRejectedImport.electronic, graphBeforeRejectedImport.electronic);
    assert.deepEqual(graphAfterRejectedImport.lattice.repeat, [2, 1, 1]);
    assert.deepEqual(graphAfterRejectedImport.periodicDisplay.cells, [2, 1, 1]);
    assert.equal(graphAfterRejectedImport.atomCount, graphBeforeRejectedImport.atomCount);
    assert.equal(graphAfterRejectedImport.lattice.sourceSiteCount, graphBeforeRejectedImport.lattice.sourceSiteCount);
    assert.equal(await page.locator('#dos-plot').isVisible(), true, 'failed imported CIF must leave the prior source DOS graph visible');
    assert.match(await page.locator('#electronic-caption').innerText(), /eV/u);
    evidence.sourceSearches.push({ source: 'nomad-electronic', recordId: graphBeforeRejectedImport.recordId,
      rollback: { rejectedLocalCif: true, selectedSource: graphAfterRejectedImport.selectedSource, recordId: graphAfterRejectedImport.recordId,
        viewerMode: graphAfterRejectedImport.viewerMode, repeat: graphAfterRejectedImport.lattice.repeat,
        atomCountBeforeAndAfter: graphAfterRejectedImport.atomCount, bandLineCount: graphAfterRejectedImport.electronic.bandLineCount,
        dosCurveCount: graphAfterRejectedImport.electronic.dosCurveCount } });
    check('rejected-local-structure-preserves-prior-nomad-identity-graph-mode-and-repeat');
    await page.locator('[data-view-mode="bands"]').click();
    await page.waitForFunction(() => !document.querySelector('#electronic-plot')?.hidden, null, { timeout: 5_000 });
    assert.ok(await page.locator('#electronic-plot').evaluate(canvas => canvas.width > 0 && canvas.height > 0));
    await page.locator('[data-view-mode="dos"]').click();
    assert.ok(await page.locator('#dos-plot').evaluate(canvas => canvas.width > 0 && canvas.height > 0));
    assert.match(await page.locator('#dos-plot').getAttribute('aria-label'), /states per electron volt.*energy in electron volts/iu);
    check('nomad-live-bands-dos-numeric-series-and-unit-labels', { recordId: nomadState.recordId });
  } else {
    check('nomad-electronic-current-timeouts-bounded-with-prior-success', { priorSuccessfulUiReceipt: '46992732264',
      timedOutQueries: (intermittentSourceOutcomes.get('nomad-electronic')?.outcomes || []).map(item => ({ query: item.query, recordId: item.recordId })) });
  }

  const archiveCards = await search('water', 'archived-orbital-fields', 'volumes');
  const archiveHomo = archiveCards.filter({ hasText: /HOMO \(MO 5\)/u }).first();
  assert.ok(await archiveHomo.count() > 0, 'volume search must find the exact archived Water HOMO field (MO 5)');
  const archiveState = await loadCard(archiveHomo);
  assert.equal(archiveState.orbital.fieldId, 'mo5', 'the HOMO assertion must bind to the manifest HOMO field, not HOMO-1');
  assert.equal(archiveState.orbital.fieldType, 'orbital'); assert.equal(archiveState.orbital.surfaceCount, 2);
  assert.ok(archiveState.orbital.min < 0 && archiveState.orbital.max > 0);
  assert.equal(archiveState.orbital.datasetId, archivedWater.id); assert.equal(archiveState.orbital.providerId, 'archived-orbital-fields');
  assert.equal(archiveState.orbital.fieldQuantity, 'orbital'); assert.equal(archiveState.orbital.provenanceKind, 'archived-reference');
  const archiveImage = await page.locator('#viewer-host canvas').first().screenshot();
  await page.locator('#orbital-mode').selectOption('probability');
  await page.waitForFunction(() => window.__dataViewer?.getState()?.orbital?.min >= 0, null, { timeout: 10_000 });
  assert.equal((await page.evaluate(() => window.__dataViewer.getState())).orbital.fieldQuantity, 'orbital');
  await page.locator('#orbital-mode').selectOption('phase');
  await page.locator('#orbital-show-atoms').uncheck();
  await page.locator('#orbital-mode').selectOption('cloud');
  await page.waitForFunction(() => /volumetric cloud/u.test(document.querySelector('#orbital-message')?.textContent || ''), null, { timeout: 20_000 });
  const cloudBefore = await page.locator('#viewer-host canvas').first().screenshot();
  const threshold = page.locator('#orbital-isovalue'), startThreshold = Number(await threshold.inputValue()), maxThreshold = Number(await threshold.getAttribute('max'));
  const nextThreshold = Math.min(maxThreshold, startThreshold + Math.max(0.002, startThreshold * 0.2));
  await threshold.evaluate((input, value) => { input.value = String(value); input.dispatchEvent(new Event('input', { bubbles: true })); }, nextThreshold);
  const cloudAfter = await page.locator('#viewer-host canvas').first().screenshot(); assert.notEqual(sha256(cloudAfter), sha256(cloudBefore), 'cloud threshold must change rendered pixels');
  await page.locator('#orbital-clear').click(); const clearedArchive = await page.evaluate(() => window.__dataViewer.getState());
  assert.equal(clearedArchive.orbital.fieldType, null); assert.equal(clearedArchive.selectedSource, 'archived-orbital-fields');
  const clearImage = await page.locator('#viewer-host canvas').first().screenshot(); assert.notEqual(sha256(clearImage), sha256(archiveImage));
  evidence.orbitalLoads.push({ providerId: 'archived-orbital-fields', datasetId: archivedWater.id, fieldId: archiveState.orbital.fieldId,
    quantity: archiveState.orbital.fieldQuantity, min: archiveState.orbital.min, max: archiveState.orbital.max,
    phaseSurfaces: archiveState.orbital.surfaceCount, probabilityNonnegative: true, cloudThresholdPixelChange: true,
    clearedSourceGeometryAtoms: clearedArchive.atomCount });
  check('search-discovered-archived-water-homo-hash-locked-signed-volume-and-display-controls');

  async function verifyAluminum() {
  const aluminumCards = await search('Al', 'materials-cloud-electron-density', 'volumes');
  assert.ok(await aluminumCards.count() > 0, `Materials Cloud Al density lookup failed: ${await page.locator('#search-status').innerText()}`);
  const aluminumState = await loadCard(aluminumCards.first());
  const aluminumEvidence = { providerId: aluminumState.orbital.providerId, datasetId: aluminumState.orbital.datasetId,
    fieldId: aluminumState.orbital.fieldId, sourceRecordId: aluminumState.orbital.sourceRecordId,
    sourceDoi: aluminumState.orbital.sourceDoi, license: aluminumState.orbital.sourceLicense,
    quantity: aluminumState.orbital.fieldQuantity, min: aluminumState.orbital.min, max: aluminumState.orbital.max,
    defaultIsovalue: aluminumState.orbital.isovalue, geometryAtoms: aluminumState.atomCount,
    rendererGeometry: aluminumState.orbital.rendererGeometry ? { ...aluminumState.orbital.rendererGeometry,
      origin: [...aluminumState.orbital.rendererGeometry.origin], basis: aluminumState.orbital.rendererGeometry.basis.map(vector => [...vector]),
      corners: aluminumState.orbital.rendererGeometry.corners.map(point => [...point]) } : null };
  evidence.orbitalLoads.push(aluminumEvidence);
  assert.equal(aluminumState.selectedSource, 'materials-cloud-electron-density');
  assert.equal(aluminumState.orbital.fieldQuantity, 'electron-density'); assert.equal(aluminumState.orbital.fieldType, 'electron-density');
  assert.equal(aluminumState.orbital.providerId, 'materials-cloud-electron-density'); assert.equal(aluminumState.orbital.datasetId, aluminum.id);
  assert.equal(aluminumState.orbital.sourceRecordId, aluminum.source.id); assert.equal(aluminumState.orbital.sourceDoi, aluminum.source.doi);
  assert.equal(aluminumState.orbital.provenanceKind, 'retrieved-data'); assert.match(aluminumState.orbital.sourceLicense, /CC\s*BY\s*4\.0/iu);
  const aluminumField = aluminum.fields.find(field => field.id === aluminumState.orbital.fieldId);
  assert.ok(aluminumField?.unitsBasis, 'retrieved density field must identify its sampling and units basis');
  assert.equal(aluminumState.orbital.fieldUnitsBasis, aluminumField.unitsBasis, 'viewer state must retain the published units basis');
  const aluminumGrid = verifiedFields.find(item => item.datasetId === aluminum.id && item.fieldId === aluminumField.id);
  const aluminumRendererGrid = aluminumState.orbital.rendererGeometry;
  if (aluminumGrid) { aluminumEvidence.sourceGridOrigin = [...aluminumGrid.gridOriginAngstrom]; aluminumEvidence.sourceGridAxes = aluminumGrid.gridAxesAngstrom.map(vector => [...vector]); }
  assert.ok(aluminumGrid && aluminumRendererGrid, 'orthogonal positive-count CUBE fields must expose their affine renderer mapping too');
  assert.equal(aluminumRendererGrid.transformKind, 'origin-unit', 'orthogonal fields must use the renderer documented origin/unit transform');
  assert.equal(aluminumRendererGrid.matrix, null, 'the renderer need not synthesize a matrix for an axis-aligned grid');
  assertVectorClose(aluminumRendererGrid.origin, aluminumGrid.gridOriginAngstrom, 'orthogonal renderer CUBE origin');
  aluminumRendererGrid.basis.forEach((vector, index) => assertVectorClose(vector, aluminumGrid.gridAxesAngstrom[index], `orthogonal renderer grid axis ${index + 1}`));
  aluminumEvidence.rendererGeometryMatchesSourceGrid = true;
  const aluminumProvenance = await page.locator('#orbital-provenance').innerText();
  assert.ok(aluminumProvenance.includes(aluminumField.unitsBasis), 'drawer must visibly show the field units basis');
  assert.match(aluminumProvenance, /all-electron versus valence-electron convention remains unresolved in the source record/iu,
    'drawer must qualify the unresolved density convention');
  assert.ok(aluminumState.orbital.min >= -1e-7 && aluminumState.orbital.max > 0);
  assert.ok(aluminumState.orbital.isovalue > aluminumState.orbital.min && aluminumState.orbital.isovalue < aluminumState.orbital.max,
    'retrieved electron-density default contour must lie strictly inside its actual sampled range');
  assert.equal(aluminumState.atomCount, Number(aluminum.geometry.data.trim().split(/\r?\n/u)[0]), 'volume uses its exact source geometry atom count');
  const aluminumPixels = await page.locator('#viewer-host canvas').first().screenshot();
  if (publicProfile) {
    const exported = await downloadEvidence('#orbital-export');
    const payload = JSON.parse(exported.bytes.toString('utf8'));
    assert.equal(payload.dataset.id, aluminum.id);
    assert.equal(payload.dataset.providerId, aluminum.providerId);
    assert.equal(payload.field.id, aluminumField.id);
    assert.equal(payload.field.quantity, 'electron-density');
    aluminumEvidence.export = { bytes: exported.bytes.length, sha256: exported.sha256, datasetId: payload.dataset.id, fieldId: payload.field.id };
    const invalidCif = 'data_invalid_while_field_active\nloop_\n_atom_site.type_symbol\n_atom_site.fract_x\n_atom_site.fract_y\n_atom_site.fract_z\nC nope 0.5 0.5\n';
    await chooseVisibleFile('#import-button', '#file-input', { name: 'invalid-cif-with-active-field.cif', mimeType: 'chemical/x-cif', buffer: Buffer.from(invalidCif) });
    await page.waitForFunction(() => document.querySelector('#search-status')?.textContent?.startsWith('File could not be rendered:')
      && document.querySelector('#viewer-host')?.dataset.status === 'rendered', null, { timeout: 20_000 });
    const after = await page.evaluate(() => window.__dataViewer.getState());
    assert.equal(after.recordId, aluminumState.recordId);
    assert.equal(after.selectedSource, aluminumState.selectedSource);
    assert.equal(after.orbital.datasetId, aluminumState.orbital.datasetId);
    assert.equal(after.orbital.fieldId, aluminumState.orbital.fieldId);
    assert.equal(after.orbital.fieldType, 'electron-density');
    assert.equal(await page.locator('#orbital-provenance').innerText(), aluminumProvenance);
    assert.equal(await page.locator('#orbital-export').isDisabled(), false);
    assert.equal(sha256(await page.locator('#viewer-host canvas').first().screenshot()), sha256(aluminumPixels));
    check('invalid-local-structure-import-preserves-loaded-field-transactionally', { datasetId: after.orbital.datasetId, fieldId: after.orbital.fieldId, pixelsPreserved: true });
  }
  await page.locator('#orbital-mode').selectOption('density');
  await page.locator('#orbital-show-atoms').uncheck();
  const atomsHiddenDensityPixels = await page.locator('#viewer-host canvas').first().screenshot();
  await page.locator('#orbital-isovalue').press('End');
  await page.waitForFunction(maximum => window.__dataViewer?.getState()?.orbital?.isovalue > maximum,
    aluminumState.orbital.max, { timeout: 10_000 });
  const outOfRangeThresholdState = await page.evaluate(() => window.__dataViewer.getState());
  const outOfRangeDensityPixels = await page.locator('#viewer-host canvas').first().screenshot();
  assert.notEqual(sha256(atomsHiddenDensityPixels), sha256(outOfRangeDensityPixels),
    'changing the density contour with atoms hidden must change rendered field pixels, not only atom geometry');
  await page.locator('#orbital-show-atoms').check();
  await page.locator('#orbital-clear').click(); const aluminumClearPixels = await page.locator('#viewer-host canvas').first().screenshot();
  assert.notEqual(sha256(aluminumPixels), sha256(aluminumClearPixels), 'source density must add visible pixels to the matching source geometry');
  if (publicProfile) {
    const cards = await search('Al', 'materials-cloud-electron-density', 'volumes');
    await loadCard(cards.first());
    const xyz = '2\nControlled unrelated structure\nC 0 0 0\nO 1.2 0 0\n';
    await chooseVisibleFile('#import-button', '#file-input', { name: 'unrelated.xyz', mimeType: 'text/plain', buffer: Buffer.from(xyz) });
    await page.waitForFunction(() => window.__dataViewer?.getState()?.selectedSource === 'local-file'
      && document.querySelector('#viewer-host')?.dataset.status === 'rendered', null, { timeout: 20_000 });
    const after = await page.evaluate(() => window.__dataViewer.getState());
    assert.equal(after.orbital.fieldType, null);
    assert.equal(after.atomCount, 2);
    Object.assign(aluminumEvidence, { atomsHiddenThresholdPixelChange: true, clearedOnUnrelatedStructure: true });
  }
  return { aluminumEvidence, atomsHiddenDensityPixels, outOfRangeThresholdState, outOfRangeDensityPixels };
  }
  const { aluminumEvidence, atomsHiddenDensityPixels, outOfRangeThresholdState, outOfRangeDensityPixels } = await verifyAluminum();

  const nioCards = await search('NiO', 'materials-cloud-nio-spin-projectors', 'volumes');
  assert.ok(await nioCards.count() > 0, `Materials Cloud NiO projector search failed: ${await page.locator('#search-status').innerText()}`);
  const nioTarget = nioCards.filter({ hasText: /NiO spin-down Wannier\/projector field 1 \(as deposited\)/iu }).first();
  assert.ok(await nioTarget.count() > 0, 'volume results must identify the deposited NiO spin-down projector field');
  const nioState = await loadCard(nioTarget);
  const nioEvidence = { providerId: nioState.orbital.providerId, datasetId: nioState.orbital.datasetId, fieldId: nioState.orbital.fieldId,
    sourceRecordId: nioState.orbital.sourceRecordId, sourceDoi: nioState.orbital.sourceDoi, orbitalKind: nioState.orbital.orbitalKind,
    scalarUnits: nioState.orbital.fieldUnits, unitsUnknown: nioState.orbital.unitsUnknown, probabilityAllowed: nioState.orbital.probabilityAllowed,
    gridDimensions: nioState.orbital.gridDimensions, signedRange: { min: nioState.orbital.min, max: nioState.orbital.max },
    rendererGeometry: nioState.orbital.rendererGeometry ? { ...nioState.orbital.rendererGeometry,
      matrix: nioState.orbital.rendererGeometry.matrix ? [...nioState.orbital.rendererGeometry.matrix] : null,
      origin: [...nioState.orbital.rendererGeometry.origin], basis: nioState.orbital.rendererGeometry.basis.map(vector => [...vector]),
      corners: nioState.orbital.rendererGeometry.corners.map(point => [...point]) } : null };
  evidence.orbitalLoads.push(nioEvidence);
  assert.equal(nioState.selectedSource, 'materials-cloud-nio-spin-projectors');
  assert.equal(nioState.orbital.providerId, 'materials-cloud-nio-spin-projectors');
  assert.equal(nioState.orbital.datasetId, nioProjectors.id); assert.equal(nioState.orbital.fieldId, nioField.id);
  assert.equal(nioState.orbital.sourceRecordId, '8ag45-80d77'); assert.match(nioState.orbital.sourceDoi, /10\.24435\/materialscloud:zb-sz/iu);
  assert.equal(nioState.orbital.orbitalKind, 'wannier-function-projector');
  assert.equal(nioState.orbital.displayLabel, 'NiO spin-down Wannier/projector field 1 (as deposited)');
  assert.equal(nioState.orbital.unitsUnknown, true); assert.equal(nioState.orbital.probabilityAllowed, false);
  assert.equal(nioState.orbital.fieldUnits, 'source units (not supplied)');
  assert.equal(nioState.orbital.spatialUnits, 'bohr');
  assert.match(nioState.orbital.spatialUnitsBasis, /common CUBE axis-count sign convention/u);
  assert.ok(Math.abs(nioState.orbital.isovalue / Math.max(Math.abs(nioState.orbital.min), Math.abs(nioState.orbital.max)) - 0.05) < 1e-6,
    'unit-unknown signed-field contour default must scale to its actual sampled display amplitude without normalizing source values');
  assert.equal(nioState.atomCount, 572, 'the loaded field must retain its exact 572-atom source frame');
  assert.ok(nioState.orbital.min < 0 && nioState.orbital.max > 0, 'the sampled source field must contain positive and negative amplitudes for signed display');
  assert.deepEqual(nioState.orbital.gridDimensions, nioField.grid.size);
  const nioCameraBaseline = await page.locator('#viewer-host canvas').first().screenshot();
  const nioCameraCanvas = page.locator('#viewer-host canvas').first(), nioCameraBox = await nioCameraCanvas.boundingBox();
  const nioReadCameraView = async () => page.evaluate(() => window.__dataViewer.getRendererView());
  const nioCameraViewBaseline = await nioReadCameraView();
  assert.ok(Array.isArray(nioCameraViewBaseline) && nioCameraViewBaseline.length > 0 && nioCameraViewBaseline.every(Number.isFinite));
  assert.ok(nioCameraBox && nioCameraBox.width > 200 && nioCameraBox.height > 200);
  await nioCameraCanvas.hover({ position: { x: nioCameraBox.width / 2, y: nioCameraBox.height / 2 } });
  await page.mouse.down(); await page.mouse.move(nioCameraBox.x + nioCameraBox.width / 2 + 75, nioCameraBox.y + nioCameraBox.height / 2 + 25, { steps: 5 }); await page.mouse.up();
  await page.waitForTimeout(120);
  const nioCameraRotated = await page.locator('#viewer-host canvas').first().screenshot();
  assert.notEqual(sha256(nioCameraRotated), sha256(nioCameraBaseline), 'camera rotation with the NiO source field visible must change source-field pixels');
  const nioCameraViewRotated = await nioReadCameraView();
  assert.ok(Array.isArray(nioCameraViewRotated) && nioCameraViewRotated.length === nioCameraViewBaseline.length
    && nioCameraViewRotated.every(Number.isFinite));
  const nioCameraMoveDelta = Math.max(...nioCameraViewBaseline.map((value, index) => Math.abs(value - nioCameraViewRotated[index])));
  assert.ok(nioCameraMoveDelta > 1e-9, 'NiO camera gesture must change the live renderer camera vector');
  await page.locator('#reset-button').click(); await page.waitForTimeout(120);
  const nioCameraReset = await page.locator('#viewer-host canvas').first().screenshot();
  const nioCameraViewReset = await nioReadCameraView();
  const nioCameraViewResetMatches = Array.isArray(nioCameraViewReset) && nioCameraViewReset.length === nioCameraViewBaseline.length
    && nioCameraViewReset.every((value, index) => Number.isFinite(value)
      && Math.abs(value - nioCameraViewBaseline[index]) <= 1e-9 + 1e-9 * Math.abs(nioCameraViewBaseline[index]));
  const nioCameraPixels = compareCameraPixels(nioCameraBaseline, nioCameraReset);
  const nioCameraPixelsWithinTolerance = nioCameraPixels.changedPixels <= 100 && nioCameraPixels.maxChannelDelta <= 16
    && nioCameraPixels.meanMaxChannelDeltaRaw <= 0.001;
  if (!nioCameraViewResetMatches || !nioCameraPixelsWithinTolerance) {
    saveImage('nio-camera-reset-before.png', nioCameraBaseline); saveImage('nio-camera-reset-after.png', nioCameraReset);
  }
  assert.ok(nioCameraViewResetMatches, 'NiO camera reset must restore the live renderer view within 1e-9 absolute plus relative tolerance');
  assert.ok(nioCameraPixelsWithinTolerance, `NiO camera reset pixels must remain within the strict bounded raster tolerance: ${JSON.stringify(nioCameraPixels)}`);
  evidence.fieldCameraReset = { recordId: nioState.recordId, before: sha256(nioCameraBaseline), rotated: sha256(nioCameraRotated), reset: sha256(nioCameraReset),
    movedViewDelta: nioCameraMoveDelta, resetViewMatchesInitial: nioCameraViewResetMatches, pixelComparison: nioCameraPixels, resetMatchesInitial: true };
  const nioGrid = verifiedFields.find(item => item.datasetId === nioProjectors.id && item.fieldId === nioField.id);
  if (nioGrid) { nioEvidence.sourceGridOrigin = [...nioGrid.gridOriginAngstrom]; nioEvidence.sourceGridAxes = nioGrid.gridAxesAngstrom.map(vector => [...vector]); }
  assert.ok(nioGrid && nioGrid.dimensions.every(dimension => dimension === 54), 'NiO display grid must be the documented 54³ stride-4 sample');
  const rendererGrid = nioState.orbital.rendererGeometry;
  assert.ok(rendererGrid && rendererGrid.transformKind === 'matrix' && rendererGrid.matrix.length === 16 && rendererGrid.corners.length === 8);
  assertVectorClose(rendererGrid.origin, nioGrid.gridOriginAngstrom, 'pinned renderer CUBE origin');
  rendererGrid.basis.forEach((vector, index) => assertVectorClose(vector, nioGrid.gridAxesAngstrom[index], `pinned renderer grid axis ${index + 1}`));
  assert.ok(nioGrid.gridAxesAngstrom.some((axis, index) => axis.some((value, component) => component !== index && Math.abs(value) > 1e-6)),
    'NiO source CUBE must retain its oblique axes in the sampled grid');
  for (let mask = 0; mask < 8; mask++) {
    const expectedCorner = [0, 1, 2].map(component => nioGrid.gridOriginAngstrom[component] + [0, 1, 2].reduce((sum, axis) =>
      sum + ((mask >> axis) & 1) * (nioGrid.dimensions[axis] - 1) * nioGrid.gridAxesAngstrom[axis][component], 0));
    assertVectorClose(rendererGrid.corners[mask], expectedCorner, `pinned renderer grid corner ${mask}`);
  }
  nioEvidence.rendererGeometryMatchesSourceGrid = true;
  assert.equal(rendererGrid.atomCount, 572); assert.equal(rendererGrid.mappedAtomCount + rendererGrid.unmappedAtomCount, 572);
  const nioProvenance = await page.locator('#orbital-provenance').innerText();
  assert.ok(nioProvenance.includes(nioField.displayLabel));
  assert.match(nioProvenance, /units not reported/u); assert.match(nioProvenance, /normalization is not assessed/u);
  assert.match(nioProvenance, /Grid spatial units: bohr/u); assert.match(nioProvenance, /Paired geometry displayed in angstrom/u);
  assert.match(nioProvenance, /common CUBE axis-count sign convention; verify against producer setting/u);
  assert.match(await page.locator('#orbital-field option:checked').innerText(), /NiO spin-down Wannier\/projector field 1 \(as deposited\).*units not reported/u);
  assert.equal(await page.locator('#orbital-mode option[value="probability"]').isDisabled(), true,
    'unknown source scalar units must prevent a probability or density conversion');
  assert.match(await page.locator('#orbital-mode option[value="phase"]').innerText(), /Wannier\/projector amplitude/u);
  assert.match(nioProvenance, /does not report scalar units, MO energy, occupation, or a HOMO designation/u,
    'source text must explicitly limit its orbital semantics');
  assert.doesNotMatch(nioProvenance, /\bMO\s+\d+\b|\bHOMO\s*\(/iu,
    'source field must not be presented as a numbered molecular orbital or HOMO field');
  const nioBeforeRejectedStructureImport = await page.locator('#viewer-host canvas').first().screenshot();
  const invalidCifWithDeclaredAtom = `data_invalid_while_field_active\nloop_\n_atom_site.type_symbol\n_atom_site.fract_x\n_atom_site.fract_y\n_atom_site.fract_z\nC nope 0.5 0.5\n`;
  await chooseVisibleFile('#import-button', '#file-input', { name: 'invalid-cif-with-active-field.cif', mimeType: 'chemical/x-cif', buffer: Buffer.from(invalidCifWithDeclaredAtom) });
  await page.waitForFunction(() => document.querySelector('#search-status')?.textContent?.startsWith('File could not be rendered:')
    && document.querySelector('#viewer-host')?.dataset.status === 'rendered', null, { timeout: 20_000 });
  const nioAfterRejectedStructureImport = await page.evaluate(() => window.__dataViewer.getState());
  assert.equal(nioAfterRejectedStructureImport.recordId, nioState.recordId); assert.equal(nioAfterRejectedStructureImport.selectedSource, nioState.selectedSource);
  assert.equal(nioAfterRejectedStructureImport.orbital.datasetId, nioState.orbital.datasetId);
  assert.equal(nioAfterRejectedStructureImport.orbital.fieldId, nioState.orbital.fieldId);
  assert.equal(nioAfterRejectedStructureImport.orbital.fieldType, 'orbital'); assert.equal(nioAfterRejectedStructureImport.orbital.surfaceCount, 2);
  assert.equal(await page.locator('#orbital-export').isDisabled(), false); assert.equal(await page.locator('#orbital-clear').isDisabled(), false);
  assert.equal(await page.locator('#orbital-mode option[value="probability"]').isDisabled(), true);
  assert.equal(await page.locator('#orbital-provenance').innerText(), nioProvenance, 'rejected local structure must preserve exact field attribution and units caveat');
  const nioAfterRejectedPixels = await page.locator('#viewer-host canvas').first().screenshot();
  assert.equal(sha256(nioAfterRejectedPixels), sha256(nioBeforeRejectedStructureImport), 'rejected structure import must keep the actual NiO source-field pixels');
  evidence.activeFieldRejectedStructureImport = { source: nioAfterRejectedStructureImport.selectedSource, recordId: nioAfterRejectedStructureImport.recordId,
    datasetId: nioAfterRejectedStructureImport.orbital.datasetId, fieldId: nioAfterRejectedStructureImport.orbital.fieldId,
    provenancePreserved: true, fieldSurfaces: nioAfterRejectedStructureImport.orbital.surfaceCount, sourcePixelsPreserved: true,
    exportEnabled: !(await page.locator('#orbital-export').isDisabled()), clearEnabled: !(await page.locator('#orbital-clear').isDisabled()),
    visibleError: await page.locator('#search-status').innerText() };
  check('invalid-local-structure-import-preserves-loaded-field-transactionally', evidence.activeFieldRejectedStructureImport);
  await page.locator('#orbital-mode').selectOption('phase');
  const nioPhaseState = await page.evaluate(() => window.__dataViewer.getState());
  assert.equal(nioPhaseState.orbital.surfaceCount, 2, 'phase mode must draw the source field positive and negative isosurfaces');
  const nioPhasePixels = await page.locator('#viewer-host canvas').first().screenshot();
  await page.locator('#orbital-show-atoms').uncheck();
  const nioPhaseFieldOnlyPixels = await page.locator('#viewer-host canvas').first().screenshot();
  assert.notEqual(sha256(nioPhaseFieldOnlyPixels), sha256(nioPhasePixels), 'hiding NiO atoms must leave a different field-only phase image');
  await page.locator('#orbital-mode').selectOption('cloud');
  await page.waitForFunction(() => /volumetric cloud/u.test(document.querySelector('#orbital-message')?.textContent || ''), null, { timeout: 20_000 });
  const nioCloudBefore = await page.locator('#viewer-host canvas').first().screenshot();
  assert.notEqual(sha256(nioPhasePixels), sha256(nioCloudBefore), 'signed phase and volumetric cloud modes must render distinct source field pixels');
  const nioThreshold = page.locator('#orbital-isovalue'), nioInitialThreshold = Number(await nioThreshold.inputValue());
  const nioMaximumThreshold = Number(await nioThreshold.getAttribute('max'));
  const nioNextThreshold = Math.min(nioMaximumThreshold, nioInitialThreshold * 4);
  await nioThreshold.evaluate((input, value) => { input.value = String(value); input.dispatchEvent(new Event('input', { bubbles: true })); }, nioNextThreshold);
  await page.waitForFunction(value => (document.querySelector('#orbital-message')?.textContent || '').includes(Number(value).toPrecision(4)), nioNextThreshold, { timeout: 5_000 });
  const nioCloudAfter = await page.locator('#viewer-host canvas').first().screenshot();
  assert.notEqual(sha256(nioCloudBefore), sha256(nioCloudAfter), 'changing the projector cloud threshold must change rendered pixels');
  const nioOpacity = page.locator('#orbital-opacity'), originalNioOpacity = Number(await nioOpacity.inputValue());
  const cloudBeforeOpacityChange = await page.locator('#viewer-host canvas').first().screenshot();
  const changedNioOpacity = Number(await nioOpacity.getAttribute('max'));
  await nioOpacity.evaluate((input, value) => { input.value = String(value); input.dispatchEvent(new Event('input', { bubbles: true })); }, changedNioOpacity);
  await page.waitForTimeout(150);
  const cloudAfterOpacityChange = await page.locator('#viewer-host canvas').first().screenshot();
  assert.notEqual(sha256(cloudAfterOpacityChange), sha256(cloudBeforeOpacityChange), 'changing volumetric opacity must change actual source-field pixels');
  await nioOpacity.evaluate((input, value) => { input.value = String(value); input.dispatchEvent(new Event('input', { bubbles: true })); }, originalNioOpacity);
  const nioCloudFieldOnly = await page.locator('#viewer-host canvas').first().screenshot();
  assert.notEqual(sha256(nioCloudFieldOnly), sha256(nioPhaseFieldOnlyPixels), 'the atoms-hidden NiO cloud must visibly differ from its atoms-hidden phase rendering');
  saveImage('nio-projector-cloud-field-only.png', await page.locator('.viewer-column').screenshot());
  const nioFieldExport = await downloadEvidence('#orbital-export');
  assert.equal(nioFieldExport.filename, `${nioProjectors.id}-volume.json`);
  const nioFieldExportPayload = JSON.parse(nioFieldExport.bytes.toString('utf8'));
  assert.equal(nioFieldExportPayload.dataset.id, nioProjectors.id); assert.equal(nioFieldExportPayload.dataset.providerId, nioProjectors.providerId);
  assert.equal(nioFieldExportPayload.field.id, nioField.id); assert.equal(nioFieldExportPayload.field.orbitalKind, 'wannier-function-projector');
  assert.equal(nioFieldExportPayload.display.mode, 'cloud'); assert.equal(nioFieldExportPayload.sourceValueUnits, 'source units (not supplied)');
  assert.equal(nioFieldExportPayload.notice.includes('retrieved-data'), true, 'field export must preserve the source provenance classification');
  nioEvidence.displayControls = { opacityBefore: originalNioOpacity, opacityAfter: changedNioOpacity,
    opacityPixelsChanged: sha256(cloudBeforeOpacityChange) !== sha256(cloudAfterOpacityChange), export: { filename: nioFieldExport.filename,
      bytes: nioFieldExport.bytes.length, sha256: nioFieldExport.sha256, datasetId: nioFieldExportPayload.dataset.id,
      fieldId: nioFieldExportPayload.field.id, rawValuesRetainedOnlyInEphemeralDownload: true } };
  Object.assign(nioEvidence, { phaseSurfaces: nioPhaseState.orbital.surfaceCount,
    obliqueBasis: rendererGrid.basis, gridOrigin: rendererGrid.origin,
    sourceAtoms: rendererGrid.atomCount, atomsInsideGrid: rendererGrid.mappedAtomCount, atomsOutsideGrid: rendererGrid.unmappedAtomCount,
    phaseCloudPixelDifference: sha256(nioPhasePixels) !== sha256(nioCloudBefore), cloudThresholdPixelChange: sha256(nioCloudBefore) !== sha256(nioCloudAfter),
    cameraReset: evidence.fieldCameraReset });
  check('search-discovered-nio-projector-units-and-live-affine-oblique-grid-rendering');
  await page.locator('#orbital-show-atoms').check(); await page.locator('#orbital-clear').click();

  const corruptDataset = manifest.datasets.find(dataset => dataset.providerId === 'archived-orbital-fields'
    && dataset.id !== archivedWater.id && dataset.fields.some(field => field.quantity === 'orbital'));
  assert.ok(corruptDataset, 'a second archived field is available for the integrity fixture');
  const corruptField = corruptDataset.fields.find(field => field.quantity === 'orbital'); assert.ok(corruptField);
  assert.ok(Number.isInteger(corruptField.bytes) && corruptField.bytes > 0 && corruptField.bytes <= 32 * 1024 * 1024,
    'integrity fixture field size must stay within the hosted verification bound');
  const corruptPath = corruptField.file.split('/').map(encodeURIComponent).join('/');
  const corruptUrl = new URL(`dataviewer/orbitals/${corruptPath}`, rootUrl).href;
  const corruptRoute = async route => route.fulfill({ status: 200, headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' }, body: Buffer.alloc(corruptField.bytes, 0x41) });
  await page.route(corruptUrl, corruptRoute);
  try {
    const archivedCards = await search(corruptDataset.formula, 'archived-orbital-fields', 'volumes');
    assert.ok(await archivedCards.count() > 0);
    const targetCard = archivedCards.filter({ hasText: new RegExp(String(corruptField.label).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'iu') }).first();
    assert.ok(await targetCard.count() > 0, 'cold-cache UI result must expose the selected field');
    const failedLoadOutcome = await loadCardOutcome(targetCard);
    assert.match(failedLoadOutcome.failure || '', /^Structure loaded; matching source volume could not be displayed\./u,
      'the controlled equal-length archive response must preserve the structure while reporting a visible integrity failure');
    const failedLoadState = failedLoadOutcome.state;
    assert.equal(failedLoadState.selectedSource, 'archived-orbital-fields');
    assert.equal(failedLoadState.orbital.providerId, null, 'failed field integrity must leave no active volume-provider attribution');
    assert.equal(failedLoadState.orbital.fieldType, null, 'corrupted source bytes must never leave an active volume');
    assert.equal(failedLoadState.atomCount, Number(corruptDataset.geometry.data.trim().split(/\r?\n/u)[0]), 'integrity failure must preserve the provider XYZ geometry');
    assert.match(await page.locator('#orbital-message').innerText(), /hash|integrity/u);
    assert.match(await page.locator('#search-status').innerText(), /volume could not be displayed/u);
    evidence.corruptVolumeFixture = { kind: 'controlled same-origin byte corruption on an archived field, not a provider failure', providerId: 'archived-orbital-fields', datasetId: corruptDataset.id,
      fieldId: corruptField.id, responseStatus: 200, activeVolumeAfterFailure: failedLoadState.orbital.fieldType,
      preservedGeometryAtoms: failedLoadState.atomCount };
  } finally { await page.unroute(corruptUrl, corruptRoute); }
  const waterReload = await search('water', 'pubchem', 'structures'); const waterAgain = await loadCard(waterReload.first());
  assert.equal(waterAgain.orbital.fieldType, null, 'loading an unrelated structure must clear the retrieved density');
  assert.equal(waterAgain.selectedSource, 'pubchem');
  Object.assign(aluminumEvidence, { atomsHiddenThresholdPixelChange: sha256(atomsHiddenDensityPixels) !== sha256(outOfRangeDensityPixels),
    outOfRangeIsovalue: outOfRangeThresholdState.orbital.isovalue,
    clearedOnUnrelatedStructure: waterAgain.orbital.fieldType === null });
  check('materials-cloud-retrieved-al-density-attribution-geometry-render-and-unrelated-structure-clear');

  // A controlled route is explicitly a mock, not a live provider failure.
  const mock429Url = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/controlled-429-fixture/cids/JSON';
  let mockRequests = 0;
  const mockRoute = async route => { mockRequests++; await route.fulfill({ status: 429, headers: { 'content-type': 'application/json', 'retry-after': '17',
    'access-control-allow-origin': '*', 'access-control-expose-headers': 'retry-after' },
    body: JSON.stringify({ Fault: { Code: 'PUGREST.ServerBusy', Message: 'Verifier-only 429 mock; not a live PubChem response.' } }) }); };
  await page.route(mock429Url, mockRoute);
  try {
    await search('controlled-429-fixture', 'pubchem', 'structures'); const status = await page.locator('#search-status').innerText();
    assert.match(status, /PubChem/u); assert.match(status, /No automatic retry/u); assert.match(status, /17 seconds/u); assert.equal(mockRequests, 1);
    evidence.controlled429 = { kind: 'mock browser route, not a live provider observation', responseStatus: 429, retryAfterSeconds: 17, requests: mockRequests, uiStatus: status };
  } finally { await page.unroute(mock429Url, mockRoute); }
  check('mock-429-retry-after-guidance-and-no-automatic-retry');

  mobilePage = await browser.newPage({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 1 });
  await mobilePage.goto(new URL('dataviewer/', rootUrl).href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await mobilePage.waitForFunction(() => window.__dataViewer?.getState()?.status === 'rendered', null, { timeout: 30_000 });
  await mobilePage.locator('#source-list [data-source-id="pubchem"]').waitFor({ state: 'visible', timeout: 30_000 });
  await ensureSearchWorkspace(mobilePage);
  await mobilePage.locator('#source-list [data-source-id="pubchem"]').click();
  await mobilePage.locator('#query').fill('water'); await mobilePage.locator('#search-form button[type="submit"]').click();
  await mobilePage.waitForFunction(() => document.querySelector('#search-status')?.textContent !== 'Searching available sources…'
    && document.querySelector('#cancel-search')?.hidden === true, null, { timeout: 35_000 });
  const mobileResults = await mobilePage.evaluate(() => ({ viewport: innerWidth, pageWidth: document.documentElement.scrollWidth,
    pane: document.querySelector('#results-pane')?.getBoundingClientRect().toJSON(), titleSize: parseFloat(getComputedStyle(document.querySelector('.result-title') || document.querySelector('#results-heading')).fontSize),
    cardCount: document.querySelectorAll('#result-list .result-card').length, viewerStatus: document.querySelector('#viewer-host')?.dataset.status,
    tabs: [...document.querySelectorAll('.discovery-tab')].map(tab => tab.getAttribute('aria-selected')) }));
  assert.ok(mobileResults.pageWidth <= mobileResults.viewport, 'mobile results must not cause horizontal document overflow');
  assert.equal(mobileResults.tabs[1], 'true'); assert.ok(mobileResults.pane.width >= 340 && mobileResults.pane.height >= 300);
  assert.ok(mobileResults.titleSize >= 15 && mobileResults.cardCount > 0, 'mobile results must be populated and readable');
  assert.equal(mobileResults.viewerStatus, 'rendered', 'mobile search must leave the viewer mounted');
  evidence.resultsWorkspace.mobile = mobileResults;
  await ensureSearchWorkspace(mobilePage);
  assert.equal(await mobilePage.locator('#search-tab').getAttribute('aria-selected'), 'true', 'mobile source controls require visible Search tab navigation');
  await mobilePage.locator('#data-kind').selectOption('volumes');
  const nioSourceRow = mobilePage.locator('#source-list [data-source-id="materials-cloud-nio-spin-projectors"]');
  await nioSourceRow.waitFor({ state: 'visible', timeout: 15_000 });
  await nioSourceRow.click(); await mobilePage.locator('#query').fill('NiO'); await mobilePage.locator('#search-form button[type="submit"]').click();
  await mobilePage.waitForFunction(() => document.querySelector('#search-status')?.textContent !== 'Searching available sources…'
    && document.querySelector('#cancel-search')?.hidden === true, null, { timeout: 20_000 });
  const mobileNioCard = mobilePage.locator('#result-list .result-card[data-record-id="materialscloud-nio-down-projectors::nio-dn-00001"]');
  await mobileNioCard.waitFor({ state: 'visible', timeout: 10_000 });
  const mobileNioCardLayout = await mobileNioCard.evaluate(card => {
    const title = card.querySelector('.result-title'), metadata = card.querySelector('.result-meta'), recordId = card.querySelector('.result-id');
    return { viewport: innerWidth, pageWidth: document.documentElement.scrollWidth, card: card.getBoundingClientRect().toJSON(),
      titleText: title?.textContent || '', titleWidth: title?.getBoundingClientRect().width || 0,
      titleClientWidth: title?.clientWidth || 0, titleScrollWidth: title?.scrollWidth || 0,
      titleHeight: title?.getBoundingClientRect().height || 0, titleLineHeight: parseFloat(title ? getComputedStyle(title).lineHeight : '0') || 0,
      metadataText: metadata?.textContent || '', metadataClientWidth: metadata?.clientWidth || 0, metadataScrollWidth: metadata?.scrollWidth || 0,
      recordIdText: recordId?.textContent || '', recordIdClientWidth: recordId?.clientWidth || 0,
      recordIdScrollWidth: recordId?.scrollWidth || 0, recordIdHeight: recordId?.getBoundingClientRect().height || 0,
      recordIdLineHeight: parseFloat(recordId ? getComputedStyle(recordId).lineHeight : '0') || 0,
      tabs: [...document.querySelectorAll('.discovery-tab')].map(tab => tab.getAttribute('aria-selected')),
      viewerStatus: document.querySelector('#viewer-host')?.dataset.status || null };
  });
  assert.ok(mobileNioCardLayout.pageWidth <= mobileNioCardLayout.viewport && mobileNioCardLayout.card.right <= mobileNioCardLayout.viewport + 1,
    'long field result must fit the 375px viewport without document overflow');
  assert.match(mobileNioCardLayout.titleText, /NiO spin-down Wannier\/projector field 1 \(as deposited\)/u);
  assert.match(mobileNioCardLayout.metadataText, /Materials Cloud NiO spin-down projector fields/u);
  assert.match(mobileNioCardLayout.recordIdText, /materialscloud-nio-down-projectors::nio-dn-00001/u);
  assert.ok(mobileNioCardLayout.titleClientWidth > 0 && mobileNioCardLayout.titleScrollWidth <= mobileNioCardLayout.titleClientWidth + 1,
    'long field title must wrap inside its mobile card');
  assert.ok(mobileNioCardLayout.titleHeight > mobileNioCardLayout.titleLineHeight + 1, 'mobile field title must occupy wrapped lines');
  assert.ok(mobileNioCardLayout.recordIdClientWidth > 0 && mobileNioCardLayout.recordIdScrollWidth <= mobileNioCardLayout.recordIdClientWidth + 1,
    'long source field ID must wrap inside its mobile card');
  assert.ok(mobileNioCardLayout.recordIdHeight > mobileNioCardLayout.recordIdLineHeight + 1, 'mobile field ID must occupy wrapped lines');
  assert.ok(mobileNioCardLayout.metadataClientWidth > 0 && mobileNioCardLayout.metadataScrollWidth <= mobileNioCardLayout.metadataClientWidth + 1,
    'long source metadata must wrap inside its mobile card');
  assert.equal(mobileNioCardLayout.tabs[1], 'true'); assert.equal(mobileNioCardLayout.viewerStatus, 'rendered');
  evidence.resultsWorkspace.mobileLongVolume = mobileNioCardLayout;
  saveImage('mobile-results-375.png', await mobilePage.screenshot({ fullPage: false }));
  check('mobile-375px-long-source-field-result-wraps-without-overflow', mobileNioCardLayout);
  await mobileNioCard.click();
  await mobilePage.waitForFunction(() => {
    const state = window.__dataViewer?.getState();
    return state?.selectedSource === 'materials-cloud-nio-spin-projectors'
      && state.orbital?.datasetId === 'materialscloud-nio-down-projectors'
      && state.orbital?.fieldId === 'nio-dn-00001'
      && document.querySelector('#viewer-host')?.dataset.status === 'rendered';
  }, null, { timeout: 30_000 });
  const mobileNioLoaded = await mobilePage.evaluate(() => {
    const state = window.__dataViewer.getState();
    return { sourceId: state.selectedSource, datasetId: state.orbital.datasetId, fieldId: state.orbital.fieldId,
      atomCount: state.atomCount, viewerStatus: document.querySelector('#viewer-host')?.dataset.status || null };
  });
  assert.deepEqual(mobileNioLoaded, { sourceId: 'materials-cloud-nio-spin-projectors', datasetId: 'materialscloud-nio-down-projectors',
    fieldId: 'nio-dn-00001', atomCount: 572, viewerStatus: 'rendered' }, 'mobile result selection must load the exact source-bound field into its full atom frame');
  evidence.resultsWorkspace.mobileLongVolumeLoad = mobileNioLoaded;
  check('mobile-nioprojector-result-loads-exact-volume-identity-and-frame', mobileNioLoaded);
  await mobilePage.locator('#search-tab').click();
  await mobilePage.locator('#orbital-panel > summary').click();
  await mobilePage.locator('#repeat-apply').scrollIntoViewIfNeeded();
  const mobile = await mobilePage.evaluate(() => ({ viewport: innerWidth, pageWidth: document.documentElement.scrollWidth,
    frame: document.querySelector('.viewer-frame')?.getBoundingClientRect().toJSON(), drawer: document.querySelector('#orbital-panel')?.getBoundingClientRect().toJSON(),
    canvas: document.querySelector('#viewer-host canvas')?.getBoundingClientRect().toJSON(),
    viewerColumn: document.querySelector('.viewer-column')?.getBoundingClientRect().toJSON(),
    repeatButton: document.querySelector('#repeat-apply')?.getBoundingClientRect().toJSON(),
    repeatHitId: document.elementFromPoint(document.querySelector('#repeat-apply').getBoundingClientRect().left + document.querySelector('#repeat-apply').getBoundingClientRect().width / 2,
      document.querySelector('#repeat-apply').getBoundingClientRect().top + document.querySelector('#repeat-apply').getBoundingClientRect().height / 2)?.id || null,
    controls: [...document.querySelectorAll('.orbital-controls label')].map(node => node.getBoundingClientRect().toJSON()) }));
  assert.ok(mobile.pageWidth <= mobile.viewport, '375px layout must not overflow horizontally');
  assert.ok(mobile.repeatButton.left >= mobile.viewerColumn.left && mobile.repeatButton.right <= mobile.viewerColumn.right + 1,
    'repeat Apply must stay inside the viewer column at 375px');
  assert.equal(mobile.repeatHitId, 'repeat-apply', 'mobile Details panel must not cover the repeat Apply control');
  assert.ok(mobile.frame?.width >= 320 && mobile.frame.height >= 500, 'mobile structure viewer must remain large and usable');
  assert.ok(mobile.canvas?.width >= 300 && mobile.canvas.height >= 400, 'mobile 3D canvas must remain usable');
  assert.ok(mobile.controls.every(rect => rect.width > 0 && rect.right <= mobile.viewport + 1), 'compact volume drawer controls must fit the phone width');
  evidence.mobile = mobile; check('375px-mobile-large-viewer-and-compact-volume-drawer', mobileResults);

  // Delayed-response ownership regressions use ordinary visible controls and
  // exact route gates. The field body is served by the real same-origin URL
  // after release; the gate only controls when the browser receives it.
  async function resetRacePage() {
    await page.goto(new URL('dataviewer/', rootUrl).href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.waitForFunction(() => window.__dataViewer?.getState()?.status === 'rendered', null, { timeout: 30_000 });
    await page.locator('#orbital-library-status').waitFor({ state: 'visible', timeout: 30_000 });
  }
  async function chooseVisibleFile(button, input, file) {
    const chooserPromise = page.waitForEvent('filechooser');
    await page.locator(button).click();
    const chooser = await chooserPromise;
    await chooser.setFiles(file);
  }
  const nioFieldAssetUrl = new URL(`dataviewer/orbitals/${nioField.file.split('/').map(encodeURIComponent).join('/')}`, rootUrl).href;
  const nioCardSelector = '#result-list .result-card[data-record-id="materialscloud-nio-down-projectors::nio-dn-00001"]';

  await resetRacePage();
  const fieldThenStructureCards = await search('NiO', 'materials-cloud-nio-spin-projectors', 'volumes');
  const fieldThenStructureCard = page.locator(nioCardSelector); await fieldThenStructureCard.waitFor({ state: 'visible', timeout: 15_000 });
  const fieldThenStructureGate = await gateOneGet(nioFieldAssetUrl);
  const fieldThenStructurePending = loadCardOutcome(fieldThenStructureCard, 90_000);
  await fieldThenStructureGate.started;
  await page.waitForFunction(() => window.__dataViewer?.getState()?.selectedSource === 'materials-cloud-nio-spin-projectors'
    && document.querySelector('#viewer-host')?.dataset.status === 'rendered'
    && /Verifying and loading/u.test(document.querySelector('#orbital-message')?.textContent || ''), null, { timeout: 30_000 });
  const niOSceneBeforeStructure = { title: await page.locator('#model-title').innerText(), atoms: await page.locator('#atom-count').innerText(), fieldMessage: await page.locator('#orbital-message').innerText() };
  const waterRaceCards = await search('water', 'pubchem', 'structures');
  const waterRaceSelection = await loadCardOutcome(waterRaceCards.first(), 30_000);
  assert.equal(waterRaceSelection.failure, null); assert.equal(await page.locator('#detail-id').innerText(), '962');
  assert.equal(await page.locator('#detail-source').innerText(), 'PubChem'); assert.match(await page.locator('#model-title').innerText(), /Water/u);
  fieldThenStructureGate.release();
  const supersededNiOField = await fieldThenStructurePending;
  await fieldThenStructureGate.close();
  const fieldThenStructureFinal = await page.evaluate(() => window.__dataViewer.getState());
  assert.equal(supersededNiOField.superseded, true, 'the delayed NiO field intent must be superseded by the later Water selection');
  assert.equal(fieldThenStructureFinal.recordId, '962'); assert.equal(fieldThenStructureFinal.selectedSource, 'pubchem');
  assert.equal(fieldThenStructureFinal.orbital.fieldType, null, 'the old NiO volume must not attach to Water');
  assert.match(await page.locator('#search-status').innerText(), /^Loaded Water from PubChem/u);
  assert.equal(await page.locator('#viewer-overlay').isHidden(), true);
  assert.equal(await page.locator('#orbital-load').isDisabled(), false, 'cancelling the old field must restore the field control');
  evidence.selectionRaces ||= [];
  evidence.selectionRaces.push({ case: 'acquired-field-A-then-structure-B', delayedAssetRequests: fieldThenStructureGate.requestCount,
    delayedRouteError: fieldThenStructureGate.routeError, sceneBeforeB: niOSceneBeforeStructure,
    final: { source: fieldThenStructureFinal.selectedSource, recordId: fieldThenStructureFinal.recordId, atoms: fieldThenStructureFinal.atomCount,
      volumeType: fieldThenStructureFinal.orbital.fieldType, status: await page.locator('#search-status').innerText(), overlayHidden: await page.locator('#viewer-overlay').isHidden() } });
  check('latest-structure-selection-supersedes-delayed-acquired-field', evidence.selectionRaces.at(-1));

  await resetRacePage();
  const fieldThenSearchCards = await search('NiO', 'materials-cloud-nio-spin-projectors', 'volumes');
  const fieldThenSearchCard = page.locator(nioCardSelector); await fieldThenSearchCard.waitFor({ state: 'visible', timeout: 15_000 });
  const fieldThenSearchGate = await gateOneGet(nioFieldAssetUrl);
  const fieldThenSearchPending = loadCardOutcome(fieldThenSearchCard, 90_000);
  await fieldThenSearchGate.started;
  await page.waitForFunction(() => window.__dataViewer?.getState()?.selectedSource === 'materials-cloud-nio-spin-projectors'
    && document.querySelector('#viewer-host')?.dataset.status === 'rendered'
    && /Verifying and loading/u.test(document.querySelector('#orbital-message')?.textContent || ''), null, { timeout: 30_000 });
  const pendingFieldRecord = await page.evaluate(() => window.__dataViewer.getState());
  const searchB = await search('water', 'pubchem', 'structures');
  assert.ok(await searchB.count() > 0); assert.equal(await page.locator('#detail-id').innerText(), pendingFieldRecord.recordId,
    'a new search cancels only the pending field operation and explicitly preserves the already-committed source geometry');
  assert.match(await page.locator('#search-status').innerText(), /^Found \d+ exact record/u, 'the new search owns the visible status before any result is selected');
  fieldThenSearchGate.release();
  const supersededSearchField = await fieldThenSearchPending;
  await fieldThenSearchGate.close();
  const fieldThenSearchFinal = await page.evaluate(() => window.__dataViewer.getState());
  assert.equal(supersededSearchField.superseded, true);
  assert.equal(fieldThenSearchFinal.recordId, pendingFieldRecord.recordId); assert.equal(fieldThenSearchFinal.selectedSource, 'materials-cloud-nio-spin-projectors');
  assert.equal(fieldThenSearchFinal.orbital.fieldType, null, 'the late volume bytes must not appear after search B');
  assert.match(await page.locator('#search-status').innerText(), /^Found \d+ exact record/u, 'late field completion must not rewrite the current query summary');
  assert.equal(await page.locator('#result-list .result-card').first().getAttribute('data-record-id'), '962');
  assert.match(await page.locator('#orbital-message').innerText(), /cancelled because a new search started/u);
  assert.equal(await page.locator('#orbital-load').isDisabled(), false, 'new search restores the field-load control after cancellation');
  evidence.selectionRaces.push({ case: 'acquired-field-A-then-search-B-without-selection', delayedAssetRequests: fieldThenSearchGate.requestCount,
    delayedRouteError: fieldThenSearchGate.routeError, preservedCommittedGeometry: { source: fieldThenSearchFinal.selectedSource, recordId: fieldThenSearchFinal.recordId, atoms: fieldThenSearchFinal.atomCount },
    currentQuery: await page.locator('#query').inputValue(), resultFirstId: await page.locator('#result-list .result-card').first().getAttribute('data-record-id'),
    status: await page.locator('#search-status').innerText(), fieldMessage: await page.locator('#orbital-message').innerText() });
  check('new-search-owns-results-status-after-delayed-field-completes', evidence.selectionRaces.at(-1));

  await resetRacePage();
  const providerPendingCards = await search('1CRN', 'rcsb-pdb', 'structures');
  const providerPendingCard = providerPendingCards.first();
  const providerGate = await gateOneGet('https://files.rcsb.org/download/1CRN.cif');
  const providerPendingSelection = loadCardOutcome(providerPendingCard, 90_000);
  await providerGate.started;
  const localXYZ = '2\nVerifier local structure import intent fixture\nC 0.000 0.000 0.000\nO 1.200 0.000 0.000\n';
  await chooseVisibleFile('#import-button', '#file-input', { name: 'local-intent.xyz', mimeType: 'text/plain', buffer: Buffer.from(localXYZ) });
  await page.waitForFunction(() => document.querySelector('#detail-source')?.textContent === 'Local file'
    && document.querySelector('#viewer-host')?.dataset.status === 'rendered', null, { timeout: 20_000 });
  providerGate.release();
  const supersededProvider = await providerPendingSelection;
  await providerGate.close();
  const localStructureFinal = await page.evaluate(() => window.__dataViewer.getState());
  assert.equal(supersededProvider.superseded, true, 'a local import must own the latest structure intent');
  assert.match(localStructureFinal.recordId, /^local-file-local-intent\.xyz$/u); assert.equal(localStructureFinal.selectedSource, 'local-file');
  assert.equal(localStructureFinal.atomCount, 2); assert.match(await page.locator('#search-status').innerText(), /Imported local text/u);
  assert.equal(await providerPendingCard.getAttribute('aria-pressed'), 'false');
  evidence.selectionRaces.push({ case: 'pending-provider-structure-A-then-local-structure-import', delayedProviderRequests: providerGate.requestCount,
    delayedRouteError: providerGate.routeError, final: { source: localStructureFinal.selectedSource, recordId: localStructureFinal.recordId,
      atoms: localStructureFinal.atomCount, status: await page.locator('#search-status').innerText() } });
  check('local-structure-import-supersedes-delayed-provider-selection', evidence.selectionRaces.at(-1));

  await resetRacePage();
  await loadCardOutcome((await search('water', 'pubchem', 'structures')).first(), 30_000);
  const failedImportCards = await search('1CRN', 'rcsb-pdb', 'structures');
  const failedImportCard = failedImportCards.first();
  const failedImportGate = await gateOneGet('https://files.rcsb.org/download/1CRN.cif');
  const failedImportProvider = loadCardOutcome(failedImportCard, 90_000);
  await failedImportGate.started;
  const invalidXYZ = '2\nInvalid local import intent fixture\nC NaN 0 0\nO 1 0 0\n';
  await chooseVisibleFile('#import-button', '#file-input', { name: 'invalid-intent.xyz', mimeType: 'text/plain', buffer: Buffer.from(invalidXYZ) });
  await page.waitForFunction(() => document.querySelector('#search-status')?.textContent?.startsWith('File could not be rendered:')
    && document.querySelector('#viewer-host')?.dataset.status === 'rendered', null, { timeout: 20_000 });
  failedImportGate.release();
  const failedImportSuperseded = await failedImportProvider;
  await failedImportGate.close();
  const failedImportFinal = await page.evaluate(() => window.__dataViewer.getState());
  assert.equal(failedImportSuperseded.superseded, true, 'even an invalid local import supersedes the older provider intent while retaining the last good scene');
  assert.equal(failedImportFinal.recordId, '962'); assert.equal(failedImportFinal.selectedSource, 'pubchem'); assert.equal(failedImportFinal.atomCount, 3);
  assert.equal(await page.locator('#viewer-overlay').isHidden(), true, 'the rejected import must not leave the provider loading overlay visible');
  assert.equal(await page.locator('#export-button').isDisabled(), false, 'the prior valid record remains exportable after a rejected import');
  assert.equal(await page.locator('#detail-source').innerText(), 'PubChem');
  assert.match(await page.locator('#search-status').innerText(), /^File could not be rendered:/u, 'late provider completion must not erase the local import error');
  assert.equal(await failedImportCard.getAttribute('aria-pressed'), 'false');
  evidence.selectionRaces.push({ case: 'pending-provider-structure-A-then-invalid-local-import', delayedProviderRequests: failedImportGate.requestCount,
    delayedRouteError: failedImportGate.routeError, retained: { source: failedImportFinal.selectedSource, recordId: failedImportFinal.recordId,
      atoms: failedImportFinal.atomCount, overlayHidden: await page.locator('#viewer-overlay').isHidden(), exportDisabled: await page.locator('#export-button').isDisabled(),
      status: await page.locator('#search-status').innerText() } });
  check('invalid-local-import-supersedes-provider-and-keeps-last-good-scene-with-error-visible', evidence.selectionRaces.at(-1));

  await resetRacePage();
  const archiveField = archivedWater.fields.find(field => field.id === archiveState.orbital.fieldId);
  assert.ok(archiveField, 'the previously proven exact archived Water field is available for local-volume race coverage');
  const archiveFieldUrl = new URL(`dataviewer/orbitals/${archiveField.file.split('/').map(encodeURIComponent).join('/')}`, rootUrl).href;
  const fieldThenLocalVolumeCards = await search('water', 'archived-orbital-fields', 'volumes');
  const fieldThenLocalVolumeCard = fieldThenLocalVolumeCards.filter({ hasText: archiveField.label }).first();
  const localVolumeGate = await gateOneGet(archiveFieldUrl);
  const archivePendingField = loadCardOutcome(fieldThenLocalVolumeCard, 90_000);
  await localVolumeGate.started;
  const localCube = `Verifier-controlled local CUBE import intent fixture\nNo source field claims\n1 0.0 0.0 0.0\n2 1.0 0.0 0.0\n2 0.0 1.0 0.0\n2 0.0 0.0 1.0\n1 0.0 0.0 0.0 0.0\n0.1 0.2 0.3 0.4 0.5 0.6 0.7 0.8\n`;
  const beforeLocalCubePixels = await page.locator('#viewer-host canvas').first().screenshot();
  if (await page.locator('#orbital-panel').getAttribute('open') === null) await page.locator('#orbital-panel > summary').click();
  await chooseVisibleFile('#orbital-import', '#orbital-file-input', { name: 'local-intent.cube', mimeType: 'text/plain', buffer: Buffer.from(localCube) });
  await page.waitForFunction(() => /Imported CUBE scalar field/u.test(document.querySelector('#orbital-message')?.textContent || '')
    && document.querySelector('#detail-source')?.textContent === 'Local volume file'
    && document.querySelector('#viewer-host')?.dataset.status === 'rendered', null, { timeout: 20_000 });
  localVolumeGate.release();
  const supersededArchiveField = await archivePendingField;
  await localVolumeGate.close();
  const localVolumeFinal = await page.evaluate(() => window.__dataViewer.getState());
  assert.equal(supersededArchiveField.superseded, true, 'a local CUBE import must own the latest volume intent');
  assert.match(localVolumeFinal.recordId, /^local-volume-/u); assert.equal(localVolumeFinal.selectedSource, 'Local volume file');
  assert.equal(localVolumeFinal.atomCount, 1); assert.equal(localVolumeFinal.orbital.fieldType, 'user-imported-scalar');
  assert.equal(await page.locator('#orbital-provenance').innerText().then(value => /Local import|User-provided/u.test(value)), true);
  const afterLocalCubePixels = await page.locator('#viewer-host canvas').first().screenshot();
  assert.notEqual(sha256(afterLocalCubePixels), sha256(beforeLocalCubePixels), 'visible local CUBE import must replace the previous field rendering');
  evidence.selectionRaces.push({ case: 'acquired-field-A-then-local-cube-import', delayedFieldRequests: localVolumeGate.requestCount,
    delayedRouteError: localVolumeGate.routeError, final: { source: localVolumeFinal.selectedSource, recordId: localVolumeFinal.recordId,
      atoms: localVolumeFinal.atomCount, fieldType: localVolumeFinal.orbital.fieldType, importedUserText: true,
      canvasBeforeSHA256: sha256(beforeLocalCubePixels), canvasAfterSHA256: sha256(afterLocalCubePixels),
      message: await page.locator('#orbital-message').innerText() } });
  check('local-cube-import-supersedes-delayed-acquired-field', evidence.selectionRaces.at(-1));

  assert.deepEqual(pageErrors, [], 'DataViewer must not emit uncaught browser errors');
  evidence.pageErrors = pageErrors; evidence.consoleErrors = consoleErrors.slice(0, 30);
  const uiLoadedSourceIds = [...loadedSourceIds].sort();
  const intermittentSources = [...intermittentSourceOutcomes.keys()].sort();
  const explicitNoHttpSourceIds = [...noHttpSourceOutcomes.keys()].sort();
  const delegatedSourceIds = ['iochem-bd-molecular-electronics', 'nomad-molecular-levels', 'cafes-qm9-spatial'];
  const expectedInThisSuite = expectedActiveSourceIds.filter(id => !delegatedSourceIds.includes(id));
  assert.deepEqual(expectedInThisSuite.filter(id => !loadedSourceIds.has(id) && !intermittentSourceOutcomes.has(id) && !noHttpSourceOutcomes.has(id)), [],
    'every available source must render or have a narrow, source-bound no-HTTP outcome with prior successful UI evidence');
  evidence.sourceCoverage = { expectedAvailableSourceIds: expectedActiveSourceIds, uiLoadedSourceIds,
    delegatedToDedicatedVerifier: delegatedSourceIds,
    intermittentTimeoutsWithPriorUiSuccess: [...intermittentSourceOutcomes.entries()].map(([sourceId, outcome]) => ({ sourceId, ...outcome })),
    observedNoHttpFailuresWithPriorUiSuccess: [...noHttpSourceOutcomes.entries()].map(([sourceId, outcomes]) => ({ sourceId, outcomes })),
    blockingProviderFailures: blockingSourceFailures,
    count: expectedInThisSuite.length, coverageComplete: true,
    allCurrentProviderResultsLoaded: expectedInThisSuite.every(id => loadedSourceIds.has(id)) };
  check('all-available-sources-rendered-or-have-explicit-current-outcome-with-prior-ui-receipts', { currentUiLoadedSourceIds: uiLoadedSourceIds,
    intermittentTimeoutSourceIds: intermittentSources, noHttpFailureSourceIds: explicitNoHttpSourceIds,
    diagnosedDispatcherIssue: 'A prior audit passed electronic/volume IDs to a structure-only validator. The dispatcher now accepts registered clients exposing search() for explicit source selection; default source dispatch remains structure-only.' });
  const uiControlCoverage = [
    { area: 'Discovery tabs and search', outcome: 'passed', evidence: ['readable desktop/mobile Results layout', 'ZnO exact search and same-CID 2D selection', 'current search preserves loaded structure'] },
    { area: 'Source selection and source/data-kind transitions', outcome: 'passed-with-recorded-provider-observations', loadedSourceIds: uiLoadedSourceIds,
      intermittentTimeoutSourceIds: intermittentSources, explicitlyDeferredSourceIds: evidence.sourceAvailabilityObservations.map(item => item.sourceId) },
    { area: 'Result cards, exact/related, empty/partial/error/cancel and request races', outcome: 'passed', exactZnOCards: evidence.znOSelection.exactCards,
      related: evidence.resultsWorkspace.related, raceCases: evidence.selectionRaces.map(item => item.case), failureStates: ['empty','error','partial','cancelled','load429','unavailableRepresentation'] },
    { area: '3D molecular/crystal viewer and camera', outcome: 'passed', structureControls: evidence.viewerControls,
      bandReset: evidence.bandRotation?.reset || null, fieldReset: evidence.fieldCameraReset || null },
    { area: 'Unit cell, supercell repeats and bounds', outcome: 'passed', latticeFixture: evidence.latticeFixture || null,
      sourceRepeats: evidence.sourceCellTests || null },
    { area: 'Local structure import, JSON export, raw structure text', outcome: 'passed', structureExports: evidence.viewerControls?.exports || null,
      localStructureImportRace: evidence.selectionRaces.find(item => item.case === 'pending-provider-structure-A-then-local-structure-import') || null,
      invalidLocalImportPreservedLastGoodScene: evidence.selectionRaces.find(item => item.case === 'pending-provider-structure-A-then-invalid-local-import') || null,
      invalidImportPreservedActiveField: evidence.activeFieldRejectedStructureImport || null },
    { area: 'Electronic bands and DOS', outcome: evidence.bandRotation ? 'passed' : intermittentSources.includes('nomad-electronic') ? 'prior-success-retained-current-timeout-recorded' : 'no-current-electronic-graph',
      currentGraph: evidence.bandRotation || null, priorOrCurrentGraphReceipt: evidence.electronicGraphReceipt || null,
      dos: evidence.dosGraph || null },
    { area: 'Electronic field dataset/field and display modes', outcome: 'passed', fields: evidence.orbitalLoads.map(item => ({ providerId: item.providerId, datasetId: item.datasetId, fieldId: item.fieldId,
      quantity: item.quantity || item.fieldQuantity, gridDimensions: item.gridDimensions, visibleRenderer: Boolean(item.rendererGeometryMatchesSourceGrid) })),
      opacity: evidence.orbitalLoads.find(item => item.providerId === 'materials-cloud-nio-spin-projectors')?.displayControls || null,
      fieldExport: evidence.orbitalLoads.find(item => item.providerId === 'materials-cloud-nio-spin-projectors')?.displayControls?.export || null,
      localVolumeImport: evidence.selectionRaces.find(item => item.case === 'acquired-field-A-then-local-cube-import') || null },
    { area: 'Responsive layout, cache/history', outcome: 'passed-with-history-not-applicable', viewportChecks: ['1440x1000','1440x640','375x812'], mobilePositiveResult: evidence.resultsWorkspace.mobileLongVolume,
      mobileLongField: evidence.resultsWorkspace.mobileLongVolumeLoad, history: 'No query/navigation history feature or persisted app state is implemented; visible new-search and superseded-selection behavior is tested.',
      cache: 'SHA-bound asset versioning is covered by first-party asset-version tests and the hosted source/release binding.' },
  ];
  assert.equal(uiControlCoverage.length, 9, 'final visible control receipt must map all nine inventory areas');
  assert.deepEqual(uiControlCoverage.map(item => item.area), [
    'Discovery tabs and search', 'Source selection and source/data-kind transitions',
    'Result cards, exact/related, empty/partial/error/cancel and request races', '3D molecular/crystal viewer and camera',
    'Unit cell, supercell repeats and bounds', 'Local structure import, JSON export, raw structure text',
    'Electronic bands and DOS', 'Electronic field dataset/field and display modes', 'Responsive layout, cache/history',
  ]);
  evidence.uiControlCoverage = uiControlCoverage;
  check('all-nine-interactive-control-inventory-areas-mapped-to-outcomes-or-applicability', { areas: uiControlCoverage.map(item => ({ area: item.area, outcome: item.outcome })) });
  assert.deepEqual(blockingSourceFailures, [], 'unexpected provider failures must be reported after independent crystal and field checks finish');
  evidence.state = 'passed'; evidence.finishedAt = new Date().toISOString();
}

try { await main(); }
catch (error) {
  evidence.state = 'failed'; evidence.error = { name: error?.name || 'Error', message: String(error?.message || error).slice(0, 1000) };
  if (page) {
    try {
      evidence.failureSnapshot = await page.evaluate(() => {
        const state = window.__dataViewer?.getState?.() || {};
        return { viewport: { width: innerWidth, height: innerHeight }, query: document.querySelector('#query')?.value || '',
          selectedSource: state.searchSource || null, activeRecord: { source: state.selectedSource || null, recordId: state.recordId || null,
            sourceUrlHost: (() => { try { return state.sourceUrl ? new URL(state.sourceUrl).host : null; } catch { return null; } })() },
          activeTab: document.querySelector('#results-tab')?.getAttribute('aria-selected') === 'true' ? 'results' : 'search',
          status: document.querySelector('#search-status')?.textContent?.trim().slice(0, 500) || '',
          visibleCards: [...document.querySelectorAll('#result-list .result-card')].slice(0, 20).map(node => ({ sourceRecordId: node.dataset.recordId || null,
            title: node.querySelector('.result-title')?.textContent?.slice(0, 160) || '', metadata: node.querySelector('.result-meta')?.textContent?.slice(0, 160) || '' })) };
      });
    } catch (snapshotError) { evidence.failureSnapshotError = String(snapshotError?.message || snapshotError).slice(0, 200); }
    evidence.recentNetworkObservations = networkObservations.slice(-60);
  }
  evidence.finishedAt = new Date().toISOString();
  throw error;
} finally {
  save(); if (browser) await browser.close(); if (server) await new Promise(resolve => server.close(resolve));
}
console.log(JSON.stringify({ state: evidence.state, checks: evidence.checks.length, sourceSearches: evidence.sourceSearches.length, orbitalLoads: evidence.orbitalLoads.length }));
