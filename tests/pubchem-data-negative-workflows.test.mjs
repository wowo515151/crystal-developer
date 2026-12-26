import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const agentURL = process.env.CD077_PUBCHEM_AGENT_PATH
  ? pathToFileURL(process.env.CD077_PUBCHEM_AGENT_PATH).href
  : new URL('../packages/sdk/src/pubchem-data-agent.mjs', import.meta.url).href;
const { dispatchPubChemDataAgent } = await import(agentURL);

const text = (method = 'pubchem.data.search', query = 'water') => JSON.stringify({ protocolVersion: 1,
  requestId: 'cd077-pubchem-negative', method, arguments: [{ query }],
});
const call = async (query, fetchImpl, signal, method = 'pubchem.data.search') =>
  JSON.parse(await dispatchPubChemDataAgent(text(method, query), { fetchImpl, signal }));
const response = (status, body = { IdentifierList: { CID: [] } }) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json' },
});

const empty = await call('water', async () => response(200));
assert.equal(empty.ok, true);
assert.deepEqual(empty.value, []);
assert.equal((await call('sodium chloride', async () => response(401))).error.code, 'AUTHENTICATION_REQUIRED');
assert.equal((await call('calcium oxide', async () => response(403))).error.code, 'ACCESS_DENIED');
assert.equal((await call('potassium chloride', async () => { throw Error('offline'); })).error.code, 'PROVIDER_UNAVAILABLE');
assert.equal((await call('silicon dioxide', async () => new Response('not-json', {
  headers: { 'content-type': 'application/json' },
}))).error.code, 'PROVIDER_INVALID_RESPONSE');
const unknown = JSON.parse(await dispatchPubChemDataAgent(text('private-method-token'), { fetchImpl: async () => response(200) }));
assert.equal(unknown.error.code, 'METHOD_NOT_FOUND');
assert.equal(unknown.method, 'invalid-request');
assert.equal(JSON.stringify(unknown).includes('private-method-token'), false);
for (const method of [undefined, 7, {}]) {
  const invalid = JSON.parse(await dispatchPubChemDataAgent(JSON.stringify({ protocolVersion: 1,
    requestId: 'request', method, arguments: [{ query: 'water' }] })));
  assert.equal(invalid.error.code, 'VALIDATION_FAILED');
  assert.equal(JSON.stringify(invalid).includes(String(method)), false);
}
const cancelled = new AbortController(); cancelled.abort();
assert.equal((await call('water', async () => response(200), cancelled.signal)).error.code, 'CANCELLED');
assert.equal(JSON.parse(await dispatchPubChemDataAgent(' '.repeat(2049))).error.code, 'RESOURCE_LIMIT');
console.log('CD077_PUBCHEM_NEGATIVE=passed; authored responses only');
