import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { boundedFetch } from '../dataviewer/clients/http.mjs';
import * as pubchem from '../dataviewer/clients/pubchem.mjs';
import * as rcsb from '../dataviewer/clients/rcsb.mjs';
import * as cod from '../dataviewer/clients/cod.mjs';
import { createOptimadeClient, optimadeProviders } from '../dataviewer/clients/optimade.mjs';
import { loadStructure, searchDatabases, sourceClients, sources } from '../dataviewer/clients/index.mjs';
import { searchableSources } from '../dataviewer/source-status.mjs';

const jsonResponse = (value) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });

test('ODBX collections retain identity and terms while hidden pending valid TLS recovery', () => {
  const ids = ['optimade-odbx-gnome', 'optimade-odbx-misc'];
  const available = searchableSources(sources);
  for (const id of ids) {
    const item = sources.find(source => source.id === id);
    assert.ok(item && item.supported, `${id} remains an implemented client`);
    assert.equal(item.available, false);
    assert.match(item.unavailableReason, /ERR_CERT_DATE_INVALID/u);
    assert.match(item.unavailableReason, /2026-12-03T14:16:56Z/u);
    assert.match(item.unavailableReason, /no HTTP request was sent/iu);
    assert.equal(available.some(source => source.id === id), false, `${id} must not be offered while strict TLS fails`);
    assert.ok(item.endpoint.startsWith('https://optimade-'));
  }
  assert.match(sources.find(source => source.id === ids[0]).license, /CC BY-NC 4.0/u);
  assert.match(sources.find(source => source.id === ids[1]).license, /No collection license/u);
});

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
    ['materials-cloud-mc3d-pbe-v1', 'https://optimade.materialscloud.org/main/mc3d-pbe-v1/v1/structures'],
  ];
  for (const [id, endpoint] of expected) {
    const client = createOptimadeClient(optimadeProviders[id]);
    let requested;
    await client.search('SiO2', { fetchImpl: async (url) => { requested = url; return jsonResponse({ data: [] }); } });
    assert.ok(requested.startsWith(endpoint), `${id} should use its official fixed endpoint`);
  }
});

test('new official OPTIMADE collections map to distinct fixed providers and preserve normalized cells', async () => {
  const expected = [
    ['materials-cloud-mc3d-pbe-v1', 'https://optimade.materialscloud.org/main/mc3d-pbe-v1/v1/structures'],
    ['optimade-odbx-gnome', 'https://optimade-gnome.odbx.science/v1/structures'],
    ['optimade-odbx-misc', 'https://optimade-misc.odbx.science/v1/structures'],
    ['optimade-matterverse', 'https://optimade.matterverse.ai/v1/structures'],
    ['optimade-anyterial-altermagnets', 'https://altermagnets.anyterial.se/optimade/amdb/v1/structures'],
  ];
  const payload = { data: [{ id: 'record-1', attributes: {
    chemical_formula_descriptive: 'Si2', chemical_formula_reduced: 'Si', nsites: 2,
    lattice_vectors: [[2, 0, 0], [0, 2, 0], [0, 0, 2]], cartesian_site_positions: [[0, 0, 0], [1, 1, 1]],
    species_at_sites: ['Si', 'Si'], species: [{ name: 'Si', chemical_symbols: ['Si'], concentration: [1] }],
  } }] };
  for (const [id, endpoint] of expected) {
    const client = createOptimadeClient(optimadeProviders[id]);
    let requestUrl;
    const hits = await client.search('Si', { fetchImpl: async (url) => { requestUrl = url; return jsonResponse(payload); } });
    assert.ok(requestUrl.startsWith(endpoint), `${id} should use its pinned official collection`);
    assert.equal(hits[0].source, id);
    assert.equal(hits[0].metadata.latticeVectors[0][0], 2);
    const loaded = await client.load('record-1', { fetchImpl: async (url) => { requestUrl = url; return jsonResponse(payload); } });
    assert.ok(requestUrl.startsWith(endpoint));
    assert.equal(loaded.source, id);
    assert.equal(loaded.metadata.coordinateUnits, 'angstrom');
    assert.deepEqual(loaded.metadata.latticeVectors, payload.data[0].attributes.lattice_vectors);
    assert.match(loaded.data, /^2\n/u);
    assert.match(loaded.sourceUrl, new RegExp(new URL(endpoint).host.replaceAll('.', '\\.'), 'u'));
  }
});

