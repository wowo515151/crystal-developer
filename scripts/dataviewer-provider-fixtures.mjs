import { createHash } from 'node:crypto';

export const CONTROLLED_WATER_FIXTURE_ID = 'crystal-developer-original-water-cid962-v1';
export const CONTROLLED_WATER_CID = '962';
export const CONTROLLED_WATER_SDF = `Controlled Water identity fixture\nCrystal Developer original fixture; not retrieved from PubChem\n\n  3  2  0  0  0  0            999 V2000\n    0.0000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0\n    0.9572    0.0000    0.0000 H   0  0  0  0  0  0  0  0  0  0  0  0\n   -0.2390    0.9270    0.0000 H   0  0  0  0  0  0  0  0  0  0  0  0\n  1  2  1  0  0  0  0\n  1  3  1  0  0  0  0\nM  END\n$$$$\n`;

const ORIGIN = 'https://pubchem.ncbi.nlm.nih.gov';
const SEARCH_URL = `${ORIGIN}/rest/pug/compound/name/water/cids/JSON`;
const PROPERTY_URL = `${ORIGIN}/rest/pug/compound/cid/962/property/Title,IUPACName,MolecularFormula/JSON`;
const SDF_URL = `${ORIGIN}/rest/pug/compound/cid/962/SDF?record_type=3d`;
const JSON_HEADERS = Object.freeze({ 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
const SDF_HEADERS = Object.freeze({ 'content-type': 'chemical/x-mdl-sdfile', 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
const MAX_UNMATCHED_EXTERNAL = 40;
const exactUrlPattern = value => new RegExp(`^${value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}$`, 'u');

const fixtureMap = new Map([
  [SEARCH_URL, Object.freeze({ fixtureId: CONTROLLED_WATER_FIXTURE_ID, endpoint: 'name-cid', method: 'GET', status: 200,
    headers: JSON_HEADERS, body: JSON.stringify({ IdentifierList: { CID: [962] } }) })],
  [PROPERTY_URL, Object.freeze({ fixtureId: CONTROLLED_WATER_FIXTURE_ID, endpoint: 'cid962-properties', method: 'GET', status: 200,
    headers: JSON_HEADERS, body: JSON.stringify({ PropertyTable: { Properties: [{ CID: 962, Title: 'Water', IUPACName: 'oxidane', MolecularFormula: 'H2O' }] } }) })],
  [SDF_URL, Object.freeze({ fixtureId: CONTROLLED_WATER_FIXTURE_ID, endpoint: 'cid962-3d-sdf', method: 'GET', status: 200,
    headers: SDF_HEADERS, body: CONTROLLED_WATER_SDF })],
]);

export const CONTROLLED_WATER_FIXTURE = Object.freeze({
  fixtureId: CONTROLLED_WATER_FIXTURE_ID,
  cid: CONTROLLED_WATER_CID,
  sdfBytes: Buffer.byteLength(CONTROLLED_WATER_SDF, 'utf8'),
  sdfSha256: createHash('sha256').update(CONTROLLED_WATER_SDF, 'utf8').digest('hex'),
  endpoints: Object.freeze([...fixtureMap.entries()].map(([url, item]) => {
    const bodyBytes = Buffer.byteLength(item.body, 'utf8');
    return Object.freeze({ method: item.method, url, endpoint: item.endpoint, bodyBytes,
      bodySha256: createHash('sha256').update(item.body, 'utf8').digest('hex') });
  })),
});

export function controlledLiveOutcome({ collectionCompleted, observedOutcome, hardFailure = false }) {
  const allowed = new Set(['loaded', 'loaded-partial-metadata', 'no-result', 'unavailable', 'timeout', 'network-failed', 'unclassified-failed', 'not-run']);
  if (typeof collectionCompleted !== 'boolean' || typeof hardFailure !== 'boolean' || !allowed.has(observedOutcome)) throw new TypeError('invalid bounded live observation state');
  if (hardFailure) return Object.freeze({ observationCompleted: false, outcome: 'unclassified-failed', liveRequirementState: 'failed-not-verified', hardFailure: true });
  const success = collectionCompleted && observedOutcome === 'loaded';
  return Object.freeze({ observationCompleted: collectionCompleted, outcome: observedOutcome,
    liveRequirementState: success ? 'satisfied' : observedOutcome === 'not-run' ? 'not-run' : 'failed-not-verified' });
}

export function classifySettledProviderSearch({ terminalStatus, nameLookupStatus, responseStatuses, requestFailureCategories }) {
  if (typeof terminalStatus !== 'string' || !Array.isArray(responseStatuses) || !Array.isArray(requestFailureCategories)
    || (nameLookupStatus !== null && (!Number.isInteger(nameLookupStatus) || nameLookupStatus < 100 || nameLookupStatus > 599))
    || !responseStatuses.every(status => Number.isInteger(status) && status >= 100 && status <= 599)
    || !requestFailureCategories.every(category => ['timeout', 'aborted', 'network-failed'].includes(category))) {
    throw new TypeError('invalid settled PubChem search evidence');
  }
  if (/No exact identity matches/iu.test(terminalStatus) && nameLookupStatus === 200) return 'no-result';
  if (responseStatuses.some(status => status >= 500)) return 'unavailable';
  if (requestFailureCategories.includes('timeout')) return 'timeout';
  if (requestFailureCategories.length) return 'network-failed';
  return 'unclassified-failed';
}

export function classifySettledProviderStructureLoad({ terminalStatus, priorState, currentState, alertVisible,
  selectedCardPressed, overlayVisible, structureRequestObserved, responseStatuses, requestFailureCategories }) {
  if (typeof terminalStatus !== 'string' || !priorState || typeof priorState !== 'object' || !currentState
    || typeof currentState !== 'object' || typeof alertVisible !== 'boolean' || typeof selectedCardPressed !== 'boolean'
    || typeof overlayVisible !== 'boolean' || typeof structureRequestObserved !== 'boolean'
    || !Array.isArray(responseStatuses) || !responseStatuses.every(status => Number.isInteger(status) && status >= 100 && status <= 599)
    || !Array.isArray(requestFailureCategories)
    || !requestFailureCategories.every(category => ['timeout', 'aborted', 'network-failed'].includes(category))) {
    throw new TypeError('invalid settled PubChem structure-load evidence');
  }
  if (/^Load failed\./u.test(terminalStatus)) {
    const retainedSameScene = priorState.status === 'rendered' && currentState.status === 'rendered'
      && Object.is(priorState.selectedSource ?? null, currentState.selectedSource ?? null)
      && Object.is(priorState.recordId ?? null, currentState.recordId ?? null)
      && Object.is(priorState.atomCount ?? null, currentState.atomCount ?? null);
    if (!alertVisible || selectedCardPressed || !overlayVisible || !retainedSameScene) {
      throw new Error('provider load error did not preserve the prior rendered scene and visible unselected-card failure');
    }
    if (!structureRequestObserved) throw new Error('provider load error lacks the expected bounded structure request');
    if (requestFailureCategories.includes('timeout')) return 'timeout';
    if (requestFailureCategories.includes('network-failed')) return 'network-failed';
    if (responseStatuses.some(status => status >= 400)) return 'unavailable';
    throw new Error('visible provider load failure has no bounded provider failure evidence');
  }
  if (/^Loaded /u.test(terminalStatus)) {
    if (alertVisible || !selectedCardPressed || overlayVisible || currentState.status !== 'rendered'
      || currentState.selectedSource !== 'pubchem' || String(currentState.recordId) !== '962' || currentState.atomCount !== 3
      || !structureRequestObserved || !responseStatuses.includes(200)) {
      throw new Error('successful provider load does not match the visible PubChem CID 962 identity and structure response');
    }
    return 'loaded';
  }
  throw new Error('provider structure load did not reach a recognized settled UI state');
}

export async function installControlledProviderFixtures(page, { applicationOrigin, getFixtureId = () => null } = {}) {
  const routeScope = typeof page.context === 'function' ? page.context() : page;
  const appOrigin = new URL(applicationOrigin).origin;
  const matched = [];
  const unmatchedExternal = [];
  let unmatchedExternalCount = 0;
  let cleaned = false;
  const fixtureRoutes = [];
  const unexpectedGuard = async route => {
    const request = route.request();
    let url;
    try { url = new URL(request.url()); } catch { await route.abort('blockedbyclient'); return; }
    if (url.origin === appOrigin) { await route.continue(); return; }
    unmatchedExternalCount++;
    if (unmatchedExternal.length < MAX_UNMATCHED_EXTERNAL) unmatchedExternal.push({
      method: request.method(), host: url.host, path: url.pathname.slice(0, 180),
      fixtureId: String(getFixtureId() || '').slice(0, 64) || null,
    });
    await route.abort('blockedbyclient');
  };
  await routeScope.route('**/*', unexpectedGuard);
  for (const [url, fixture] of fixtureMap) {
    const pattern = exactUrlPattern(url);
    const handler = async route => {
      const request = route.request();
      if (request.method() !== fixture.method || request.url() !== url) {
        unmatchedExternalCount++;
        if (unmatchedExternal.length < MAX_UNMATCHED_EXTERNAL) {
          try { const parsed = new URL(request.url()); unmatchedExternal.push({ method: request.method(), host: parsed.host,
            path: parsed.pathname.slice(0, 180), fixtureId: 'controlled-water-exact-match-failed' }); } catch { /* safe bounded diagnostic only */ }
        }
        await route.abort('blockedbyclient');
        return;
      }
      matched.push({ fixtureId: fixture.fixtureId, endpoint: fixture.endpoint, method: fixture.method });
      await route.fulfill({ status: fixture.status, headers: fixture.headers, body: fixture.body });
    };
    await routeScope.route(pattern, handler);
    fixtureRoutes.push([pattern, handler]);
  }
  return Object.freeze({
    snapshot() { return { fixture: CONTROLLED_WATER_FIXTURE, matched: matched.slice(0, 12), unmatchedExternal: unmatchedExternal.slice(0, MAX_UNMATCHED_EXTERNAL),
      unmatchedExternalCount, unmatchedExternalOverflow: Math.max(0, unmatchedExternalCount - MAX_UNMATCHED_EXTERNAL) }; },
    async cleanup() {
      if (cleaned) return;
      cleaned = true;
      for (const [url, handler] of fixtureRoutes) await routeScope.unroute(url, handler);
      await routeScope.unroute('**/*', unexpectedGuard);
    },
  });
}
