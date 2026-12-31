import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { CRYSTAL_CASES, MOLECULE_CASES, sameFormula, sameMolecularFrameComposition, sameReducedComposition } from './molecule-matrix-cases.mjs';
import { recordFormula } from '../dataviewer/metadata.mjs';
import { sceneInkMetrics } from './dataviewer-band-metrics.mjs';

// The workstation guard must pass before the hosted browser package is loaded.
assertHostedEnvironment();
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
const pagesBase = new URL(process.env.PAGES_URL || '');
const expectedPagesCommit = process.env.EXPECTED_PAGES_COMMIT || '';
const candidateFormulaSmoke = process.env.MATRIX_FOCUS === 'formula-smoke';
const candidateAppOverlay = process.env.MATRIX_CANDIDATE_APP_OVERLAY === 'true';
assert.ok(!process.env.MATRIX_FOCUS || candidateFormulaSmoke, 'unrecognized bounded matrix scope');
assert.equal(candidateAppOverlay, candidateFormulaSmoke, 'candidate module overlay is permitted only for the focused formula smoke');
assert.match(expectedPagesCommit, /^[a-f0-9]{40}$/iu);
assert.equal(pagesBase.protocol, 'https:');
assert.equal(pagesBase.origin, 'https://wowo515151.github.io');
assert.equal(pagesBase.pathname.replace(/\/+$/u, ''), '/crystal-developer');
assert.equal(pagesBase.username + pagesBase.password + pagesBase.search + pagesBase.hash, '');

const outputDirectory = path.resolve('.runtime/molecule-matrix');
const imageDirectory = path.join(outputDirectory, 'render-images');
const reportPath = path.join(outputDirectory, 'report.json');
const imageNames = new Set([
  'molecule-benzene.png', 'molecule-caffeine.png', 'molecule-aspirin.png', 'molecule-d-glucose.png',
  'crystal-silicon.png',
]);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const report = {
  schema: 1,
  state: 'running',
  startedAt: new Date().toISOString(),
  runner: { imageVersion: process.env.ImageVersion || process.env.RUNNER_IMAGE_VERSION || null, runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT },
  repository: process.env.GITHUB_REPOSITORY,
  checkerCommit: process.env.GITHUB_SHA,
  published: { url: new URL('dataviewer/', pagesBase).href, expectedCommit: expectedPagesCommit, observedCommit: null, observedWorkflowRunId: null },
  browser: null,
  candidateOverlay: candidateAppOverlay ? { mode: 'first-party app + metadata modules only; live provider calls remain unmodified', sourceCommit: process.env.GITHUB_SHA, appSha256: null, metadataSha256: null } : { mode: 'none' },
  protocol: {
    interactions: 'Normal visible Search/Results/card/export controls; no internal load calls or mocked provider responses.',
    moleculeSearches: 'One name query per listed PubChem target, exact expected CID/formula binding, no name or isomer variants.',
    crystalSearches: 'One exact formula query per listed crystal target through All available crystal sources; source identity and returned formula recorded.',
    rateLimits: 'PubChem requests are only paced; no retries. Stop further PubChem targets after any 429 or Retry-After. Stop a crystal-source query if that host reports 429 or Retry-After.',
    retention: 'Only JSON summaries, SHA-256 digests, atom/site counts, cell metrics and named rendered PNGs are retained; raw SDF/XYZ payloads are parsed only in runner memory and discarded.',
    stereochemistry: 'D-glucose is source-labelled and matched by CID/formula; no independent stereochemical validation is claimed.',
    carbonCrystal: 'Elemental carbon is reported as a crystal structure; no diamond/graphite allotrope is inferred unless the source title explicitly says so.',
  },
  moleculeTargets: [],
  crystalTargets: [],
  providerResponses: [],
  failedRequests: [],
  pageErrors: [],
  renderImages: [],
  cameraControls: [],
  exports: [],
  errors: [],
};

