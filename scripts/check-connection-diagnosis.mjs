import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';

// Guard before importing or launching the hosted browser.
assertHostedEnvironment();
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
const pagesUrl = process.env.PAGES_URL;
const expectedSiteCommit = process.env.EXPECTED_PAGES_COMMIT;
assert.match(expectedSiteCommit ?? '', /^[a-f0-9]{40}$/iu);
const parsedPagesUrl = new URL(pagesUrl);
assert.equal(parsedPagesUrl.origin, 'https://wowo515151.github.io');
assert.equal(parsedPagesUrl.pathname.replace(/\/+$/u, ''), '/crystal-developer');
assert.equal(parsedPagesUrl.username + parsedPagesUrl.password + parsedPagesUrl.search + parsedPagesUrl.hash, '');

const outputPath = path.resolve('.runtime/connection-repair-diagnosis.json');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const observedHosts = [
  'nomad-lab.eu',
];
const diagnosis = {
  schema: 1,
  state: 'running',
  observedAt: new Date().toISOString(),
  repoCommit: process.env.GITHUB_SHA ?? null,
  pagesUrl: new URL('dataviewer/', parsedPagesUrl).href,
  expectedPagesCommit: expectedSiteCommit,
  safety: {
    tlsValidation: 'strict; openssl s_client uses -verify_return_error; invalid certificate terminates the handshake',
    tlsProbesSendHttp: false,
    providerApiActions: 'visible UI search and record selection only; no automatic provider retries; raw response bodies and scalar arrays are never written to the artifact',
  },
  browser: null,
  tls: [],
  ui: { sourceSearches: [], recordLoads: [], requestObservations: [] },
  implementationReview: {
    odbx: {
      officialProviderDashboard: 'https://www.optimade.org/providers-dashboard/providers/odbx.html',
      exactGnomeHost: 'https://optimade-gnome.odbx.science',
      exactMiscHost: 'https://optimade-misc.odbx.science',
      indexHost: 'https://optimade-index.odbx.science',
      noEquivalentOfficialAlternateFound: true,
      generalOdbxHostIsDifferentDataset: true,
      diagnosticStatus: 'No ODBX requests are repeated in this NOMAD-only follow-up; expired certificate evidence is retained from run 47160555353 pending operator/state change.',
    },
    nomad: {
      officialDocs: [
        'https://docs.nomad-lab.eu/reference/api.html',
        'https://docs.nomad-lab.eu/howto/manage/program/archive_query.html',
      ],
      archiveRequests: 'three sequential POST /entries/{entry_id}/archive/query requests; each is capped at 30 seconds and 8 MiB',
      firstRequestReview: 'Baseline 1ab71ba requested whole band/DOS branches with resolve-inplace:true and repeated selected-array reads later. The current candidate requests only segment/energy pointers and Fermi metadata, leaving targets unresolved; hosted exact-record UI proof must confirm it still yields complete graphs.',
      appElectronicCache: 'No completed-response or in-flight NOMAD electronic cache found in the client path; raw arrays are not persistently cached.',
    },
  },
};

function save() {
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, JSON.stringify(diagnosis, null, 2) + '\n');
}

function inspectTls(host) {
  // Strict certificate validation remains enabled. No HTTP bytes are sent.
  const probe = spawnSync('openssl', [
    's_client', '-connect', `${host}:443`, '-servername', host,
    '-verify_hostname', host, '-verify_return_error', '-showcerts',
  ], { encoding: 'utf8', input: '', timeout: 12_000, maxBuffer: 512 * 1024 });
  const transcript = `${probe.stdout ?? ''}\n${probe.stderr ?? ''}`;
  const pem = transcript.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/u)?.[0] ?? null;
  let certificate = null;
  if (pem) {
    const parsed = spawnSync('openssl', [
      'x509', '-noout', '-subject', '-issuer', '-serial', '-dates', '-ext', 'subjectAltName',
    ], { encoding: 'utf8', input: pem, timeout: 5_000, maxBuffer: 64 * 1024 });
    const details = parsed.stdout ?? '';
    const value = key => details.match(new RegExp(`^${key}=(.*)$`, 'mu'))?.[1]?.slice(0, 500) ?? null;
    certificate = {
      subject: value('subject'), issuer: value('issuer'), serial: value('serial'),
      notBefore: value('notBefore'), notAfter: value('notAfter'),
      subjectAltName: details.match(/^X509v3 Subject Alternative Name:\s*\n\s+(.+)$/mu)?.[1]?.slice(0, 600) ?? null,
      parserExitCode: parsed.status,
    };
  }
  const verifyLines = transcript.split(/\r?\n/u).filter(line => /verify error|verification error|Verify return code|certificate has expired|certificate is not yet valid|certificate verify failed/iu.test(line)).slice(0, 8);
  return {
    host, command: 'openssl s_client -verify_hostname <host> -verify_return_error -showcerts',
    handshakeExitCode: probe.status, handshakeSignal: probe.signal ?? null,
    handshakeError: probe.error?.message ?? null, tlsDiagnostics: verifyLines,
    certificate, httpSent: false,
  };
}

