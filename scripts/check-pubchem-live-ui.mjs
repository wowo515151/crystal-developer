import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { classifySettledProviderSearch, classifySettledProviderStructureLoad, controlledLiveOutcome } from './dataviewer-provider-fixtures.mjs';

assertHostedEnvironment();
const baseUrl = process.env.PAGES_URL;
const expectedCommit = process.env.EXPECTED_SOURCE_COMMIT;
const expectedReleaseSha = process.env.EXPECTED_SITE_RELEASE_SHA256;
const expectedRepository = process.env.GITHUB_REPOSITORY;
const expectedRef = process.env.GITHUB_REF;
const expectedRunId = process.env.GITHUB_RUN_ID;
const expectedAttempt = process.env.GITHUB_RUN_ATTEMPT;
const expectedDefaultBranch = process.env.GITHUB_DEFAULT_BRANCH;
assert.equal(expectedRepository, 'wowo515151/crystal-developer', 'live probe is pinned to the project repository');
assert.equal(expectedRef, `refs/heads/${expectedDefaultBranch}`, 'live probe only runs from the current default branch');
assert.match(expectedCommit || '', /^[a-f0-9]{40}$/iu, 'live probe requires the exact workflow commit');
assert.match(expectedRunId || '', /^\d{1,20}$/u, 'live probe requires the current run ID');
assert.match(expectedAttempt || '', /^\d{1,6}$/u, 'live probe requires the current run attempt');
assert.match(expectedReleaseSha || '', /^[a-f0-9]{64}$/iu, 'live probe requires the tested release digest');
const publishedUrl = 'https://wowo515151.github.io/crystal-developer/';
const publishedDataViewerUrl = new URL('dataviewer/', publishedUrl).href;
assert.equal(baseUrl, publishedUrl, 'live observation must use the exact published Pages URL');
const browserChannel = process.env.BROWSER_CHANNEL;
assert.equal(browserChannel, 'chrome', 'live probe uses only preinstalled Google Chrome');
const runnerImageVersion = process.env.ImageVersion || process.env.RUNNER_IMAGE_VERSION || null;
const reviewedChromeImages = new Map([
  ['20261122.23.1', '158.0.8127.36'], ['20261129.29.1', '158.0.8127.88'],
]);
const imageAliases = new Map([['20261122.23', '20261122.23.1'], ['20261129.29', '20261129.29.1']]);
const normalizedImage = imageAliases.get(runnerImageVersion) ?? runnerImageVersion;
if (runnerImageVersion) assert.ok(reviewedChromeImages.has(normalizedImage), 'hosted runner image must remain in the reviewed Chrome allowlist');