function save() {
  mkdirSync(outputDirectory, { recursive: true });
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
}
function compactError(error) { return String(error?.message ?? error).slice(0, 350); }
function parseSdfFrame(text) {
  const lines = String(text).replace(/\r\n?/gu, '\n').split('\n');
  const countLine = lines.findIndex(line => /V(?:2000|3000)/u.test(line));
  assert.ok(countLine >= 0, 'exported SDF has no recognized counts line');
  const v3000 = /V3000/u.test(lines[countLine]);
  const declared = v3000 ? Number(lines.slice(countLine, countLine + 8).join('\n').match(/M V30 COUNTS (\d+)/u)?.[1]) : Number(lines[countLine].slice(0, 3).trim());
  assert.ok(Number.isSafeInteger(declared) && declared > 0 && declared <= 2000, 'exported SDF has an invalid atom count');
  const rows = [];
  if (v3000) {
    const start = lines.findIndex(line => line.includes('M V30 BEGIN ATOM')) + 1;
    for (const line of lines.slice(start, start + declared)) {
      const match = line.match(/^M V30 \d+ ([A-Z][a-z]?) (-?\d+(?:\.\d*)?(?:[Ee][+-]?\d+)?) (-?\d+(?:\.\d*)?(?:[Ee][+-]?\d+)?) (-?\d+(?:\.\d*)?(?:[Ee][+-]?\d+)?)/u);
      assert.ok(match, 'exported V3000 atom row is malformed');
      rows.push({ element: match[1], xyz: match.slice(2, 5).map(Number) });
    }
  } else {
    for (const line of lines.slice(countLine + 1, countLine + 1 + declared)) {
      const xyz = [Number(line.slice(0, 10)), Number(line.slice(10, 20)), Number(line.slice(20, 30))];
      const element = line.slice(31, 34).trim();
      assert.ok(/^[A-Z][a-z]?$/u.test(element) && xyz.every(Number.isFinite), 'exported V2000 atom row is malformed');
      rows.push({ element, xyz });
    }
  }
  assert.equal(rows.length, declared);
  const elements = Object.fromEntries([...new Set(rows.map(row => row.element))].sort().map(element => [element, rows.filter(row => row.element === element).length]));
  return { format: v3000 ? 'SDF V3000' : 'SDF V2000', atomCount: rows.length, elements,
    boundsAngstrom: [0, 1, 2].map(axis => [Math.min(...rows.map(row => row.xyz[axis])), Math.max(...rows.map(row => row.xyz[axis]))]) };
}

function parseXyzFrame(text) {
  const lines = String(text).replace(/\r\n?/gu, '\n').trimEnd().split('\n');
  const declared = Number(lines[0]);
  assert.ok(Number.isSafeInteger(declared) && declared > 0 && declared <= 25_000, 'exported XYZ atom count is invalid');
  const rows = lines.slice(2, 2 + declared).map(line => {
    const parts = line.trim().split(/\s+/u), xyz = parts.slice(1, 4).map(Number);
    assert.ok(/^[A-Z][a-z]?$/u.test(parts[0]) && xyz.length === 3 && xyz.every(Number.isFinite), 'exported XYZ atom row is malformed');
    return { element: parts[0], xyz };
  });
  assert.equal(rows.length, declared, 'exported XYZ row count differs from its header');
  const elements = Object.fromEntries([...new Set(rows.map(row => row.element))].sort().map(element => [element, rows.filter(row => row.element === element).length]));
  return { format: 'XYZ', atomCount: rows.length, elements };
}

function formulaFromElementCounts(elements) {
  return Object.entries(elements).sort(([left], [right]) => left.localeCompare(right))
    .map(([element, count]) => `${element}${count === 1 ? '' : count}`).join('');
}

function volumeOf(vectors) {
  const [a, b, c] = vectors;
  return Math.abs(a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]));
}

const { chromium } = await import('playwright');
const reviewedChromeVersions = new Set(['158.0.8127.36', '158.0.8127.88']);
let browser;
let page;
let activeContext = null;
let pubchemRateLimited = false;
const rateLimitedHosts = new Set();
const hostStartTimes = new Map();
const imageSeen = new Set();
const pendingResponseObservations = [];
let lastPubChemRequestAt = 0;

function observeResponse(response) {
  const request = response.request();
  let url;
  try { url = new URL(request.url()); } catch { return; }
  if (!['pubchem.ncbi.nlm.nih.gov', 'optimade.materialscloud.org', 'nomad-lab.eu'].includes(url.hostname)) return;
  if (response.status() === 429) {
    rateLimitedHosts.add(url.hostname);
    if (url.hostname === 'pubchem.ncbi.nlm.nih.gov') pubchemRateLimited = true;
  }
  const contextAtResponse = activeContext ? { ...activeContext } : null;
  const task = (async () => {
    const headers = await response.allHeaders().catch(() => ({}));
    const retryAfter = headers['retry-after'] ?? null;
    const row = { target: contextAtResponse, host: url.hostname, path: url.pathname.slice(0, 180), method: request.method(), status: response.status(), elapsedMs: Date.now() - (hostStartTimes.get(request) || Date.now()), retryAfter, contentLength: headers['content-length'] ?? null };
    report.providerResponses.push(row);
    if (response.status() === 429 || retryAfter != null) {
      rateLimitedHosts.add(url.hostname);
      if (url.hostname === 'pubchem.ncbi.nlm.nih.gov') pubchemRateLimited = true;
    }
    save();
  })();
  pendingResponseObservations.push(task);
}