for (const host of observedHosts) {
  diagnosis.tls.push(inspectTls(host));
  save();
}

const { chromium } = await import('playwright');
const allowedChromeVersions = new Set(['158.0.8127.36', '158.0.8127.88']);
const browser = await chromium.launch({ headless: true, channel: 'chrome' });
diagnosis.browser = {
  channel: 'chrome',
  version: browser.version(),
  runnerImageVersion: process.env.ImageVersion ?? process.env.RUNNER_IMAGE_VERSION ?? null,
};
assert.ok(allowedChromeVersions.has(diagnosis.browser.version), `Unreviewed preinstalled Chrome version ${diagnosis.browser.version}`);
save();

const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
const requestMetadata = new WeakMap();
let activeUiContext = null;
const pendingResponseObservations = [];
const targetHosts = new Set(['nomad-lab.eu']);

function summarizePostData(request, url) {
  const postData = request.postData();
  if (postData == null) return { postDataBytes: 0 };
  const summary = { postDataBytes: Buffer.byteLength(postData) };
  let body;
  try { body = JSON.parse(postData); } catch { return summary; }
  if (url.pathname.endsWith('/entries/query')) {
    summary.bodyTopLevelKeys = Object.keys(body).slice(0, 12);
    summary.queryKeys = Object.keys(body.query ?? {}).slice(0, 16);
    summary.requiredIncludeCount = Array.isArray(body.required?.include) ? body.required.include.length : null;
  } else if (/\/entries\/[A-Za-z0-9_-]+\/archive\/query$/u.test(url.pathname)) {
    const required = body.required ?? {};
    let wildcards = 0;
    const countWildcards = node => {
      if (node === '*') { wildcards++; return; }
      if (node && typeof node === 'object') for (const value of Object.values(node)) countWildcards(value);
    };
    countWildcards(required);
    summary.entryId = url.pathname.match(/\/entries\/([^/]+)\/archive\/query$/u)?.[1] ?? null;
    summary.requiredTopLevelKeys = Object.keys(required).slice(0, 20);
    summary.resolveInplace = required['resolve-inplace'] === true;
    summary.requiredWildcardCount = wildcards;
  }
  return summary;
}

page.on('request', request => {
  let url;
  try { url = new URL(request.url()); } catch { return; }
  if (url.protocol !== 'https:' || !targetHosts.has(url.hostname)) return;
  requestMetadata.set(request, {
    host: url.hostname, path: url.pathname.slice(0, 220), method: request.method(),
    startedAt: Date.now(), ui: activeUiContext, ...summarizePostData(request, url),
  });
});

page.on('response', response => {
  const request = response.request();
  const base = requestMetadata.get(request);
  if (!base || diagnosis.ui.requestObservations.length >= 80) return;
  const task = (async () => {
    let bodyBytes = null;
    try { bodyBytes = (await response.body()).byteLength; } catch { /* response may have been aborted */ }
    const headers = await response.allHeaders().catch(() => ({}));
    diagnosis.ui.requestObservations.push({
      ...base, kind: 'response', status: response.status(),
      elapsedMs: Date.now() - base.startedAt,
      contentLengthHeader: headers['content-length'] ?? null,
      responseBodyBytes: bodyBytes,
    });
    save();
  })();
  pendingResponseObservations.push(task);
});

page.on('requestfailed', request => {
  const base = requestMetadata.get(request);
  if (!base || diagnosis.ui.requestObservations.length >= 80) return;
  diagnosis.ui.requestObservations.push({
    ...base, kind: 'requestfailed', failure: request.failure()?.errorText?.slice(0, 200) ?? null,
    elapsedMs: Date.now() - base.startedAt, httpStatus: null,
  });
  save();
});