const { chromium } = await import('playwright');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const reportPath = path.resolve('dataviewer-evidence/pubchem-live.json');
const startedAt = new Date().toISOString();
const maxDurationMs = 60_000, maxProviderGets = 4;
const providerRequests = [], providerResponses = [], requestFailures = [], pageErrorNames = [];
const requestCounts = new Map();
let browser, context, page, outcome = 'not-run', collectionCompleted = false, hardError = null;
let terminalStatus = '', identity = null, render = null, retainedScene = null, structureLoadOutcome = 'not-attempted';
let metadataValidation = null, optionalMetadata = 'not-observed';
let startedMs = Date.now();
let observationStage = 'release-metadata-binding', providerSearchAttempted = false, providerSearchSettled = false;
class LiveObservationDeadlineError extends Error {
  constructor() { super('bounded live observation time budget exceeded'); this.name = 'LiveObservationDeadlineError'; }
}
const safeText = value => String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, 500);
const elapsed = () => startedMs == null ? 0 : Math.max(0, Date.now() - startedMs);
const remaining = () => Math.max(0, maxDurationMs - elapsed());
const boundedTimeout = (maximumMs = maxDurationMs) => {
  const timeout = Math.min(maximumMs, remaining());
  if (timeout <= 0) throw new LiveObservationDeadlineError();
  return timeout;
};
async function withinObservationBudget(operation) {
  const timeout = boundedTimeout();
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(operation),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new LiveObservationDeadlineError()), timeout); }),
    ]);
  } finally { clearTimeout(timer); }
}
const keyOf = url => `${url.pathname}${url.search}`;
const allowedProviderRequest = (request, url) => {
  if (request.method() !== 'GET' || url.origin !== 'https://pubchem.ncbi.nlm.nih.gov' || url.username || url.password || url.hash) return false;
  const key = keyOf(url);
  return key === '/rest/pug/compound/name/water/cids/JSON'
    || key === '/rest/pug/compound/cid/962/property/Title,IUPACName,MolecularFormula/JSON'
    || key === '/rest/pug/compound/cid/962/SDF?record_type=3d'
    || key === '/rest/pug/compound/cid/962/SDF?record_type=2d';
};
const addSafeDiagnostic = (list, item) => { if (list.length < 24) list.push(item); };
function save() {
  const requirement = controlledLiveOutcome({ collectionCompleted, observedOutcome: outcome, hardFailure: Boolean(hardError) });
  const report = { schema: 1, verificationScope: 'published-unmocked-pubchem-water-v1', state: hardError ? 'failed' : 'observation-complete',
    source: { repository: expectedRepository, commit: expectedCommit, ref: expectedRef, runId: expectedRunId, runAttempt: expectedAttempt,
      url: publishedUrl, dataViewerUrl: publishedDataViewerUrl, source: 'pubchem', query: 'water', kind: 'structures', expectedCID: '962' },
    startedAt, finishedAt: new Date().toISOString(), observationCompleted: requirement.observationCompleted,
    liveRequirementState: requirement.liveRequirementState, outcome: requirement.outcome, unmocked: true,
    observationProgress: { stage: observationStage, providerSearchAttempted, providerSearchSettled },
    requestBudget: { maximumProviderGETs: maxProviderGets, observedProviderGETs: providerRequests.length,
      maximumMilliseconds: maxDurationMs, elapsedMilliseconds: elapsed(), retries: 0 },
    providerRequests: providerRequests.slice(0, maxProviderGets), providerResponses: providerResponses.slice(0, 24),
    requestFailures: requestFailures.slice(0, 24), terminalStatus: safeText(terminalStatus), identity, render, retainedScene, structureLoadOutcome,
    optionalPropertyMetadata: optionalMetadata, metadataValidation,
    unexpectedExternalRequestCount: page?.__unexpectedExternalCount ?? 0,
    unknownCause: !hardError && ['timeout', 'unavailable', 'network-failed', 'unclassified-failed'].includes(outcome),
    pageErrorCount: pageErrorNames.length, pageErrorNames: pageErrorNames.slice(0, 8),
    hardError: hardError ? { name: ['AssertionError', 'TypeError', 'TimeoutError'].includes(hardError.name) ? hardError.name : 'Error',
      category: 'probe-binding-application-or-safety-check-failed' } : null,
    limitation: 'A complete unavailable/no-result record is not a successful live requirement. This observation does not diagnose provider, transport, network, or CORS cause unless the bounded response evidence directly identifies a status.' };
  mkdirSync(path.dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', { encoding: 'utf8', flag: 'w' });
}

try {
  const releaseUrl = new URL('site-release.json', publishedUrl);
  const releaseResponse = await fetch(releaseUrl, { method: 'GET', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15_000) });
  assert.equal(releaseResponse.url, releaseUrl.href, 'release metadata must not redirect');
  assert.equal(releaseResponse.status, 200, 'published release metadata must be available');
  const declaredLength = Number(releaseResponse.headers.get('content-length') || 0);
  assert.ok(!declaredLength || declaredLength <= 2 * 1024 * 1024, 'release metadata exceeds the bounded response size');
  const releaseReader = releaseResponse.body?.getReader();
  assert.ok(releaseReader, 'release metadata response must be stream-readable');
  const releaseChunks = []; let releaseLength = 0;
  for (;;) {
    const { value, done } = await releaseReader.read();
    if (done) break;
    releaseLength += value.byteLength;
    if (releaseLength > 2 * 1024 * 1024) { await releaseReader.cancel(); throw new Error('release metadata exceeds the bounded response size'); }
    releaseChunks.push(Buffer.from(value));
  }
  const releaseBytes = Buffer.concat(releaseChunks, releaseLength);
  assert.ok(releaseBytes.length > 0, 'release metadata response must not be empty');
  assert.equal(sha256(releaseBytes), expectedReleaseSha, 'published release metadata differs from the tested artifact');
  const release = JSON.parse(releaseBytes.toString('utf8'));
  assert.equal(release.schema, 1);
  assert.equal(release.source?.repository, expectedRepository);
  assert.equal(release.source?.commit, expectedCommit);
  assert.equal(release.source?.ref, expectedRef);
  assert.equal(String(release.source?.workflowRunId), expectedRunId);
  assert.equal(String(release.source?.workflowRunAttempt), expectedAttempt);
  identity = { releaseSha256: expectedReleaseSha, repository: expectedRepository, commit: expectedCommit,
    ref: expectedRef, runId: expectedRunId, runAttempt: expectedAttempt };

  browser = await withinObservationBudget(() => chromium.launch({ channel: browserChannel, headless: true, timeout: boundedTimeout() }));
  const browserVersion = browser.version();
  if (normalizedImage) assert.equal(browserVersion, reviewedChromeImages.get(normalizedImage), 'Chrome version must match the reviewed runner image');
  context = await withinObservationBudget(() => browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 }));
  page = await withinObservationBudget(() => context.newPage());
  page.on('pageerror', error => { if (pageErrorNames.length < 8) pageErrorNames.push(['TypeError', 'RangeError', 'ReferenceError', 'SyntaxError'].includes(error?.name) ? error.name : 'Error'); });
  await withinObservationBudget(() => page.route('**/*', async route => {
    const request = route.request();
    let url;
    try { url = new URL(request.url()); } catch { hardError ??= new Error('invalid browser request URL'); await route.abort('blockedbyclient'); return; }
    if (url.origin === new URL(publishedUrl).origin && url.pathname.startsWith('/crystal-developer/')) { await route.continue(); return; }
    if (!allowedProviderRequest(request, url) || request.redirectedFrom()) {
      hardError ??= new Error('unexpected external request or redirect in the published Water observation');
      page.__unexpectedExternalCount = (page.__unexpectedExternalCount || 0) + 1;
      await route.abort('blockedbyclient'); return;
    }
    const key = keyOf(url), count = requestCounts.get(key) ?? 0;
    if (count > 0 || providerRequests.length >= maxProviderGets || elapsed() >= maxDurationMs) {
      hardError ??= new Error('duplicate provider request or bounded live observation budget exceeded');
      await route.abort('blockedbyclient'); return;
    }
    if (key === '/rest/pug/compound/cid/962/SDF?record_type=2d'
      && !providerResponses.some(item => item.path === '/rest/pug/compound/cid/962/SDF'
        && item.query === 'record_type=3d' && item.status === 404)) {
      hardError ??= new Error('2D fallback is allowed only after the same CID 3D endpoint returns 404');
      await route.abort('blockedbyclient'); return;
    }
    requestCounts.set(key, count + 1);
    providerRequests.push({ method: request.method(), host: url.host, path: url.pathname, query: url.search.slice(1), elapsedMilliseconds: elapsed() });
    await route.continue();
  }));
  page.on('response', response => {
    try {
      const url = new URL(response.url());
      if (url.origin === 'https://pubchem.ncbi.nlm.nih.gov') addSafeDiagnostic(providerResponses,
        { method: response.request().method(), host: url.host, path: url.pathname, query: url.search.slice(1), status: response.status(), elapsedMilliseconds: elapsed() });
    } catch { /* response URLs are diagnostic metadata only */ }
  });
  page.on('requestfailed', request => {
    try {
      const url = new URL(request.url());
      if (url.origin === 'https://pubchem.ncbi.nlm.nih.gov') {
        const failureText = String(request.failure()?.errorText || '');
        const failureCategory = /TIMEOUT|timed out/iu.test(failureText) ? 'timeout'
          : /ABORT|aborted/iu.test(failureText) ? 'aborted' : 'network-failed';
        addSafeDiagnostic(requestFailures, { method: request.method(), host: url.host, path: url.pathname,
          query: url.search.slice(1), failureCategory, elapsedMilliseconds: elapsed() });
      }
    } catch { /* request URLs are diagnostic metadata only */ }
  });
  observationStage = 'published-portal-navigation';
  await withinObservationBudget(() => page.goto(publishedUrl, { waitUntil: 'domcontentloaded', timeout: boundedTimeout(30_000) }));
  await withinObservationBudget(() => page.getByRole('link', { name: /open dataviewer/i }).click({ timeout: boundedTimeout() }));
  await withinObservationBudget(() => page.waitForURL(url => {
    try { const current = new URL(url); return current.origin === new URL(publishedUrl).origin && current.href === publishedDataViewerUrl; }
    catch { return false; }
  }, { timeout: boundedTimeout() }));
  assert.equal(page.url(), publishedDataViewerUrl, 'live probe must enter the published DataViewer through the visible portal link');
  observationStage = 'published-dataviewer-source-controls';
  await withinObservationBudget(() => page.locator('#source-list [data-source-id="pubchem"]').waitFor({ state: 'visible', timeout: boundedTimeout(20_000) }));
  await withinObservationBudget(() => page.locator('#data-kind').selectOption('structures', { timeout: boundedTimeout() }));
  const sourceRow = page.locator('#source-list [data-source-id="pubchem"]');
  if (await withinObservationBudget(() => sourceRow.getAttribute('aria-pressed', { timeout: boundedTimeout() })) !== 'true') {
    await withinObservationBudget(() => sourceRow.click({ timeout: boundedTimeout() }));
  }
  await withinObservationBudget(() => page.locator('#query').fill('water', { timeout: boundedTimeout() }));
  observationStage = 'provider-search';
  providerSearchAttempted = true;
  await withinObservationBudget(() => page.locator('#search-form button[type="submit"]').click({ timeout: boundedTimeout() }));
  await withinObservationBudget(() => page.waitForFunction(() => document.querySelector('#search-status')?.textContent !== 'Searching available sources…'
    && document.querySelector('#cancel-search')?.hidden === true, null, { timeout: boundedTimeout() }));
  providerSearchSettled = true;
  observationStage = 'provider-search-settled';
  terminalStatus = await withinObservationBudget(() => page.locator('#search-status').textContent());
  const cards = page.locator('#result-list .result-card[data-source-id="pubchem"]');
  const cardCount = await withinObservationBudget(() => cards.count());
  if (cardCount === 0) {
    assert.ok(providerRequests.some(item => item.path === '/rest/pug/compound/name/water/cids/JSON'),
      'a completed live search must record its one unmocked PubChem name request');
    const responseStatuses = providerResponses.map(item => item.status);
    const nameLookupStatus = providerResponses.find(item => item.path === '/rest/pug/compound/name/water/cids/JSON')?.status ?? null;
    outcome = classifySettledProviderSearch({ terminalStatus, nameLookupStatus, responseStatuses,
      requestFailureCategories: requestFailures.map(item => item.failureCategory) });
    collectionCompleted = providerSearchSettled;
  } else {
    assert.ok(providerRequests.some(item => item.path === '/rest/pug/compound/name/water/cids/JSON'),
      'visible live CID 962 must be bound to the observed PubChem Water name request');
    assert.ok(providerResponses.some(item => item.path === '/rest/pug/compound/name/water/cids/JSON' && item.status === 200),
      'visible live CID 962 must follow a successful PubChem name response');
    const card = cards.first();
    const recordId = await withinObservationBudget(() => card.getAttribute('data-record-id'));
    const sourceId = await withinObservationBudget(() => card.getAttribute('data-source-id'));
    assert.equal(sourceId, 'pubchem', 'observed card must identify PubChem');
    assert.equal(recordId, '962', 'observed Water name result must be CID 962');
    identity = { ...(identity || {}), sourceId, recordId, cardCount };
    const propertyFailed = requestFailures.some(item => item.path.endsWith('/property/Title,IUPACName,MolecularFormula/JSON'))
      || providerResponses.some(item => item.path.endsWith('/property/Title,IUPACName,MolecularFormula/JSON') && item.status >= 400);
    const propertyObserved = providerResponses.some(item => item.path.endsWith('/property/Title,IUPACName,MolecularFormula/JSON') && item.status === 200);
    optionalMetadata = propertyFailed ? 'partial-or-unavailable' : propertyObserved ? 'response-200-awaiting-visible-validation' : 'not-observed';
    const cardMetaCount = await withinObservationBudget(() => card.locator('.result-meta').count());
    const cardMetaText = cardMetaCount ? safeText(await withinObservationBudget(() => card.locator('.result-meta').innerText())) : '';
    const cardFormulaVisible = /(?:^|[·\s])(?:H2O|H₂O)(?:$|[·\s])/u.test(cardMetaText);
    if (remaining() <= 0) throw new LiveObservationDeadlineError();
    else {
      const priorState = await withinObservationBudget(() => page.evaluate(() => window.__dataViewer?.getState?.() || null));
      assert.ok(priorState?.status === 'rendered' && Number.isSafeInteger(priorState.atomCount) && priorState.atomCount > 0,
        'the live structure-load observation requires an identified prior rendered scene');
      const priorScene = { status: priorState.status, selectedSource: priorState.selectedSource ?? null,
        recordId: priorState.recordId ?? null, atomCount: priorState.atomCount };
      observationStage = 'provider-cid962-load';
      await withinObservationBudget(() => card.click({ timeout: boundedTimeout() }));
      await withinObservationBudget(() => page.waitForFunction(() => {
        const state = window.__dataViewer?.getState?.();
        const status = document.querySelector('#search-status')?.textContent?.trim() || '';
        return typeof state?.status === 'string' && state.status !== 'loading'
          && document.querySelector('#cancel-search')?.hidden === true
          && (/^Load failed\./u.test(status) || /^Loaded /u.test(status) || /^Structure loaded;/u.test(status));
      }, null, { timeout: boundedTimeout() }));
      observationStage = 'provider-cid962-load-settled';
      const state = await withinObservationBudget(() => page.evaluate(() => window.__dataViewer?.getState?.() || null));
      terminalStatus = await withinObservationBudget(() => page.locator('#search-status').textContent());
      const failureAlertVisible = await withinObservationBudget(() => page.locator('#viewer-overlay [role="alert"]').isVisible());
      const selectedCardPressed = await withinObservationBudget(() => card.getAttribute('aria-pressed')) === 'true';
      const overlayVisible = await withinObservationBudget(() => page.locator('#viewer-overlay').isVisible());
      const structurePath = '/rest/pug/compound/cid/962/SDF';
      const structureRequestObserved = providerRequests.some(item => item.path === structurePath);
      const structureResponseStatuses = providerResponses.filter(item => item.path === structurePath).map(item => item.status);
      const structureFailureCategories = requestFailures.filter(item => item.path === structurePath).map(item => item.failureCategory);
      structureLoadOutcome = classifySettledProviderStructureLoad({ terminalStatus, priorState: priorScene, currentState: state,
        alertVisible: failureAlertVisible, selectedCardPressed, overlayVisible, structureRequestObserved,
        responseStatuses: structureResponseStatuses, requestFailureCategories: structureFailureCategories });
      if (structureLoadOutcome === 'loaded') {
        const detailFormulaRowVisible = await withinObservationBudget(() => page.locator('#detail-formula-row').isVisible());
        const detailFormula = detailFormulaRowVisible
          ? safeText(await withinObservationBudget(() => page.locator('#detail-formula').innerText())) : '';
        const visibleFormulaMatchesWater = detailFormula.replaceAll('₂', '2') === 'H2O';
        const metadataComplete = propertyObserved && !propertyFailed && cardFormulaVisible
          && detailFormulaRowVisible && visibleFormulaMatchesWater;
        optionalMetadata = metadataComplete ? 'valid-visible-water-formula' : 'partial-or-unavailable';
        metadataValidation = { propertyResponseObserved: propertyObserved, propertyResponseFailed: propertyFailed,
          cardFormulaVisible, detailFormulaVisible: detailFormulaRowVisible, visibleFormulaMatchesWater };
        render = { sourceId: state.selectedSource, recordId: String(state.recordId), atomCount: state.atomCount,
          geometryType: safeText(state.geometryType ?? state.metadata?.geometryType ?? '') || null, status: state.status };
        outcome = optionalMetadata === 'valid-visible-water-formula' ? 'loaded' : 'loaded-partial-metadata';
      } else {
        outcome = structureLoadOutcome;
        retainedScene = { before: priorScene, after: { status: state.status, selectedSource: state.selectedSource ?? null,
          recordId: state.recordId ?? null, atomCount: state.atomCount }, requestedCardPressed: selectedCardPressed,
          visibleFailureAlert: failureAlertVisible, visibleOverlay: overlayVisible };
      }
      collectionCompleted = observationStage === 'provider-cid962-load-settled';
    }
  }
  assert.deepEqual(pageErrorNames, [], 'live observation must not conceal uncaught application exceptions');
  if (hardError) throw hardError;
} catch (error) {
  hardError = error;
  outcome = 'unclassified-failed';
  collectionCompleted = false;
  try { save(); } catch { /* if evidence cannot be retained, preserve the hard failure */ }
  throw error;
} finally {
  try { save(); } catch (error) { hardError ??= error; }
  if (context) await context.close();
  if (browser) await browser.close();
}
if (hardError) process.exitCode = 1;
