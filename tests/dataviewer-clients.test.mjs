import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { boundedFetch } from '../dataviewer/clients/http.mjs';
import * as pubchem from '../dataviewer/clients/pubchem.mjs';
import * as rcsb from '../dataviewer/clients/rcsb.mjs';
import * as cod from '../dataviewer/clients/cod.mjs';
import { createOptimadeClient, optimadeProviders } from '../dataviewer/clients/optimade.mjs';
import { loadStructure, searchDatabases, sources } from '../dataviewer/clients/index.mjs';

const jsonResponse = (value) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });

test('bounded fetch rejects unallowlisted and non-HTTPS destinations before fetch', async () => {
  let called = false;
  const fetchImpl = async () => { called = true; return new Response('no'); };
  await assert.rejects(boundedFetch('https://evil.example/a', { source: 'test', allowedOrigins: ['https://good.example'], fetchImpl }), /not allowlisted/u);
  await assert.rejects(boundedFetch('http://good.example/a', { source: 'test', allowedOrigins: ['http://good.example'], fetchImpl }), /not allowlisted/u);
  assert.equal(called, false);
});

test('bounded fetch enforces body limit, timeout, and external abort', async () => {
  await assert.rejects(boundedFetch('https://data.example/a', { source: 'test', allowedOrigins: ['https://data.example'], maxBytes: 4, fetchImpl: async () => new Response('12345') }), /exceeds 4 byte limit/u);
  const waitingFetch = (_url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  await assert.rejects(boundedFetch('https://data.example/a', { source: 'test', allowedOrigins: ['https://data.example'], timeoutMs: 5, fetchImpl: waitingFetch }), /timed out/u);
  const controller = new AbortController();
  const pending = boundedFetch('https://data.example/a', { source: 'test', allowedOrigins: ['https://data.example'], signal: controller.signal, timeoutMs: 500, fetchImpl: waitingFetch });
  controller.abort();
  await assert.rejects(pending, /aborted/u);
});

test('PubChem accepts numeric CID lookup and blocks malformed IDs', async () => {
  let searchCalled = false;
  const result = await pubchem.search('2244', { fetchImpl: async () => { searchCalled = true; throw new Error('unexpected network call'); } });
  assert.equal(searchCalled, false, 'numeric CID lookup is local and does not contact PubChem');
  assert.equal(result[0].id, '2244');
  assert.equal(result[0].format, 'sdf');
  let called = false;
  await assert.rejects(pubchem.load('2244/evil', { fetchImpl: async () => { called = true; return new Response(''); } }), /CID/u);
  assert.equal(called, false);
});

test('PubChem search maps only validated CIDs from its bounded response', async () => {
  const result = await pubchem.search('sodium chloride', { fetchImpl: async (url, init) => {
    assert.match(url, /sodium%20chloride/u);
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    return jsonResponse({ IdentifierList: { CID: [1, 2, 'bad'] } });
  } });
  assert.deepEqual(result.map((item) => item.id), ['1', '2']);
});

test('RCSB and COD direct identifiers resolve locally without network calls', async () => {
  let searchCalled = false;
  const noNetwork = async () => { searchCalled = true; throw new Error('unexpected network call'); };
  assert.equal((await rcsb.search('1crn', { fetchImpl: noNetwork }))[0].sourceUrl, 'https://files.rcsb.org/download/1CRN.cif');
  assert.equal((await cod.search('1000000', { fetchImpl: noNetwork }))[0].format, 'cif');
  assert.equal(searchCalled, false, 'direct IDs only build result summaries');
  let called = false;
  await assert.rejects(rcsb.load('https://evil.example', { fetchImpl: async () => { called = true; return new Response(''); } }), /entry ID/u);
  assert.equal(called, false);
});

test('OPTIMADE result converts ordered Cartesian sites to XYZ and preserves cell', async () => {
  let requestUrl;
  const client = createOptimadeClient(optimadeProviders['optimade-oqmd']);
  const loaded = await client.load('entry:1', { fetchImpl: async (url) => {
    requestUrl = url;
    return jsonResponse({ data: [{ id: 'entry:1', attributes: {
      chemical_formula_descriptive: 'Si2', lattice_vectors: [[2, 0, 0], [0, 2, 0], [0, 0, 2]],
      cartesian_site_positions: [[0, 0, 0], [1, 1, 1]], species_at_sites: ['Si', 'Si'],
      species: [{ name: 'Si', chemical_symbols: ['Si'], concentration: [1] }],
    } }] });
  } });
  assert.match(requestUrl, /response_fields=chemical_formula_descriptive/u);
  assert.doesNotMatch(requestUrl, /fractional_site_positions/u);
  assert.equal(loaded.format, 'xyz');
  assert.match(loaded.data, /^2\n/u);
  assert.match(loaded.data, /lattice=\[\[2,0,0\],\[0,2,0\],\[0,0,2\]\]/u);
  assert.match(loaded.data, /Si 1\.000000 1\.000000 1\.000000/u);
  assert.deepEqual(loaded.metadata.latticeVectors, [[2, 0, 0], [0, 2, 0], [0, 0, 2]]);
  assert.equal(loaded.metadata.coordinateUnits, 'angstrom');
});

test('official COD, Materials Project, and Materials Cloud provider bases are pinned', async () => {
  const expected = [
    ['optimade-cod', 'https://www.crystallography.net/cod/optimade/v1/structures'],
    ['optimade-mp', 'https://optimade.materialsproject.org/v1/structures'],
    ['materials-cloud-mc3d-pbesol-v2', 'https://optimade.materialscloud.org/main/mc3d-pbesol-v2/v1/structures'],
  ];
  for (const [id, endpoint] of expected) {
    const client = createOptimadeClient(optimadeProviders[id]);
    let requested;
    await client.search('SiO2', { fetchImpl: async (url) => { requested = url; return jsonResponse({ data: [] }); } });
    assert.ok(requested.startsWith(endpoint), `${id} should use its official fixed endpoint`);
  }
});

test('OPTIMADE sanitizes untrusted formulas and rejects disordered sites', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-aflow']);
  const payload = (formula, concentration) => ({ data: [{ id: 'x', attributes: {
    chemical_formula_descriptive: formula, lattice_vectors: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    cartesian_site_positions: [[0, 0, 0]], species_at_sites: ['x'],
    species: [{ name: 'x', chemical_symbols: ['Si'], concentration }],
  } }] });
  const sanitized = await client.load('x', { fetchImpl: async () => jsonResponse(payload('Si\nH 0 0 0', [1])) });
  assert.equal(sanitized.data.split('\n').length, 4);
  assert.equal(sanitized.data.split('\n')[2], 'Si 0.000000 0.000000 0.000000');
  await assert.rejects(client.load('x', { fetchImpl: async () => jsonResponse(payload('Si', undefined)) }), /represented as XYZ atoms/u);
});

test('catalogue covers 12 database families; aggregate helper exposes partial failures', async () => {
  assert.ok(sources.length >= 12);
  assert.ok(sources.every((source) => source.docs && source.access && source.license));
  const jsonCatalogue = JSON.parse(await readFile(new URL('../dataviewer/sources.json', import.meta.url), 'utf8'));
  assert.deepEqual(sources.map((source) => source.id).sort(), jsonCatalogue.families.map((source) => source.id).sort());
  const result = await searchDatabases('2244', { sourceIds: ['pubchem', 'optimade-oqmd'], fetchImpl: async () => { throw new Error('unavailable'); } });
  assert.equal(result[0].source, 'pubchem');
  assert.deepEqual(result.errors.map((item) => item.source), ['optimade-oqmd']);
  await assert.rejects(loadStructure('not-a-source', 'x'), /Unsupported/u);
});
