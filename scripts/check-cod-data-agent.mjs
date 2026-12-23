import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { dispatchCodDataAgent } from '../packages/sdk/src/cod-data-agent.mjs';

const attributes = {
  chemical_formula_descriptive: 'MgO', chemical_formula_reduced: 'MgO', nsites: 2,
  lattice_vectors: [[4, 0, 0], [0, 4, 0], [0, 0, 4]], dimension_types: [1, 1, 1], nperiodic_dimensions: 3,
  cartesian_site_positions: [[0, 0, 0], [2, 2, 2]],
  species_at_sites: ['Mg', 'O'], species: [{ name: 'Mg', chemical_symbols: ['Mg'], concentration: [1] },
    { name: 'O', chemical_symbols: ['O'], concentration: [1] }]
};
const json = data => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
const requests = [];
const fetchImpl = async (url, init) => {
  const target = new URL(url);
  assert.equal(target.origin, 'https://www.crystallography.net');
  assert.equal(init.credentials, 'omit');
  assert.equal(init.redirect, 'error');
  requests.push(target.pathname);
  if (target.pathname.endsWith('/structures')) {
    assert.equal(target.searchParams.get('filter'), 'chemical_formula_reduced="MgO"');
    return json({ data: ['1000001', '1000002'].map(id => ({ id, attributes })) });
  }
  const id = target.pathname.split('/').at(-1);
  if (id === '1000003') return json({ data: { type: 'structures', id, attributes: {
    ...attributes, dimension_types: [1, 1, 0], nperiodic_dimensions: 2
  } } });
  return json({ data: { type: 'structures', id, attributes }, meta: { api_version: '1.1.0' } });
};
const call = async (method, arg, options = {}) => JSON.parse(await dispatchCodDataAgent(JSON.stringify({
  protocolVersion: 1, requestId: 'fixture-cod', method, arguments: [arg]
}), { fetchImpl, ...options }));

const hits = await call('cod.data.search', { formula: 'MgO' });
assert.equal(hits.ok, true);
assert.deepEqual(hits.value.map(row => row.id), ['1000001', '1000002']);
assert.equal(requests.length, 1);
const selected = await call('cod.data.select', { id: hits.value[1].id, formula: 'MgO' });
assert.equal(selected.ok, true);
assert.equal(selected.value.record.id, '1000002');
assert.equal(selected.value.record.apiVersion, '1.1.0');
assert.equal(selected.value.sourceFieldsSHA256, createHash('sha256')
  .update(JSON.stringify(selected.value.record.sourceFields)).digest('hex'));
assert.equal(selected.value.decision.eligible, true);
assert.equal(selected.value.decision.geometry.coordinateKind, 'cartesian-angstrom');
assert.deepEqual(selected.value.decision.geometry.coordinates, attributes.cartesian_site_positions);
assert.equal(selected.value.decision.geometry.rightsStatus, 'provider-declared-review-required');
assert.equal(requests.at(-1), '/cod/optimade/v1/structures/1000002');
const excluded = await call('cod.data.select', { id: '1000003', formula: 'MgO' });
assert.equal(excluded.ok, true);
assert.equal(excluded.value.decision.eligible, false);
assert.equal(excluded.value.decision.geometry, null);
assert.ok(excluded.value.decision.reasons.includes('THREE_DIMENSIONAL_PERIODICITY_UNCONFIRMED'));
const before = requests.length;
assert.equal((await call('cod.data.select', { id: '../bad', formula: 'MgO' })).error.code, 'VALIDATION_FAILED');
assert.equal((await call('cod.data.search', { formula: 'MgO', url: 'https://example.com/' })).error.code, 'VALIDATION_FAILED');
assert.equal((await call('cod.data.search', { formula: 'not a formula' })).error.code, 'VALIDATION_FAILED');
const abort = new AbortController(); abort.abort();
assert.equal((await call('cod.data.select', { id: '1000001', formula: 'MgO' }, { signal: abort.signal })).error.code, 'CANCELLED');
assert.equal(requests.length, before);
const wrong = await call('cod.data.select', { id: '1000001', formula: 'MgO' }, { fetchImpl: async () =>
  json({ data: { type: 'structures', id: '1000002', attributes } }) });
assert.equal(wrong.error.code, 'VALIDATION_FAILED');
const limited = await call('cod.data.search', { formula: 'MgO' }, { fetchImpl: async () =>
  new Response('', { status: 429, headers: { 'retry-after': '3600' } }) });
assert.equal(limited.error.code, 'PROVIDER_UNAVAILABLE');
console.log('COD_DATA_AGENT_CHECK=passed; authored responses only; no solver');
