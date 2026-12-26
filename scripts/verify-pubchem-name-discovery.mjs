import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { search as searchPubChem } from '../dataviewer/clients/pubchem.mjs';

const origin = 'https://pubchem.ncbi.nlm.nih.gov';
const profilePath = 'solver-pipeline/hosted-pubchem-name-discovery/profile.json';
const fixturePath = 'tests/fixtures/molecular-selection-cohorts.json';
const cidPattern = /^[1-9]\d{0,9}$/u;
const probePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

function requireValue(value, code) {
  if (!value) throw Object.assign(new Error(code), { code });
}

function safeErrorCode(error, call) {
  if (call?.code) return call.code;
  if (typeof error?.code === 'string' && /^[a-z0-9-]{1,64}$/u.test(error.code)) return error.code;
  const kind = typeof error?.kind === 'string' ? error.kind : '';
  if (kind === 'rate-limit') return 'rate-limit';
  if (['timeout', 'aborted'].includes(kind)) return 'request-timeout';
  if (kind === 'not-found') return 'not-found';
  if (kind === 'invalid-response' || kind === 'response-too-large') return 'invalid-response';
  if (kind === 'network') return 'network-error';
  return 'provider-error';
}

function responseCode(response, kind) {
  const status = Number(response.status);
  const throttling = response.headers?.get?.('x-throttling-control') ?? '';
  if (status === 429 || (status === 503 && /request\s+(?:count|time)\s+status:\s*black/iu.test(throttling))) return 'rate-limit';
  if (status === 404 && kind === 'name') return 'not-found';
  if (response.ok) return null;
  return `http-${status}`;
}

function makeRequestPolicy(query, fetchImpl, calls) {
  const expectedNameUrl = `${origin}/rest/pug/compound/name/${encodeURIComponent(query)}/cids/JSON`;
  return async (url, init = {}) => {
    const address = typeof url === 'string' ? url : url?.url;
    const parsed = (() => { try { return new URL(address); } catch { return null; } })();
    const kind = calls.length === 0 ? 'name' : 'properties';
    requireValue(calls.length < 2 && parsed && parsed.protocol === 'https:' && parsed.host === 'pubchem.ncbi.nlm.nih.gov' &&
      parsed.origin === origin && !parsed.username && !parsed.password && !parsed.search && !parsed.hash &&
      init.method === undefined && init.body === undefined && init.redirect === 'error' && init.credentials === 'omit' &&
      init.signal instanceof AbortSignal, 'request-policy');
    if (kind === 'name') {
      requireValue(parsed.href === expectedNameUrl, 'request-policy');
    } else {
      const match = /^\/rest\/pug\/compound\/cid\/([1-9]\d{0,9}(?:,[1-9]\d{0,9}){0,49})\/property\/Title,IUPACName,MolecularFormula\/JSON$/u.exec(parsed.pathname);
      requireValue(match, 'request-policy');
      calls[0].candidatePropertyRequest = true;
    }
    const call = { kind, status: null, code: null };
    calls.push(call);
    let response;
    try { response = await fetchImpl(parsed.href, init); }
    catch {
      call.code = init.signal.aborted ? 'request-timeout' : 'network-error';
      throw Object.assign(new Error(call.code), { code: call.code });
    }
    call.status = Number(response.status);
    call.code = responseCode(response, kind);
    return response;
  };
}

function cleanCandidateResults(results) {
  requireValue(Array.isArray(results) && results.length <= 20, 'invalid-response');
  return results.map((result) => {
    const id = String(result?.id ?? '');
    requireValue(cidPattern.test(id) && result?.source === 'pubchem' && result?.metadata?.cid === id, 'invalid-response');
    const metadata = result.metadata;
    const propertyFields = ['title', 'iupacName', 'formula'].filter((key) => typeof metadata[key] === 'string' && metadata[key].length > 0).length;
    return { cid: id, propertyFields };
  });
}

