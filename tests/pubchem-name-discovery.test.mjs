import assert from 'node:assert/strict';
import test from 'node:test';
import { discoverPubChemNameQueries } from '../scripts/verify-pubchem-name-discovery.mjs';

function cidsResponse(cids) {
  return new Response(JSON.stringify({ IdentifierList: { CID: cids } }),
    { headers: { 'content-type': 'application/json' } });
}

function propertyResponse(cids) {
  return new Response(JSON.stringify({ PropertyTable: { Properties: cids.map(CID => ({
    CID, Title: `Authored property ${CID}`, IUPACName: `authored-${CID}`, MolecularFormula: `authored-formula-${CID}`
  })) } }), { headers: { 'content-type': 'application/json' } });
}

test('authored name discovery preserves absent, ambiguous, duplicate and candidate order without selection', async () => {
  const byName = new Map([['alpha query', [101]], ['multi query', [102, 103]], ['absent query', []], ['repeat query', [101]]]);
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), redirect: init.redirect, credentials: init.credentials });
    const parsed = new URL(String(url));
    if (parsed.pathname.includes('/name/')) {
      const name = decodeURIComponent(parsed.pathname.split('/')[5]);
      return cidsResponse(byName.get(name) ?? []);
    }
    const match = /\/cid\/([0-9,]+)\/property\//u.exec(parsed.pathname);
    assert.ok(match);
    return propertyResponse(match[1].split(',').map(Number));
  };
  const report = await discoverPubChemNameQueries([
    { text: 'alpha query' }, { text: 'multi query' }, { text: 'absent query' }, { text: 'repeat query' }
  ], { fetchImpl });
  assert.deepEqual(report.counts, { 'single-candidate': 1, ambiguous: 1, absent: 1,
    'duplicate-candidate': 1, failed: 0, skipped: 0 });
  assert.deepEqual(report.rows.map(row => [row.position, row.outcome, row.candidateCids]), [
    [1, 'single-candidate', ['101']], [2, 'ambiguous', ['102', '103']], [3, 'absent', []], [4, 'duplicate-candidate', ['101']]
  ]);
  assert.equal(report.rows[3].duplicateOf, 1);
  assert.ok(report.rows.every(row => !Object.hasOwn(row, 'selected') && !Object.hasOwn(row, 'query')));
  assert.ok(report.rows.every(row => row.propertyMetadataCount <= row.candidateCount));
  assert.ok(calls.length <= 8 && calls.every(call => call.redirect === 'error' && call.credentials === 'omit'));
  assert.ok(calls.every(call => call.url.startsWith('https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/')));
});

test('rate limiting fails closed and preserves the remaining ordered positions as skipped', async () => {
  const calls = [];
  const fetchImpl = async url => {
    const address = String(url); calls.push(address);
    if (address.includes('/name/')) return cidsResponse(address.includes('throttled%20query') ? [201] : []);
    return new Response(null, { status: 429, headers: { 'retry-after': '1' } });
  };
  const report = await discoverPubChemNameQueries([
    { text: 'first query' }, { text: 'throttled query' }, { text: 'never queried one' }, { text: 'never queried two' }
  ], { fetchImpl });
  assert.deepEqual(report.rows.map(row => [row.position, row.outcome, row.errorCode ?? null]), [
    [1, 'absent', null], [2, 'failed', 'rate-limit'], [3, 'skipped', 'after-rate-limit'], [4, 'skipped', 'after-rate-limit']
  ]);
  assert.equal(calls.length, 3);
  assert.equal(report.requested, 4);
});
