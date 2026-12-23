import test from 'node:test';
import assert from 'node:assert/strict';
import { createPubChemMMFF94Server } from '../scripts/serve-pubchem-mmff94.mjs';
import { acquirePubChemIdentityCapture } from '../packages/chains/src/pubchem-identity-data.ts';
import { makeFixtureFetch } from '../scripts/pubchem-identity-fixtures.mjs';

test('standalone picker prepares synthetic selection without running a solver', async () => {
  const server = createPubChemMMFF94Server({
    search: async query => [{ id: '900000001', title: query }],
    acquire: async (cids, options) => {
      const { fetchFixture } = makeFixtureFetch();
      return acquirePubChemIdentityCapture(cids, { ...options, fetchImpl: async (...args) => {
        const response = await fetchFixture(...args);
        if (!String(args[0]).includes('/property/')) return response;
        const data = await response.json();
        data.PropertyTable.Properties[0].SMILES = 'CCO';
        return Response.json(data);
      } });
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const post = (route, body, from = origin) => fetch(origin + route, { method: 'POST',
    headers: { origin: from, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    assert.match(await (await fetch(origin)).text(), /Run MMFF94/);
    assert.equal((await post('/prepare', { cid: '900000001' }, 'https://example.test')).status, 403);
    assert.equal((await post('/prepare', { cid: '0' })).status, 400);
    assert.equal((await (await post('/search', { query: 'synthetic' })).json())[0].id, '900000001');
    const selection = await (await post('/prepare', { cid: '900000001' })).json();
    assert.equal(selection.status, 'input-ready');
    assert.equal(selection.input.smiles, 'CCO');
    assert.equal(selection.executed, false);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