async function ensureSearchWorkspace() {
  if (await page.locator('#results-tab').getAttribute('aria-selected') === 'true') await page.locator('#edit-search').click();
  if (await page.locator('#search-tab').getAttribute('aria-selected') !== 'true') await page.locator('#search-tab').click();
  assert.equal(await page.locator('#search-tab').getAttribute('aria-selected'), 'true');
}

async function chooseSource(sourceId, kind) {
  await ensureSearchWorkspace();
  if (await page.locator('#data-kind').inputValue() !== kind) await page.locator('#data-kind').selectOption(kind);
  const selectedRows = await page.locator('#source-list .source-row[aria-pressed="true"]').all();
  for (const row of selectedRows) {
    const id = await row.getAttribute('data-source-id');
    if (id !== sourceId) await row.click();
  }
  const target = page.locator(`#source-list .source-row[data-source-id="${sourceId}"]`);
  await target.waitFor({ state: 'visible', timeout: 15_000 });
  if (await target.getAttribute('aria-pressed') !== 'true') await target.click();
  assert.equal(await target.getAttribute('aria-pressed'), 'true');
}

async function chooseAllSources(kind) {
  await ensureSearchWorkspace();
  if (await page.locator('#data-kind').inputValue() !== kind) await page.locator('#data-kind').selectOption(kind);
  const all = page.locator('#source-list .source-row').filter({ hasText: 'All searchable sources' });
  await all.waitFor({ state: 'visible', timeout: 15_000 });
  if (await all.getAttribute('aria-pressed') !== 'true') await all.click();
  assert.equal(await all.getAttribute('aria-pressed'), 'true');
}

async function performSearch(query, sourceId, kind) {
  if (sourceId === 'all-available') await chooseAllSources(kind);
  else await chooseSource(sourceId, kind);
  const prior = await page.evaluate(() => {
    const state = window.__dataViewer?.getState?.();
    return { recordId: state?.recordId ?? null, selectedSource: state?.selectedSource ?? null, atomCount: state?.atomCount ?? 0 };
  });
  await page.locator('#query').fill(query);
  activeContext = { kind, query, sourceId };
  try {
    await page.locator('#search-form button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector('#cancel-search')?.hidden === true
      && document.querySelector('#search-status')?.textContent?.trim() !== 'Searching available sources…', null, { timeout: 45_000 });
  } finally { activeContext = null; }
  assert.equal(await page.locator('#results-tab').getAttribute('aria-selected'), 'true');
  const results = await page.locator('#result-list .result-card').evaluateAll(elements => elements.map(element => ({
    sourceId: element.dataset.sourceId ?? null,
    recordId: element.dataset.recordId ?? null,
    title: (element.querySelector('.result-title')?.textContent ?? '').trim(),
    meta: (element.querySelector('.result-meta')?.textContent ?? '').trim(),
    text: element.innerText.trim().slice(0, 300),
  })));
  const afterSearch = await page.evaluate(() => {
    const state = window.__dataViewer?.getState?.();
    return { recordId: state?.recordId ?? null, selectedSource: state?.selectedSource ?? null, atomCount: state?.atomCount ?? 0 };
  });
  assert.deepEqual(afterSearch, prior, 'search must preserve the active model until a user selects a card');
  return { results, status: await page.locator('#search-status').innerText(), prior };
}