test('Matterverse loads bounded exact formula search geometry and uses an exact-ID filter when no cache exists', async () => {
  const provider = optimadeProviders['optimade-matterverse'];
  const payload = { data: [{ id: 'mv-31000000', attributes: {
    chemical_formula_descriptive: 'B2O4Pd', chemical_formula_reduced: 'B2O4Pd', nsites: 3,
    lattice_vectors: [[3, 0, 0], [0, 3, 0], [0, 0, 3]], cartesian_site_positions: [[0, 0, 0], [1, 1, 1], [2, 2, 2]],
    species_at_sites: ['B', 'O', 'Pd'], species: [
      { name: 'B', chemical_symbols: ['B'], concentration: [1] },
      { name: 'O', chemical_symbols: ['O'], concentration: [1] },
      { name: 'Pd', chemical_symbols: ['Pd'], concentration: [1] },
    ],
  } }] };
  const client = createOptimadeClient(provider);
  let calls = 0, searchUrl;
  const fetchImpl = async (url) => { calls++; searchUrl = url; return jsonResponse(payload); };
  const results = await client.search('B2O4Pd', { fetchImpl });
  assert.equal(results[0].id, 'mv-31000000');
  assert.match(new URL(searchUrl).searchParams.get('response_fields'), /cartesian_site_positions/u);
  const loaded = await client.load(results[0].id, { fetchImpl: async () => { calls++; throw new Error('cached geometry should avoid another request'); } });
  assert.equal(calls, 1);
  assert.equal(loaded.id, 'mv-31000000');
  assert.equal(loaded.source, 'optimade-matterverse');
  assert.equal(loaded.metadata.retrievalMode, 'formula-search-response-cache');
  assert.equal(loaded.sourceUrl, searchUrl);
  assert.match(loaded.data, /Pd 2\.000000 2\.000000 2\.000000/u);

  const uncachedClient = createOptimadeClient(provider);
  let filteredUrl;
  const filtered = await uncachedClient.load('mv-31000000', { fetchImpl: async (url) => { filteredUrl = new URL(url); return jsonResponse(payload); } });
  assert.equal(filtered.metadata.retrievalMode, 'exact-id-filter');
  assert.equal(filteredUrl.searchParams.get('filter'), 'id="mv-31000000"');
  assert.equal(filteredUrl.searchParams.get('page_limit'), '1');
  assert.equal(filtered.id, 'mv-31000000');
  await assert.rejects(uncachedClient.load('other-record', { fetchImpl: async () => jsonResponse(payload) }), /no structure returned for this ID/u);
});

test('all-source search dispatch remains bounded above twelve and deduplicates selected providers', async () => {
  const structureIds = sources.filter((source) => source.supported && source.capabilities.includes('structure')).map((source) => source.id);
  assert.ok(structureIds.length > 12, 'registry includes more than twelve supported structure clients');
  let calls = 0;
  let duplicateTargetCalls = 0;
  const hits = await searchDatabases('Si', { sourceIds: [...structureIds, structureIds[0]], fetchImpl: async () => {
    calls++;
    return jsonResponse({ data: [{ id: 'same-record', attributes: { chemical_formula_reduced: 'Si' } }] });
  } });
  assert.ok(calls > 12, 'all matching remote providers are dispatched without the old twelve-source ceiling');
  assert.ok(calls <= structureIds.length, 'duplicate source IDs are never queried more than once');
  assert.equal(new Set(hits.map((item) => item.source)).size, hits.length, 'duplicate provider IDs are collapsed without merging different sources');
  const targetId = 'optimade-odbx-gnome';
  await searchDatabases('Si', { sourceIds: [targetId, targetId], fetchImpl: async () => { duplicateTargetCalls++; return jsonResponse({ data: [] }); } });
  assert.equal(duplicateTargetCalls, 1, 'repeating one selected provider never duplicates its request');
  await assert.rejects(searchDatabases('Si', { sourceIds: [...structureIds, 'not-a-source'], fetchImpl: async () => jsonResponse({ data: [] }) }), /supported search client IDs/u);
});

