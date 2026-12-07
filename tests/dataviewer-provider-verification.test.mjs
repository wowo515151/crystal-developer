import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { CONTROLLED_WATER_FIXTURE, CONTROLLED_WATER_SDF, classifySettledProviderSearch, classifySettledProviderStructureLoad,
  controlledLiveOutcome, installControlledProviderFixtures } from '../scripts/dataviewer-provider-fixtures.mjs';

function fakePage() {
  const routes = [];
  return {
    routes,
    context() { return this; },
    async route(pattern, handler) { routes.push({ pattern, handler }); },
    async unroute(pattern, handler) {
      const index = routes.findIndex(item => item.pattern === pattern && item.handler === handler);
      if (index >= 0) routes.splice(index, 1);
    },
  };
}

function fakeRoute(url, method = 'GET') {
  const result = { fulfilled: null, continued: false, aborted: null };
  return { result, request: () => ({ url: () => url, method: () => method }),
    async fulfill(value) { result.fulfilled = value; }, async continue() { result.continued = true; },
    async abort(reason) { result.aborted = reason; } };
}

test('Water fixture is an original fixed three-atom CID 962 fixture with exact endpoint map', () => {
  assert.equal(CONTROLLED_WATER_FIXTURE.fixtureId, 'crystal-developer-original-water-cid962-v1');
  assert.equal(CONTROLLED_WATER_FIXTURE.cid, '962');
  assert.equal(CONTROLLED_WATER_FIXTURE.endpoints.length, 3);
  assert.ok(CONTROLLED_WATER_FIXTURE.endpoints.every(item => item.method === 'GET'));
  assert.match(CONTROLLED_WATER_SDF, /Crystal Developer original fixture; not retrieved from PubChem/u);
  assert.match(CONTROLLED_WATER_SDF, /\n  3  2  /u);
});

test('exact fixture routes answer only declared Water endpoints and fail closed elsewhere', async () => {
  const page = fakePage(); let fixtureId = CONTROLLED_WATER_FIXTURE.fixtureId;
  const installed = await installControlledProviderFixtures(page, { applicationOrigin: 'https://wowo515151.github.io', getFixtureId: () => fixtureId });
  const guard = page.routes.find(item => item.pattern === '**/*').handler;
  for (const endpoint of CONTROLLED_WATER_FIXTURE.endpoints) {
    const exact = fakeRoute(endpoint.url);
    await page.routes.find(item => item.pattern instanceof RegExp && item.pattern.test(endpoint.url)).handler(exact);
    assert.equal(exact.result.fulfilled.status, 200);
    const body = exact.result.fulfilled.body;
    assert.equal(Buffer.byteLength(body, 'utf8'), endpoint.bodyBytes);
    assert.equal(createHash('sha256').update(body, 'utf8').digest('hex'), endpoint.bodySha256);
    if (endpoint.endpoint === 'name-cid') assert.deepEqual(JSON.parse(body), { IdentifierList: { CID: [962] } });
    const wrongMethod = fakeRoute(endpoint.url, 'POST');
    await page.routes.find(item => item.pattern instanceof RegExp && item.pattern.test(endpoint.url)).handler(wrongMethod);
    assert.equal(wrongMethod.result.aborted, 'blockedbyclient');
  }
  const wrongQueryEndpoint = CONTROLLED_WATER_FIXTURE.endpoints[2];
  const wrongQuery = fakeRoute(`${wrongQueryEndpoint.url}&unexpected=1`);
  await guard(wrongQuery);
  assert.equal(wrongQuery.result.aborted, 'blockedbyclient');
  const unknownExternal = fakeRoute('https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/other/cids/JSON');
  await guard(unknownExternal);
  assert.equal(unknownExternal.result.aborted, 'blockedbyclient');
  const ownOrigin = fakeRoute('https://wowo515151.github.io/crystal-developer/assets/app.mjs');
  await guard(ownOrigin);
  assert.equal(ownOrigin.result.continued, true);
  const summary = installed.snapshot();
  assert.equal(summary.matched.length, 3);
  assert.equal(summary.unmatchedExternalCount, 5);
  assert.ok(summary.unmatchedExternal.every(item => item.fixtureId));
  await installed.cleanup();
  assert.equal(page.routes.length, 0);
  fixtureId = null;
});

