import assert from 'node:assert/strict';
import { dispatchPubChemDataAgent } from '../packages/sdk/src/pubchem-data-agent.mjs';
import { preparePubChemMMFF94Selection } from '../packages/sdk/src/pubchem-solver-selection.mjs';
import { makeFixtureFetch } from './pubchem-identity-fixtures.mjs';

const command = (method, arg) => JSON.stringify({ protocolVersion: 1, requestId: 'fixture-1', method, arguments: [arg] });
const fixture = makeFixtureFetch();
const fetchImpl = async (url, init) => {
  if (String(url).includes('/name/fixture/')) {
    return new Response(JSON.stringify({ IdentifierList: { CID: [900000001, 900000002] } }),
      { headers: { 'content-type': 'application/json' } });
  }
  if (String(url).includes('/cid/900000001,900000002/property/')) {
    return new Response(JSON.stringify({ PropertyTable: { Properties: [900000001,900000002].map(CID => ({
      CID, Title: 'Authored ' + CID, MolecularFormula: 'H2O'
    })) } }), { headers: { 'content-type': 'application/json' } });
  }
  return fixture.fetchFixture(url, init);
};
const call = async (method, arg, options = {}) => JSON.parse(await dispatchPubChemDataAgent(command(method, arg), { fetchImpl, ...options }));
const hits = await call('pubchem.data.search', { query: 'fixture' });
assert.equal(hits.ok, true);
assert.deepEqual(hits.value.map(row => row.id), ['900000001','900000002']);
assert.equal(fixture.requests.length, 0);
const captured = await call('pubchem.data.capture', { cids: [hits.value[1].id] });
assert.equal(captured.ok, true);
assert.deepEqual(captured.value.cids, ['900000002']);
assert.equal(captured.value.records[0].properties.cidCheck, 'matched');
const selection = await preparePubChemMMFF94Selection(captured.value, '900000002');
assert.equal(selection.executed, false);
assert.equal(selection.status, 'input-ready');
assert.equal((await call('pubchem.data.capture', { cids: ['bad'] })).ok, false);
assert.equal((await call('pubchem.data.search', { query: '../bad' })).ok, false);
const abort = new AbortController(); abort.abort();
assert.equal((await call('pubchem.data.capture', { cids: ['900000001'] }, { signal: abort.signal })).error.code, 'CANCELLED');
const limited = makeFixtureFetch('limited');
const failed = await call('pubchem.data.capture', { cids: ['900000001'] }, { fetchImpl: limited.fetchFixture });
assert.equal(failed.value.records[0].sdf.reason, 'rate-limit');
console.log('PUBCHEM_DATA_AGENT_CHECK=passed; authored responses only; no solver');