async function loadCardOutcome(card, expected, timeoutMs = 40_000) {
  const previousStatus = await page.locator('#search-status').innerText();
  const previousAlert = await page.locator('#viewer-overlay').innerText().catch(() => '');
  const contextBeforeLoad = activeContext;
  activeContext = { stage: 'visible-card-load', ...expected };
  try {
    await card.click();
    await page.waitForFunction(input => {
      const state = window.__dataViewer?.getState?.();
      const status = document.querySelector('#search-status')?.textContent?.trim() ?? '';
      const viewerStatus = document.querySelector('#viewer-host')?.dataset.status;
      const overlay = document.querySelector('#viewer-overlay');
      const settled = state?.status !== 'loading' && (overlay?.hidden || !overlay?.querySelector('.spinner'));
      const success = settled && /^Loaded /u.test(status) && viewerStatus === 'rendered'
        && state?.selectedSource === input.sourceId && String(state?.recordId) === String(input.recordId)
        && document.querySelector('#cancel-search')?.hidden === true;
      const failure = settled && /^Load failed\./u.test(status) && viewerStatus !== 'loading'
        && document.querySelector('#cancel-search')?.hidden === true
        && (status !== input.previousStatus || overlay?.textContent?.trim() !== input.previousAlert);
      return success || failure;
    }, { ...expected, previousStatus, previousAlert }, { timeout: timeoutMs });
    return await page.evaluate(expected => {
      const state = window.__dataViewer?.getState?.();
      const card = [...document.querySelectorAll('#result-list .result-card')].find(element => element.dataset.sourceId === expected.sourceId && element.dataset.recordId === String(expected.recordId));
      return {
        outcome: document.querySelector('#search-status')?.textContent?.trim()?.startsWith('Loaded ') ? 'loaded' : 'load-failed',
        state: state ? { status: state.status, selectedSource: state.selectedSource, recordId: state.recordId, sourceUrl: state.sourceUrl, sourceName: state.sourceName, atomCount: state.atomCount, format: state.format,
          lattice: state.lattice?.sourceCell ? { vectors: state.lattice.sourceCell.vectors, lengths: state.lattice.sourceCell.lengths, volume: state.lattice.sourceCell.volume,
            sourceSiteCount: state.lattice.sourceSiteCount } : null,
          periodicDisplay: state.periodicDisplay } : null,
        cardPressed: card?.getAttribute('aria-pressed') === 'true',
        title: document.querySelector('#model-title')?.textContent?.trim() ?? null,
        formula: document.querySelector('#detail-formula')?.textContent?.trim() ?? null,
        modelSummary: document.querySelector('#model-summary')?.textContent?.trim() ?? null,
        geometryNote: document.querySelector('#geometry-note')?.textContent?.trim() ?? null,
        visibleStatus: document.querySelector('#search-status')?.textContent?.trim() ?? null,
        viewerStatus: document.querySelector('#viewer-host')?.dataset.status ?? null,
        alert: document.querySelector('#viewer-overlay')?.textContent?.trim() ?? null,
      };
    }, expected);
  } finally { activeContext = contextBeforeLoad; }
}

async function capturePixels(context) {
  const canvas = page.locator('#viewer-host canvas').first();
  await canvas.waitFor({ state: 'visible', timeout: 5_000 });
  const bytes = await canvas.screenshot({ animations: 'disabled' });
  assert.ok(bytes.length > 300, 'rendered model screenshot must be nonempty');
  const ink = sceneInkMetrics(bytes, { tolerance: 8, region: { left: 0.2, right: 0.8, top: 0.15, bottom: 0.85 } });
  assert.ok(ink.sceneInkPixels > 8, `rendered model must have visible atom/geometry pixels: ${JSON.stringify(ink)}`);
  return { sha256: sha256(bytes), bytes: bytes.length, ink };
}

async function retainImage(name, context) {
  assert.ok(imageNames.has(name) && !imageSeen.has(name), `image must use a unique reviewed filename: ${name}`);
  const bytes = await page.locator('.viewer-column').screenshot({ animations: 'disabled' });
  assert.ok(bytes.length > 0 && bytes.length <= 8 * 1024 * 1024);
  imageSeen.add(name);
  mkdirSync(imageDirectory, { recursive: true });
  writeFileSync(path.join(imageDirectory, name), bytes);
  const image = { name, bytes: bytes.length, sha256: sha256(bytes), target: context };
  report.renderImages.push(image); save();
  return image;
}