test('available source IDs map to the actual registered client, including the hyphenated CAFES source', () => {
  const available = sources.filter(source => source.supported && source.available !== false);
  for (const source of available) {
    assert.equal(typeof sourceClients[source.id]?.search, 'function', `${source.id} must resolve to its registered search client`);
    assert.equal(typeof sourceClients[source.id]?.load, 'function', `${source.id} must resolve to its registered record loader`);
  }
  assert.equal(typeof sourceClients['cafes-qm9-spatial'].load, 'function');
});

test('search dispatcher routes supported electronic and volume clients by explicit source ID', async () => {
  let nomadRequest;
  const electronic = await searchDatabases('Si', { sourceIds: ['nomad-electronic'], fetchImpl: async (url, options) => {
    nomadRequest = { url: new URL(url), options };
    return jsonResponse({ data: [{ entry_id: '1EJK0UuAd17kH1qdaTkAR_ISH9nc', mainfile: 'vasp.xml',
      results: { material: { chemical_formula_hill: 'Si', chemical_formula_reduced: 'Si' },
        method: { simulation: { program_name: 'VASP' } }, properties: { available_properties: ['band_structure_electronic', 'dos_electronic'] } } }] });
  } });
  assert.equal(nomadRequest.url.host, 'nomad-lab.eu');
  assert.equal(nomadRequest.options.method, 'POST');
  assert.equal(electronic[0].source, 'nomad-electronic');
  assert.equal(electronic[0].id, '1EJK0UuAd17kH1qdaTkAR_ISH9nc');

  const manifest = { datasets: [{ id: 'archived-water', providerId: 'archived-orbital-fields', kind: 'molecule', formula: 'H2O',
    name: 'Water historical reference', license: 'fixture terms', geometry: { format: 'xyz', units: 'angstrom', data: '1\nwater fixture\nH 0 0 0\n' },
    fields: [{ id: 'homo', label: 'HOMO', quantity: 'orbital', file: 'water/homo.cube', bytes: 1, textBytes: 1,
      sha256: 'a'.repeat(64), textSHA256: 'b'.repeat(64), units: 'bohr^-3/2', grid: { size: [1, 1, 1] } }] }] };
  const volume = await searchDatabases('water', { sourceIds: ['archived-orbital-fields'], fetchImpl: async url => {
    assert.match(String(url), /orbitals\/library\.json/u);
    return jsonResponse(manifest);
  } });
  assert.equal(volume[0].source, 'archived-orbital-fields');
  assert.deepEqual(volume[0].volume, { datasetId: 'archived-water', fieldId: 'homo' });
  assert.match(volume[0].title, /HOMO/u);

  const defaultRequests = [];
  await searchDatabases('Si', { fetchImpl: async url => {
    defaultRequests.push(new URL(url));
    return jsonResponse({ data: [] });
  } });
  assert.ok(defaultRequests.length > 0, 'default discovery still dispatches structure providers');
  assert.equal(defaultRequests.some(url => url.pathname === '/prod/v1/api/v1/entries/query'), false,
    'default structure discovery must not dispatch NOMAD electronic searches');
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

test('catalogue covers at least 13 database families; aggregate helper exposes partial failures', async () => {
  assert.ok(sources.length >= 13);
  assert.ok(sources.every((source) => source.docs && source.access && source.license));
  const jsonCatalogue = JSON.parse(await readFile(new URL('../dataviewer/sources.json', import.meta.url), 'utf8'));
  assert.deepEqual(sources.map((source) => source.id).sort(), jsonCatalogue.families.map((source) => source.id).sort());
  const result = await searchDatabases('2244', { sourceIds: ['pubchem', 'optimade-oqmd'], fetchImpl: async () => { throw new Error('unavailable'); } });
  assert.equal(result[0].source, 'pubchem');
  assert.deepEqual(result.errors.map((item) => item.source), ['optimade-oqmd']);
  await assert.rejects(loadStructure('not-a-source', 'x'), /Unsupported/u);
});