async function searchSource(sourceId, query, kind) {
  if (await page.locator('#results-tab').getAttribute('aria-selected') === 'true') {
    await page.locator('#edit-search').click();
  }
  await page.locator('#data-kind').selectOption(kind);
  const selectedRows = await page.locator('#source-list .source-row[aria-pressed="true"]').all();
  for (const row of selectedRows) {
    const id = await row.getAttribute('data-source-id');
    if (id !== sourceId) await row.click();
  }
  const targetRow = page.locator(`#source-list .source-row[data-source-id="${sourceId}"]`);
  if (await targetRow.getAttribute('aria-pressed') !== 'true') await targetRow.click();
  assert.equal(await targetRow.getAttribute('aria-pressed'), 'true', `${sourceId} must be the only selected source`);
  await page.locator('#query').fill(query);
  const context = { stage: 'visible UI search', sourceId, query, kind };
  activeUiContext = context;
  try {
    await page.locator('#search-form button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector('#search-status')?.textContent !== 'Searching available sources…'
      && document.querySelector('#cancel-search')?.hidden === true, null, { timeout: 25_000 });
  } catch (error) {
    diagnosis.ui.sourceSearches.push({ ...context, outcome: 'diagnostic-wait-timeout', message: String(error?.message ?? error).slice(0, 220) });
    save();
    throw error;
  } finally { activeUiContext = null; }
  const status = await page.locator('#search-status').innerText();
  const cards = await page.locator('#result-list .result-card').evaluateAll(elements => elements.map(element => ({
    sourceId: element.dataset.sourceId ?? null, recordId: element.dataset.recordId ?? null,
    title: (element.querySelector('.result-title')?.textContent ?? element.innerText).trim().slice(0, 180),
  })).slice(0, 30));
  const outcome = { ...context, status: status.slice(0, 500), cardCount: cards.length, cards, priorModelRetained: await page.locator('#model-title').innerText() };
  diagnosis.ui.sourceSearches.push(outcome); save();
  return { cards, status };
}

async function loadRecord(card, context, timeoutMs = 95_000) {
  activeUiContext = { stage: 'visible UI load', sourceId: context.sourceId, query: context.query, kind: context.kind, recordId: context.recordId };
  const previousStatus = await page.locator('#search-status').innerText();
  const previousOverlayText = await page.locator('#viewer-overlay').innerText().catch(() => '');
  try {
    await card.click();
    await page.waitForFunction(expected => {
      const state = window.__dataViewer?.getState?.();
      const status = document.querySelector('#search-status')?.textContent?.trim() ?? '';
      const viewerStatus = document.querySelector('#viewer-host')?.dataset.status;
      const overlayText = document.querySelector('#viewer-overlay')?.textContent?.trim() ?? '';
      const terminalFailure = /^Load failed\./u.test(status) && viewerStatus !== 'loading'
        && document.querySelector('#cancel-search')?.hidden === true
        && (status !== expected.previousStatus || overlayText !== expected.previousOverlayText);
      return (state?.status === 'rendered' && state?.selectedSource === expected.sourceId && state?.recordId === expected.recordId)
        || terminalFailure;
    }, { sourceId: context.sourceId, recordId: context.recordId, previousStatus, previousOverlayText }, { timeout: timeoutMs });
  } catch (error) {
    diagnosis.ui.recordLoads.push({ ...context, outcome: 'diagnostic-wait-timeout', message: String(error?.message ?? error).slice(0, 220) });
    save();
    return;
  } finally { activeUiContext = null; }
  const current = await page.evaluate(() => {
    const state = window.__dataViewer?.getState?.();
    return {
      title: document.querySelector('#model-title')?.textContent?.trim() ?? null,
      atomCount: Number(document.querySelector('#atom-count')?.textContent ?? 0),
      status: document.querySelector('#search-status')?.textContent?.trim() ?? null,
      viewerDatasetStatus: document.querySelector('#viewer-host')?.dataset.status ?? null,
      source: state?.selectedSource ?? null, recordId: state?.recordId ?? null,
      cell: state?.cell ? { lengths: state.cell.lengths, volume: state.cell.volume } : null,
      electronic: state?.electronic ? {
        kind: state.electronic.kind, bandLineCount: state.electronic.bandLineCount,
        bandPointCount: state.electronic.bandPointCount, dosCurveCount: state.electronic.dosCurveCount,
        dosPointCount: state.electronic.dosPointCount, energyUnits: state.electronic.energyUnits,
        energyReference: state.electronic.energyReference,
      } : null,
    };
  });
  let canvasHash = null;
  if (current.viewerDatasetStatus === 'rendered') {
    try { canvasHash = sha256(await page.locator('#viewer-host canvas').first().screenshot()); } catch { /* no canvas image if graph mode is not rendered */ }
  }
  const outcome = { ...context, outcome: current.status?.startsWith('Load failed.') ? 'load-failed' : 'loaded', current, canvasPngSha256: canvasHash };
  diagnosis.ui.recordLoads.push(outcome); save();
}