async function exportAndInspect(context, expectedFormula, expectedKind) {
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15_000 }),
    page.locator('#export-button').click(),
  ]);
  const filename = await download.path();
  assert.ok(filename, 'visible record export must produce a local browser download');
  let exported;
  try { exported = JSON.parse(readFileSync(filename, 'utf8')); }
  finally { unlinkSync(filename); }
  assert.equal(String(exported.id), String(context.recordId));
  assert.equal(exported.source, context.sourceId);
  assert.equal(exported.format, expectedKind === 'molecule' ? 'sdf' : 'xyz');
  const exportedFormula = recordFormula(exported.metadata);
  assert.ok(exportedFormula, 'exported source record must preserve an observed formula metadata field');
  const exportedFormulaKey = ['formula', 'chemicalFormula', 'molecularFormula', 'reducedFormula', 'chemicalFormulaReduced']
    .find(key => typeof exported.metadata?.[key] === 'string' && exported.metadata[key].trim()) ?? null;
  const matchesExpectedComposition = expectedKind === 'molecule'
    ? sameFormula(exportedFormula, expectedFormula)
    : sameReducedComposition(exportedFormula, expectedFormula);
  assert.ok(matchesExpectedComposition, 'exported record formula must match expected identity/composition');
  let frame;
  if (expectedKind === 'molecule') {
    frame = parseSdfFrame(exported.data);
    const implicitHydrogensAllowed = exported.metadata?.geometryDimension === 2;
    assert.ok(sameMolecularFrameComposition(frame.elements, expectedFormula, { allowImplicitHydrogens: implicitHydrogensAllowed }),
      'exported molecular SDF element counts must match the exact formula, allowing only omitted 2D implicit hydrogens');
  }
  else {
    frame = parseXyzFrame(exported.data);
    assert.ok(sameReducedComposition(formulaFromElementCounts(frame.elements), expectedFormula), 'exported crystal atom species must match the expected reduced composition');
    const vectors = exported.metadata?.latticeVectors;
    assert.ok(Array.isArray(vectors) && vectors.length === 3 && vectors.every(vector => Array.isArray(vector) && vector.length === 3 && vector.every(Number.isFinite)), 'crystal export must retain source lattice vectors');
    assert.ok(volumeOf(vectors) > 1e-6, 'crystal export lattice must be nonsingular');
  }
  const state = await page.evaluate(() => window.__dataViewer?.getState?.() ?? null);
  assert.equal(frame.atomCount, state?.atomCount, 'exported source atom frame count must match the displayed renderer atom count');
  let exportedCell = null;
  if (expectedKind === 'crystal') {
    exportedCell = exported.metadata.latticeVectors;
    const displayedVectors = state?.lattice?.sourceCell?.vectors;
    assert.ok(Array.isArray(displayedVectors) && displayedVectors.length === 3, 'displayed crystal must expose source-cell vectors');
    for (let row = 0; row < 3; row++) for (let column = 0; column < 3; column++) {
      assert.ok(Math.abs(displayedVectors[row][column] - exportedCell[row][column]) <= 1e-4, 'exported crystal cell differs from the displayed source frame');
    }
  }
  const result = { target: context.target, sourceId: context.sourceId, recordId: context.recordId, kind: expectedKind,
    format: frame.format, atomCount: frame.atomCount, elements: frame.elements, coordinateBounds: frame.boundsAngstrom ?? null,
    sourceCellVectors: exportedCell, frameSha256: sha256(Buffer.from(exported.data)), formula: exportedFormula, formulaMetadataKey: exportedFormulaKey,
    frameFormula: formulaFromElementCounts(frame.elements), implicitHydrogensAllowed: expectedKind === 'molecule' && exported.metadata?.geometryDimension === 2,
    frameCompositionChecked: true };
  report.exports.push(result); save();
  return result;
}

