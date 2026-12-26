import assert from 'node:assert/strict';
import { dispatchCodDataAgent } from '../packages/sdk/src/cod-data-agent.mjs';

const command = (method, formula) => JSON.stringify({ protocolVersion: 1, requestId: 'cd077-cod-negative', method,
  arguments: [{ formula }] });
const call = async (formula, fetchImpl, signal, method = 'cod.data.search') =>
  JSON.parse(await dispatchCodDataAgent(command(method, formula), { fetchImpl, signal }));
const response = (status, body = { data: [], meta: { api_version: '1.1.0' } }) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json' },
});

const empty = await call('MgO', async () => response(200));
assert.equal(empty.ok, true);
assert.deepEqual(empty.value, []);
assert.equal((await call('CaO', async () => response(401))).error.code, 'AUTHENTICATION_REQUIRED');
assert.equal((await call('ZnO', async () => response(403))).error.code, 'ACCESS_DENIED');
assert.equal((await call('KCl', async () => { throw Error('offline'); })).error.code, 'PROVIDER_UNAVAILABLE');
assert.equal((await call('Al2O3', async () => new Response('not-json', {
  headers: { 'content-type': 'application/json' },
}))).error.code, 'PROVIDER_INVALID_RESPONSE');
const unknown = JSON.parse(await dispatchCodDataAgent(command('secret-token-method', 'SiO2'), { fetchImpl: async () => response(200) }));
assert.equal(unknown.error.code, 'METHOD_NOT_FOUND');
assert.equal(unknown.method, 'invalid-request');
assert.equal(JSON.stringify(unknown).includes('secret-token-method'), false);
for (const method of [undefined, 4, {}]) {
  const invalid = JSON.parse(await dispatchCodDataAgent(JSON.stringify({ protocolVersion: 1, requestId: 'test', method, arguments: [{ formula: 'SiO2' }] })));
  assert.equal(invalid.error.code, 'VALIDATION_FAILED');
  assert.equal(JSON.stringify(invalid).includes(String(method)), false);
}
const cancelled = new AbortController(); cancelled.abort();
assert.equal((await call('FeO', async () => response(200), cancelled.signal)).error.code, 'CANCELLED');
assert.equal(JSON.parse(await dispatchCodDataAgent(' '.repeat(2049))).error.code, 'RESOURCE_LIMIT');
assert.equal((await call('MgCl2', async () => new Response(JSON.stringify({ data: [], padding: 'x'.repeat(1_100_000) }),
  { headers: { 'content-type': 'application/json' } }))).error.code, 'RESOURCE_LIMIT');
assert.equal((await call('NaCl', async () => response(503))).error.code, 'PROVIDER_UNAVAILABLE');
console.log('CD077_COD_NEGATIVE=passed');


