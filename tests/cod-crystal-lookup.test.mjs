import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { rewriteOwnedModule } from '../scripts/build-owned-workbench.mjs';
import { searchCodCrystals, inspectCodCrystal } from '../apps/web/owned-workbench/cod-crystal-lookup.mjs';
import { assessCodPeriodicSelection, selectCodPeriodicGeometry } from '../packages/data/src/cod-crystal-lookup.mjs';

const json = data => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
const attributes = {
  chemical_formula_descriptive: 'MgO', chemical_formula_reduced: 'MgO', nsites: 2,
  lattice_vectors: [[4, 0, 0], [0, 4, 0], [0, 0, 4]], dimension_types: [1, 1, 1], nperiodic_dimensions: 3,
  cartesian_site_positions: null, fractional_site_positions: [[0, 0, 0], [0.5, 0.5, 0.5]],
  species_at_sites: ['Mg', 'O'], species: [{ name: 'Mg', chemical_symbols: ['Mg'], concentration: [1] },
    { name: 'O', chemical_symbols: ['O'], concentration: [1] }], last_modified: '2025-01-01T00:00:00Z',
};

test('owned workbench pins and rewrites the COD service import closure', () => {
  const manifest = JSON.parse(readFileSync('scripts/owned-workbench-manifest.json', 'utf8'));
  const allowed = new Set(manifest.modules.map(item => item.path));
  const paths = ['apps/web/owned-workbench/cod-crystal-lookup.mjs',
    'packages/data/src/cod-crystal-lookup.mjs', 'dataviewer/crystal/lattice.mjs',
    'dataviewer/clients/optimade.mjs', 'dataviewer/clients/http.mjs', 'dataviewer/clients/query.mjs'];
  for (const path of paths) {
    const source = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
    const pin = manifest.modules.find(item => item.path === path);
    assert.equal(pin?.sha256, createHash('sha256').update(source).digest('hex'), path);
    assert.equal(typeof rewriteOwnedModule(source, path, allowed), 'string');
  }
});

test('exact formula search uses the maintained COD endpoint and filters mismatches', async () => {
  const requests = [];
  const rows = await searchCodCrystals('MgO', { fetchImpl: async (url, init) => {
    requests.push(url); assert.equal(init.credentials, 'omit'); assert.equal(init.redirect, 'error');
    return json({ data: [{ id: '1000001', attributes }, { id: '1000002',
      attributes: { chemical_formula_reduced: 'SiO2' } }, { id: '../bad', attributes }] });
  } });
  assert.deepEqual(rows.map(row => row.id), ['1000001']);
  const url = new URL(requests[0]);
  assert.equal(url.origin, 'https://www.crystallography.net');
  assert.equal(url.pathname, '/cod/optimade/v1/structures');
  assert.equal(url.searchParams.get('filter'), 'chemical_formula_reduced="MgO"');
  assert.equal(requests.length, 1);
});

test('inspection binds ID and formula and leaves source coordinates unconverted', async () => {
  const requests = [];
  const result = await inspectCodCrystal('1000001', 'MgO', { fetchImpl: async url => {
    requests.push(url);
    return json({ data: { id: '1000001', type: 'structures', attributes,
      relationships: { references: { data: [{ id: 'ref-1', type: 'references' }] } } }, meta: { api_version: '1.1.0' } });
  } });
  assert.equal(new URL(requests[0]).pathname, '/cod/optimade/v1/structures/1000001');
  assert.equal(requests.length, 1);
  assert.equal(result.sourceFields.cartesian_site_positions, null);
  assert.deepEqual(result.sourceFields.fractional_site_positions, attributes.fractional_site_positions);
  assert.deepEqual(result.sourceFields.lattice_vectors, attributes.lattice_vectors);
  assert.deepEqual(result.referenceIds, ['ref-1']);
  assert.equal(result.apiVersion, '1.1.0');
  assert.equal(result.sourceUrl, 'https://www.crystallography.net/cod/1000001.html');
  assert.match(result.license, /CC0/u);
});