test('bounded live observation outcomes never turn no-result, outage, timeout, failure or not-run into provider success', () => {
  assert.deepEqual(controlledLiveOutcome({ collectionCompleted: true, observedOutcome: 'loaded' }),
    { observationCompleted: true, outcome: 'loaded', liveRequirementState: 'satisfied' });
  assert.deepEqual(controlledLiveOutcome({ collectionCompleted: true, observedOutcome: 'loaded-partial-metadata' }),
    { observationCompleted: true, outcome: 'loaded-partial-metadata', liveRequirementState: 'failed-not-verified' });
  for (const outcome of ['no-result', 'unavailable', 'timeout', 'network-failed', 'unclassified-failed']) {
    const report = controlledLiveOutcome({ collectionCompleted: true, observedOutcome: outcome });
    assert.equal(report.observationCompleted, true);
    assert.equal(report.liveRequirementState, 'failed-not-verified');
  }
  assert.deepEqual(controlledLiveOutcome({ collectionCompleted: false, observedOutcome: 'not-run' }),
    { observationCompleted: false, outcome: 'not-run', liveRequirementState: 'not-run' });
  assert.deepEqual(controlledLiveOutcome({ collectionCompleted: false, observedOutcome: 'loaded', hardFailure: true }),
    { observationCompleted: false, outcome: 'unclassified-failed', liveRequirementState: 'failed-not-verified', hardFailure: true });
  assert.throws(() => controlledLiveOutcome({ collectionCompleted: true, observedOutcome: 'passed' }), /invalid bounded live observation state/u);
});

test('settled live outcomes distinguish provider timeout, valid empty result, unavailable and malformed evidence', () => {
  const timeoutOutcome = classifySettledProviderSearch({ terminalStatus: 'PubChem request timed out.', nameLookupStatus: null, responseStatuses: [], requestFailureCategories: ['timeout'] });
  assert.equal(timeoutOutcome, 'timeout');
  assert.equal(controlledLiveOutcome({ collectionCompleted: true, observedOutcome: timeoutOutcome }).liveRequirementState, 'failed-not-verified');
  assert.equal(classifySettledProviderSearch({ terminalStatus: 'No exact identity matches. Try a formula or record ID.', nameLookupStatus: 200,
    responseStatuses: [200], requestFailureCategories: [] }), 'no-result');
  assert.equal(classifySettledProviderSearch({ terminalStatus: 'Search failed.', nameLookupStatus: null, responseStatuses: [503], requestFailureCategories: [] }), 'unavailable');
  assert.throws(() => classifySettledProviderSearch({ terminalStatus: 'Search settled.', nameLookupStatus: null, responseStatuses: ['200'], requestFailureCategories: [] }),
    /invalid settled PubChem search evidence/u);
});

test('settled structure-load classification separates retained-scene provider errors from wrong successful identity', () => {
  const prior = { status: 'rendered', selectedSource: 'local-demo', recordId: 'water-demo', atomCount: 3 };
  const retainedFailure = { terminalStatus: 'Load failed. PubChem: record unavailable.', priorState: prior,
    currentState: { ...prior }, alertVisible: true, selectedCardPressed: false, overlayVisible: true,
    structureRequestObserved: true, responseStatuses: [404], requestFailureCategories: [] };
  assert.equal(classifySettledProviderStructureLoad(retainedFailure), 'unavailable');
  assert.equal(classifySettledProviderStructureLoad({ ...retainedFailure, responseStatuses: [], requestFailureCategories: ['timeout'] }), 'timeout');
  assert.equal(classifySettledProviderStructureLoad({ ...retainedFailure, responseStatuses: [], requestFailureCategories: ['network-failed'] }), 'network-failed');
  assert.throws(() => classifySettledProviderStructureLoad({ ...retainedFailure,
    currentState: { ...prior, recordId: 'unexpected-scene' } }), /did not preserve the prior rendered scene/u);
  assert.throws(() => classifySettledProviderStructureLoad({ ...retainedFailure,
    structureRequestObserved: false }), /lacks the expected bounded structure request/u);

  const correctSuccess = { terminalStatus: 'Loaded Water from PubChem.', priorState: prior,
    currentState: { status: 'rendered', selectedSource: 'pubchem', recordId: 962, atomCount: 3 },
    alertVisible: false, selectedCardPressed: true, overlayVisible: false,
    structureRequestObserved: true, responseStatuses: [200], requestFailureCategories: [] };
  assert.equal(classifySettledProviderStructureLoad(correctSuccess), 'loaded');
  assert.throws(() => classifySettledProviderStructureLoad({ ...correctSuccess,
    currentState: { ...correctSuccess.currentState, recordId: 123 } }), /does not match the visible PubChem CID 962 identity/u);
});