try {
  await page.goto(new URL('dataviewer/', parsedPagesUrl).href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.locator('#source-list [data-source-id]').first().waitFor({ state: 'visible', timeout: 30_000 });
  const publishedRelease = await page.evaluate(async () => {
    const response = await fetch(new URL('../site-release.json', location.href), { cache: 'no-store' });
    if (!response.ok) throw new Error(`Published site-release.json returned HTTP ${response.status}`);
    return response.json();
  });
  diagnosis.publishedRelease = {
    sourceCommit: publishedRelease?.source?.commit ?? null,
    workflowRunId: publishedRelease?.source?.workflowRunId ?? null,
  };
  assert.equal(diagnosis.publishedRelease.sourceCommit, expectedSiteCommit, 'diagnostic must observe the expected published source commit');
  save();
  assert.equal(await page.locator('#model-title').innerText(), 'Water · isolated molecule', 'diagnostic starts from the visible Water demo state');

  const structureSearch = await searchSource('optimade-nomad', 'SiO2', 'crystals');
  const structureCard = structureSearch.cards.find(item => item.sourceId === 'optimade-nomad' && item.recordId === '-2nsqKeGm9AP7ql3dm8vVyPRt_3K');
  if (structureCard) {
    const card = page.locator(`#result-list .result-card[data-source-id="optimade-nomad"][data-record-id="${structureCard.recordId}"]`);
    await loadRecord(card, { sourceId: 'optimade-nomad', query: 'SiO2', kind: 'crystals', recordId: structureCard.recordId }, 30_000);
  }

  const siliconElectronicSearch = await searchSource('nomad-electronic', 'Si', 'electronic');
  const siliconElectronicCard = siliconElectronicSearch.cards.find(item => item.sourceId === 'nomad-electronic' && item.recordId === '1EJK0UuAd17kH1qdaTkAR_ISH9nc');
  if (siliconElectronicCard) {
    const card = page.locator(`#result-list .result-card[data-source-id="nomad-electronic"][data-record-id="${siliconElectronicCard.recordId}"]`);
    await loadRecord(card, { sourceId: 'nomad-electronic', query: 'Si', kind: 'electronic', recordId: siliconElectronicCard.recordId }, 95_000);
  }
  const siliconVaspCard = siliconElectronicSearch.cards.find(item => item.sourceId === 'nomad-electronic' && item.recordId === '4L2AFCIuYbEwEw-qWFU-ECNhrw_0');
  if (siliconVaspCard) {
    const card = page.locator(`#result-list .result-card[data-source-id="nomad-electronic"][data-record-id="${siliconVaspCard.recordId}"]`);
    await loadRecord(card, { sourceId: 'nomad-electronic', query: 'Si', kind: 'electronic', recordId: siliconVaspCard.recordId }, 95_000);
  }

  const electronicSearch = await searchSource('nomad-electronic', 'Al2O3', 'electronic');
  const al2o3Card = electronicSearch.cards.find(item => item.sourceId === 'nomad-electronic' && item.recordId === 'Wq4p4eJG7cDP_W5LiW9rjvowkwUA');
  if (al2o3Card) {
    const card = page.locator(`#result-list .result-card[data-source-id="nomad-electronic"][data-record-id="${al2o3Card.recordId}"]`);
    await loadRecord(card, { sourceId: 'nomad-electronic', query: 'Al2O3', kind: 'electronic', recordId: al2o3Card.recordId }, 95_000);
  }
  await Promise.allSettled(pendingResponseObservations);
  diagnosis.ui.state = 'completed';
} catch (error) {
  diagnosis.ui.state = 'completed-with-diagnostic-error';
  diagnosis.ui.diagnosticError = String(error?.message ?? error).slice(0, 500);
} finally {
  diagnosis.state = diagnosis.ui.state;
  await browser.close();
  save();
}

process.stdout.write(`${JSON.stringify({ state: diagnosis.ui.state, sourceSearches: diagnosis.ui.sourceSearches.length, recordLoads: diagnosis.ui.recordLoads.length, providerRequests: diagnosis.ui.requestObservations.length, tlsProbes: diagnosis.tls.length, outputPath }, null, 2)}\n`);