test('application-free selection exposes only evidenced periodic ordered geometry', async () => {
  const selected = { id: '1000001', formula: 'MgO' };
  const { record, decision } = await selectCodPeriodicGeometry(selected, { fetchImpl: async () =>
    json({ data: { id: selected.id, type: 'structures', attributes }, meta: { api_version: '1.1.0' } }) });
  assert.equal(decision.eligible, true);
  assert.equal(decision.geometry.coordinateKind, 'fractional');
  assert.deepEqual(decision.geometry.elements, ['Mg', 'O']);
  assert.equal(decision.geometry.rightsStatus, 'provider-declared-review-required');
  assert.equal(assessCodPeriodicSelection(record, { ...selected, id: '1000002' }).eligible, false);
  for (const change of [
    { dimension_types: [1, 1, 0], nperiodic_dimensions: 2 },
    { lattice_vectors: [[1, 0, 0], [1, 0, 0], [0, 0, 1]] },
    { lattice_vectors: [[1, 0, 0], [1, 1e-12, 0], [0, 0, 1]] },
    { lattice_vectors: [[Infinity, 0, 0], [0, 1, 0], [0, 0, 1]] },
    { fractional_site_positions: [[0, 0, 0]] },
    { fractional_site_positions: [[Infinity, 0, 0], [0, 0, 0]] },
    { species: [{ name: 'Mg', chemical_symbols: ['Mg', 'O'], concentration: [0.5, 0.5] }] },
  ]) {
    const candidate = { ...record, sourceFields: { ...record.sourceFields, ...change } };
    assert.equal(assessCodPeriodicSelection(candidate, selected).eligible, false);
    assert.equal(assessCodPeriodicSelection(candidate, selected).geometry, null);
  }
  const largeFinite = { ...record, sourceFields: { ...record.sourceFields,
    fractional_site_positions: [[1e20, 0, 0], [0, 0, 0]] } };
  assert.equal(assessCodPeriodicSelection(largeFinite, selected).eligible, true);
});

test('invalid input and mismatched or oversized records fail without fallback', async () => {
  let calls = 0;
  const noFetch = async () => { calls++; throw new Error('unexpected'); };
  await assert.rejects(() => searchCodCrystals('not a formula', { fetchImpl: noFetch }));
  await assert.rejects(() => inspectCodCrystal('../1000001', 'MgO', { fetchImpl: noFetch }));
  assert.equal(calls, 0);
  await assert.rejects(() => inspectCodCrystal('1000001', 'MgO', { fetchImpl: async () =>
    json({ data: { id: '1000002', type: 'structures', attributes } }) }), /did not match/u);
  await assert.rejects(() => inspectCodCrystal('1000001', 'SiO2', { fetchImpl: async () =>
    json({ data: { id: '1000001', type: 'structures', attributes } }) }), /did not match/u);
  await assert.rejects(() => inspectCodCrystal('1000001', 'MgO', { fetchImpl: async () =>
    json({ data: { id: '1000001', type: 'structures', attributes: { ...attributes, nsites: 2001 } } }) }), /inspection bound/u);
});

test('a long provider reset prevents another request or endpoint switch', async () => {
  let calls = 0;
  await assert.rejects(() => searchCodCrystals('MgO', { fetchImpl: async () => {
    calls++; return new Response('', { status: 429, headers: { 'x-ratelimit-reset': '172800' } });
  } }), error => error.kind === 'rate-limit' && error.retryAfterMs === 172800000);
  await assert.rejects(() => inspectCodCrystal('1000001', 'MgO', { fetchImpl: async () => {
    calls++; throw new Error('unexpected');
  } }), error => error.kind === 'rate-limit' && error.retryAfterMs > 86400000);
  assert.equal(calls, 1);
});