/** Query-only discovery. The callback supplies no auto-selection or chemistry assertion. */
export async function discoverPubChemNameQueries(queries, { fetchImpl = globalThis.fetch, searchImpl = searchPubChem, signal } = {}) {
  requireValue(Array.isArray(queries) && queries.length >= 1 && queries.length <= 16, 'cohort-size');
  requireValue(Array.from({ length: queries.length }, (_, index) => Object.hasOwn(queries, index) &&
    typeof queries[index]?.text === 'string' && queries[index].text.trim().length > 0).every(Boolean), 'query-input');
  const rows = [], firstPositionByCid = new Map();
  let halted = false, haltCode = null;
  for (const [index, item] of queries.entries()) {
    if (halted) {
      rows.push({ position: index + 1, outcome: 'skipped', candidateCids: [], candidateCount: 0,
        propertyMetadataCount: 0, duplicateCandidateCount: 0, errorCode: `after-${haltCode}` });
      continue;
    }
    const calls = [];
    const guardedFetch = makeRequestPolicy(item.text.trim(), fetchImpl, calls);
    let results;
    try {
      results = await searchImpl({ text: item.text, intent: 'name' }, { fetchImpl: guardedFetch, signal });
    } catch (error) {
      const code = safeErrorCode(error, calls.at(-1));
      if (code === 'not-found' && calls[0]?.kind === 'name') {
        rows.push({ position: index + 1, outcome: 'absent', candidateCids: [], candidateCount: 0,
          propertyMetadataCount: 0, duplicateCandidateCount: 0, errorCode: 'not-found' });
        continue;
      }
      rows.push({ position: index + 1, outcome: 'failed', candidateCids: [], candidateCount: 0,
        propertyMetadataCount: 0, duplicateCandidateCount: 0, errorCode: code });
      halted = true; haltCode = code;
      continue;
    }
    const failedCall = calls.find((call) => call.code);
    if (failedCall) {
      const code = failedCall.code;
      if (code === 'not-found' && failedCall.kind === 'name') {
        rows.push({ position: index + 1, outcome: 'absent', candidateCids: [], candidateCount: 0,
          propertyMetadataCount: 0, duplicateCandidateCount: 0, errorCode: 'not-found' });
        continue;
      }
      rows.push({ position: index + 1, outcome: 'failed', candidateCids: [], candidateCount: 0,
        propertyMetadataCount: 0, duplicateCandidateCount: 0, errorCode: code });
      halted = true; haltCode = code;
      continue;
    }
    let candidates;
    try { candidates = cleanCandidateResults(results); }
    catch {
      rows.push({ position: index + 1, outcome: 'failed', candidateCids: [], candidateCount: 0,
        propertyMetadataCount: 0, duplicateCandidateCount: 0, errorCode: 'invalid-response' });
      halted = true; haltCode = 'invalid-response';
      continue;
    }
    const candidateCids = candidates.map((candidate) => candidate.cid);
    const duplicateCandidateCount = candidateCids.filter((cid) => firstPositionByCid.has(cid)).length;
    let outcome = candidateCids.length === 0 ? 'absent' : candidateCids.length > 1 ? 'ambiguous' : 'single-candidate';
    const duplicateOf = candidateCids.length === 1 ? firstPositionByCid.get(candidateCids[0]) : undefined;
    if (duplicateOf !== undefined) outcome = 'duplicate-candidate';
    for (const cid of candidateCids) if (!firstPositionByCid.has(cid)) firstPositionByCid.set(cid, index + 1);
    rows.push({ position: index + 1, outcome, candidateCids, candidateCount: candidateCids.length,
      propertyMetadataCount: candidates.filter((candidate) => candidate.propertyFields > 0).length,
      duplicateCandidateCount, ...(duplicateOf === undefined ? {} : { duplicateOf }) });
  }
  return summarizeRows(rows);
}

function summarizeRows(rows) {
  const outcomes = ['single-candidate', 'ambiguous', 'absent', 'duplicate-candidate', 'failed', 'skipped'];
  const counts = Object.fromEntries(outcomes.map((outcome) => [outcome, rows.filter((row) => row.outcome === outcome).length]));
  requireValue(Object.values(counts).reduce((sum, count) => sum + count, 0) === rows.length, 'outcome-partition');
  return { requested: rows.length, counts, rows };
}

function requireHostedIdentity() {
  const expected = process.env.EXPECTED_SHA ?? '';
  const probe = process.env.PROBE_ID ?? '';
  requireValue(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' && process.env.GITHUB_REF === 'refs/heads/main' &&
    process.env.GITHUB_RUN_ATTEMPT === '1' && /^[0-9a-f]{40}$/u.test(expected) && process.env.GITHUB_SHA === expected &&
    probePattern.test(probe) && process.versions.node === '24.22.3' && process.env.ImageVersion === '20261129.29.1', 'host-identity');
}

function validateProfile(profile) {
  requireValue(profile?.version === 1 && profile.scope === 'pubchem-name-discovery-query-only' &&
    Array.isArray(profile.files) && profile.files.length === 9 && Array.isArray(profile.assets) && profile.assets.length === 0,
  'profile-shape');
  for (const item of profile.files) {
    const bytes = readFileSync(item.path);
    const hash = createHash('sha256').update(bytes).digest('hex');
    requireValue(hash === item.sha256 && bytes.length === item.bytes, 'source-pin');
  }
}

async function main() {
  requireHostedIdentity();
  const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
  validateProfile(profile);
  const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
  const discovery = fixture.queryGroups?.find((group) => group.id === 'discovery');
  requireValue(discovery?.role === 'predeclared-unverified-search-queries' && discovery.queries.length === 16, 'discovery-scope');
  const deadline = AbortSignal.timeout(60_000);
  const report = await discoverPubChemNameQueries(discovery.queries, { signal: deadline });
  requireValue(report.requested === 16 && report.rows.length === 16, 'denominator');
  console.log(JSON.stringify({ deadlineExceeded: deadline.aborted, report }));
  if (deadline.aborted || report.counts.failed > 0 || report.counts.skipped > 0) process.exitCode = 1;
}

if (process.env.RUN_PUBCHEM_NAME_DISCOVERY === 'true') {
  main().catch((error) => {
    const code = typeof error?.code === 'string' && /^[a-z0-9-]{1,64}$/u.test(error.code) ? error.code : 'hosted-verification-failed';
    console.log(JSON.stringify({ errorCode: code }));
    process.exitCode = 1;
  });
}