async function exerciseCameraControls(target) {
  const canvas = page.locator('#viewer-host canvas').first();
  const before = await canvas.screenshot({ animations: 'disabled' });
  const host = page.locator('#viewer-host');
  await host.focus(); await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(80);
  const rotated = await canvas.screenshot({ animations: 'disabled' });
  const box = await canvas.boundingBox();
  assert.ok(box, 'camera control canvas must have a bounding box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -360);
  await page.waitForTimeout(80);
  const zoomed = await canvas.screenshot({ animations: 'disabled' });
  await page.locator('#reset-button').click();
  await page.waitForFunction(() => document.querySelector('#viewer-host')?.dataset.status === 'rendered');
  const reset = await canvas.screenshot({ animations: 'disabled' });
  const result = { target, before: sha256(before), rotated: sha256(rotated), zoomed: sha256(zoomed), reset: sha256(reset),
    rotationChangedPixels: sha256(before) !== sha256(rotated), zoomChangedPixels: sha256(rotated) !== sha256(zoomed), resetObserved: true };
  assert.ok(result.rotationChangedPixels, `${target} visible keyboard rotation must change rendered pixels`);
  assert.ok(result.zoomChangedPixels, `${target} visible wheel zoom must change rendered pixels`);
  report.cameraControls.push(result); save();
  return result;
}

async function moleculeCase(target) {
  const result = { target: { query: target.query, cid: target.cid, formula: target.formula, group: target.group, stereochemistryNote: target.stereochemistryNote || null }, outcome: 'not-run' };
  try {
    if (pubchemRateLimited) { result.outcome = 'not-attempted-after-pubchem-rate-limit'; return result; }
    await page.waitForTimeout(650);
    const search = await performSearch(target.query, 'pubchem', 'structures');
    result.search = { status: search.status, cardCount: search.results.length, matchingCidCount: search.results.filter(card => card.sourceId === 'pubchem' && card.recordId === target.cid).length,
      cardIds: search.results.filter(card => card.sourceId === 'pubchem').map(card => card.recordId), results: search.results.filter(card => card.sourceId === 'pubchem').slice(0, 8) };
    const card = page.locator(`#result-list .result-card[data-source-id="pubchem"][data-record-id="${target.cid}"]`);
    if (await card.count() !== 1) { result.outcome = 'expected-pubchem-cid-not-returned'; return result; }
    const resultMeta = await card.locator('.result-meta').innerText();
    assert.ok(sameFormula(resultMeta.split('·')[0]?.trim(), target.formula), `PubChem search metadata formula does not match ${target.query}: ${resultMeta}`);
    const cardTitle = await card.locator('.result-title').innerText();
    assert.ok(cardTitle.trim(), 'visible PubChem result must have a record title');
    const loaded = await loadCardOutcome(card, { sourceId: 'pubchem', recordId: target.cid }, 35_000);
    result.load = loaded;
    if (loaded.outcome !== 'loaded') { result.outcome = 'provider-record-load-failed'; return result; }
    assert.equal(loaded.state.selectedSource, 'pubchem');
    assert.equal(String(loaded.state.recordId), target.cid);
    assert.equal(loaded.state.status, 'rendered');
    assert.equal(loaded.cardPressed, true);
    assert.ok(sameFormula(loaded.formula, target.formula), `visible displayed formula ${loaded.formula} does not match expected ${target.formula}`);
    assert.ok(loaded.state.atomCount > 0 && loaded.viewerStatus === 'rendered');
    const twoD = /2D depiction.*not physical 3D distances/iu.test(`${loaded.modelSummary} ${loaded.geometryNote}`);
    const threeD = /3D.*(?:conformer|geometry)/iu.test(loaded.modelSummary || '');
    assert.ok(twoD || threeD, `PubChem ${target.query} needs a truthful visible 3D conformer or 2D depiction label`);
    result.card = { sourceId: 'pubchem', recordId: target.cid, title: cardTitle, resultMeta };
    result.representation = twoD ? 'source 2D depiction; not physical 3D distances' : 'source 3D conformer in angstrom';
    result.pixels = await capturePixels(target.query);
    if (target.image) await retainImage(target.image, { query: target.query, cid: target.cid });
    if (target.interactions) await exerciseCameraControls(target.query);
    result.export = await exportAndInspect({ target: target.query, sourceId: 'pubchem', recordId: target.cid }, target.formula, 'molecule');
    result.outcome = 'loaded-and-rendered';
  } catch (error) {
    result.outcome = 'check-failed'; result.error = compactError(error);
    report.errors.push({ target: target.query, sourceId: 'pubchem', recordId: target.cid, error: result.error });
  }
  return result;
}

async function crystalCase(target) {
  const result = { target: { query: target.query, formula: target.formula, description: target.description }, outcome: 'not-run' };
  try {
    const unavailable = [...rateLimitedHosts].filter(host => ['optimade.materialscloud.org', 'nomad-lab.eu'].includes(host));
    if (unavailable.length) { result.outcome = 'not-attempted-after-source-rate-limit'; result.rateLimitedHosts = unavailable; return result; }
    const search = await performSearch(target.query, 'all-available', 'crystals');
    const matching = search.results.filter(card => card.sourceId && sameReducedComposition(card.meta.split('·')[0]?.trim(), target.formula));
    result.search = { status: search.status, cardCount: search.results.length, matchingFormulaCount: matching.length,
      sourceIds: [...new Set(search.results.map(card => card.sourceId).filter(Boolean))], matchingCards: matching.slice(0, 10),
      visibleCards: search.results.slice(0, 12) };
    if (!matching.length) { result.outcome = 'no-exact-crystal-record-returned'; return result; }
    const cardInfo = (target.knownRecordId && matching.find(card => card.recordId === target.knownRecordId)) || matching[0];
    const card = page.locator(`#result-list .result-card[data-source-id="${cardInfo.sourceId}"][data-record-id="${cardInfo.recordId}"]`);
    const loaded = await loadCardOutcome(card, { sourceId: cardInfo.sourceId, recordId: cardInfo.recordId }, 40_000);
    result.load = loaded; result.card = cardInfo;
    if (loaded.outcome !== 'loaded') { result.outcome = 'provider-record-load-failed'; return result; }
    assert.equal(loaded.state.selectedSource, cardInfo.sourceId);
    assert.equal(String(loaded.state.recordId), String(cardInfo.recordId));
    assert.equal(loaded.cardPressed, true);
    assert.equal(loaded.viewerStatus, 'rendered');
    assert.ok(sameReducedComposition(loaded.formula, target.formula), `visible crystal formula ${loaded.formula} does not match target ${target.formula}`);
    assert.ok(loaded.state.atomCount > 0);
    const cell = loaded.state.lattice;
    assert.ok(cell?.vectors?.length === 3 && cell.vectors.every(vector => vector.length === 3 && vector.every(Number.isFinite)), 'selected crystal must expose a finite rendered source cell');
    assert.ok(Number.isFinite(cell.volume) && cell.volume > 1e-6, 'selected crystal cell must be nonsingular');
    assert.match(`${loaded.modelSummary} ${loaded.geometryNote}`, /periodic crystal structure.*angstrom/iu);
    result.representation = 'source-bound periodic crystal with angstrom lattice';
    result.cell = { lengths: cell.lengths, volume: cell.volume, sourceSites: cell.vectors ? loaded.state.lattice?.sourceSiteCount ?? loaded.state.atomCount : null };
    result.pixels = await capturePixels(target.description);
    if (target.image) await retainImage(target.image, { query: target.query, sourceId: cardInfo.sourceId, recordId: cardInfo.recordId });
    if (target.interactions) await exerciseCameraControls(target.description);
    result.export = await exportAndInspect({ target: target.description, sourceId: cardInfo.sourceId, recordId: cardInfo.recordId }, target.formula, 'crystal');
    result.outcome = 'loaded-and-rendered';
  } catch (error) {
    result.outcome = 'check-failed'; result.error = compactError(error);
    report.errors.push({ target: target.query, sourceId: result.card?.sourceId ?? 'all-available', recordId: result.card?.recordId ?? null, error: result.error });
  }
  return result;
}

async function main() {
  assert.equal(process.env.BROWSER_CHANNEL, 'chrome', 'matrix browser channel must remain explicitly pinned to preinstalled Chrome');
  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  report.browser = { channel: 'chrome', version: browser.version(), imageVersion: process.env.ImageVersion || process.env.RUNNER_IMAGE_VERSION || null };
  assert.ok(reviewedChromeVersions.has(report.browser.version), `Unreviewed hosted Chrome version: ${report.browser.version}`);
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, acceptDownloads: true });
  page = await context.newPage();
  if (candidateAppOverlay) {
    const appSource = readFileSync(path.resolve('dataviewer/app.mjs'), 'utf8');
    const metadataSource = readFileSync(path.resolve('dataviewer/metadata.mjs'), 'utf8');
    const versionedApp = appSource.replace(/((?:from\s*|import\s*\(\s*|import\s*)['"])(\.{1,2}\/[^'"\s?]+\.mjs)(['"])/gu,
      (_, prefix, specifier, quote) => `${prefix}${specifier}?v=${process.env.GITHUB_SHA}${quote}`);
    report.candidateOverlay.appSha256 = sha256(Buffer.from(appSource));
    report.candidateOverlay.metadataSha256 = sha256(Buffer.from(metadataSource));
    await page.route(url => url.origin === pagesBase.origin && url.pathname.endsWith('/dataviewer/app.mjs'), route => route.fulfill({
      status: 200, contentType: 'text/javascript; charset=utf-8', body: versionedApp,
    }));
    await page.route(url => url.origin === pagesBase.origin && url.pathname.endsWith('/dataviewer/metadata.mjs'), route => route.fulfill({
      status: 200, contentType: 'text/javascript; charset=utf-8', body: metadataSource,
    }));
  }
  page.on('request', request => { hostStartTimes.set(request, Date.now()); });
  page.on('response', observeResponse);
  page.on('requestfailed', request => {
    let url;
    try { url = new URL(request.url()); } catch { return; }
    if (!['pubchem.ncbi.nlm.nih.gov', 'optimade.materialscloud.org', 'nomad-lab.eu'].includes(url.hostname)) return;
    report.failedRequests.push({ target: activeContext ? { ...activeContext } : null, host: url.hostname, path: url.pathname.slice(0, 180),
      method: request.method(), failure: request.failure()?.errorText?.slice(0, 200) ?? null,
      elapsedMs: Date.now() - (hostStartTimes.get(request) || Date.now()) });
    save();
  });
  page.on('pageerror', error => { report.pageErrors.push(compactError(error)); save(); });
  await page.route('https://pubchem.ncbi.nlm.nih.gov/**', async route => {
    const now = Date.now();
    const wait = Math.max(0, 600 - (now - lastPubChemRequestAt));
    if (wait) await page.waitForTimeout(wait);
    lastPubChemRequestAt = Date.now();
    await route.continue();
  });
  await page.goto(new URL('dataviewer/', pagesBase).href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.locator('#source-list [data-source-id]').first().waitFor({ state: 'visible', timeout: 30_000 });
  const releaseResponse = await page.evaluate(async () => {
    const response = await fetch(new URL('../site-release.json', location.href), { cache: 'no-store' });
    if (!response.ok) throw new Error(`site-release.json returned HTTP ${response.status}`);
    return response.json();
  });
  report.published.observedCommit = releaseResponse.source?.commit ?? null;
  report.published.observedWorkflowRunId = releaseResponse.source?.workflowRunId ?? null;
  assert.equal(report.published.observedCommit, expectedPagesCommit, 'matrix must exercise the exact expected published baseline');
  assert.equal(releaseResponse.source?.repository, 'wowo515151/crystal-developer');
  save();

  const moleculeCases = candidateFormulaSmoke ? [MOLECULE_CASES.find(target => target.cid === '297')] : MOLECULE_CASES;
  const crystalCases = candidateFormulaSmoke ? [CRYSTAL_CASES.find(target => target.knownRecordId === 'e0680921-2121-47f5-b5e3-c536835594d8')] : CRYSTAL_CASES;
  for (const target of moleculeCases) {
    activeContext = { stage: 'molecule-target', query: target.query, sourceId: 'pubchem', recordId: target.cid };
    const outcome = await moleculeCase(target);
    activeContext = null;
    report.moleculeTargets.push(outcome); save();
    await Promise.allSettled(pendingResponseObservations.splice(0));
    process.stdout.write(`molecule ${target.query} (${target.cid}): ${outcome.outcome}\n`);
  }
  for (const target of crystalCases) {
    activeContext = { stage: 'crystal-target', query: target.query, sourceId: 'all-available' };
    const outcome = await crystalCase(target);
    activeContext = null;
    report.crystalTargets.push(outcome); save();
    await Promise.allSettled(pendingResponseObservations.splice(0));
    process.stdout.write(`crystal ${target.description} (${target.formula}): ${outcome.outcome}\n`);
  }
  await Promise.allSettled(pendingResponseObservations);
  const moleculeLoaded = report.moleculeTargets.filter(item => item.outcome === 'loaded-and-rendered').length;
  const crystalLoaded = report.crystalTargets.filter(item => item.outcome === 'loaded-and-rendered').length;
  const requiredImageNames = [...moleculeCases, ...crystalCases].map(item => item.image).filter(Boolean);
  const requiredCameraTargets = [...moleculeCases, ...crystalCases].filter(item => item.interactions).map(item => item.description || item.query);
  const representativeSilicon = crystalCases.find(item => item.knownRecordId === 'e0680921-2121-47f5-b5e3-c536835594d8');
  const siliconCase = representativeSilicon && report.crystalTargets.find(item => item.target?.query === representativeSilicon.query && item.load?.outcome === 'loaded'
    && String(item.load.state?.recordId) === representativeSilicon.knownRecordId && item.export?.atomCount > 0 && item.export?.frameCompositionChecked);
  const evidenceComplete = (!representativeSilicon || Boolean(siliconCase))
    && requiredImageNames.every(name => report.renderImages.some(image => image.name === name))
    && requiredCameraTargets.every(target => report.cameraControls.some(item => item.target === target));
  report.summary = { scope: candidateFormulaSmoke ? 'candidate formula smoke overlay' : 'published full matrix',
    moleculeTargets: moleculeCases.length, moleculeLoaded, moleculeUnsuccessful: moleculeCases.length - moleculeLoaded,
    crystalTargets: crystalCases.length, crystalLoaded, crystalUnsuccessful: crystalCases.length - crystalLoaded,
    matrixImages: report.renderImages.length, exports: report.exports.length, cameraControlCases: report.cameraControls.length,
    requiredImageNames, requiredCameraTargets, representativeSiliconVerified: Boolean(siliconCase), evidenceComplete,
    pubchemRateLimited, rateLimitedHosts: [...rateLimitedHosts] };
  const requiredCrystals = candidateFormulaSmoke ? 1 : 3;
  report.state = moleculeLoaded === moleculeCases.length && crystalLoaded >= requiredCrystals && evidenceComplete && report.errors.length === 0 ? 'passed' : 'completed-with-recorded-gaps';
  if (report.state !== 'passed') report.errors.push({ target: 'matrix', error: `Required coverage shortfall: ${moleculeLoaded}/${moleculeCases.length} molecules, ${crystalLoaded}/${requiredCrystals} crystals, representative evidence complete=${evidenceComplete}.` });
}

try {
  await main();
} catch (error) {
  report.state = 'failed'; report.fatalError = compactError(error); report.errors.push({ target: 'matrix', error: report.fatalError });
} finally {
  report.finishedAt = new Date().toISOString();
  save();
  if (browser) await browser.close();
}

process.stdout.write(`${JSON.stringify({ state: report.state, summary: report.summary ?? null, reportPath }, null, 2)}\n`);
if (report.state !== 'passed') process.exitCode = 1;
