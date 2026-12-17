import test from 'node:test';
import assert from 'node:assert/strict';
import { createOptimadeClient, optimadeProviders } from '../dataviewer/clients/optimade.mjs';

const jsonResponse = (value) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });

const siRecord = (lattice = [[1, 0, 0], [2, 0, 0], [0, 0, 1]]) => ({
  data: [{ id: 'jarvis-si-record', attributes: {
    chemical_formula_descriptive: 'Si', chemical_formula_reduced: 'Si', nsites: 1,
    lattice_vectors: lattice, dimension_types: [1, 0, 1], cartesian_site_positions: [[0.25, 0.5, 0.75]],
    species_at_sites: ['Si'], species: [{ name: 'Si', chemical_symbols: ['Si'], concentration: [1] }],
  } }],
});

test('other OPTIMADE providers retain their slash before a record ID', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
  let request;
  const results = await client.search('Si', { fetchImpl: async () => jsonResponse(siRecord()) });
  assert.equal(new URL(results[0].sourceUrl).pathname, '/prod/v1/optimade/v1/structures/jarvis-si-record');
  await client.load('jarvis-si-record', { fetchImpl: async url => { request = String(url); return jsonResponse(siRecord()); } });
  assert.equal(new URL(request).pathname, '/prod/v1/optimade/v1/structures/jarvis-si-record');
});

test('JARVIS search and record URLs use its canonical trailing-slash paths', async () => {
  const requested = [];
  const client = createOptimadeClient(optimadeProviders['optimade-jarvis']);
  const results = await client.search('Si', { fetchImpl: async (url) => {
    requested.push(String(url));
    return jsonResponse(siRecord());
  } });

  assert.equal(new URL(requested[0]).pathname, '/optimade/jarvisdft/v1/structures/');
  assert.equal(results[0].sourceUrl, 'https://jarvis.nist.gov/optimade/jarvisdft/v1/structures/jarvis-si-record/');

  const loaded = await client.load('jarvis-si-record', { fetchImpl: async (url) => {
    requested.push(String(url));
    return jsonResponse(siRecord());
  } });
  assert.equal(new URL(requested[1]).pathname, '/optimade/jarvisdft/v1/structures/jarvis-si-record/');
  assert.equal(new URL(loaded.sourceUrl).pathname, '/optimade/jarvisdft/v1/structures/jarvis-si-record/');
});

test('singular provider lattice keeps finite Cartesian XYZ and marks the cell unavailable', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-jarvis']);
  const loaded = await client.load('jarvis-si-record', { fetchImpl: async () => jsonResponse(siRecord()) });

  assert.match(loaded.data, /provider-cell-unavailable/u);
  assert.match(loaded.data, /Si 0\.250000 0\.500000 0\.750000/u);
  assert.equal(Object.hasOwn(loaded.metadata, 'latticeVectors'), false);
  assert.equal(loaded.metadata.providerCellStatus, 'unavailable');
  assert.match(loaded.metadata.description, /periodic cell vectors are unavailable/u);
  assert.equal(loaded.metadata.siteCount, 1);
});

test('NOMAD retains source dimension_types and does not infer periodicity from a usable cell', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
  const payload = siRecord([[2, 0, 0], [0, 2, 0], [0, 0, 2]]);
  payload.data[0].id = 'nomad-record-000000000001';
  const loaded = await client.load('nomad-record-000000000001', { fetchImpl: async (url) => {
    assert.match(String(url), /response_fields=.*dimension_types/u);
    return jsonResponse(payload);
  } });
  assert.deepEqual(loaded.metadata.dimensionTypes, [1, 0, 1]);
  assert.equal(loaded.metadata.geometryType, undefined);
  const unknown = await client.load('nomad-record-000000000001', { fetchImpl: async () => {
    const missing = siRecord([[2, 0, 0], [0, 2, 0], [0, 0, 2]]); missing.data[0].id = 'nomad-record-000000000001'; delete missing.data[0].attributes.dimension_types;
    return jsonResponse(missing);
  } });
  assert.equal(unknown.metadata.dimensionTypes, null);
  assert.equal(Object.hasOwn(unknown.metadata, 'dimensionTypesRaw'), false, 'absent source data stays absent rather than becoming a raw value');
  const zero = siRecord([[2, 0, 0], [0, 2, 0], [0, 0, 2]]); zero.data[0].id = 'nomad-record-000000000001'; zero.data[0].attributes.dimension_types = [0, 0, 0];
  const allZero = await client.load('nomad-record-000000000001', { fetchImpl: async () => jsonResponse(zero) });
  assert.deepEqual(allZero.metadata.dimensionTypes, [0, 0, 0]);
  const malformed = siRecord([[2, 0, 0], [0, 2, 0], [0, 0, 2]]); malformed.data[0].id = 'nomad-record-000000000001'; malformed.data[0].attributes.dimension_types = [true, false, true];
  const invalid = await client.load('nomad-record-000000000001', { fetchImpl: async () => jsonResponse(malformed) });
  assert.equal(invalid.metadata.dimensionTypes, null);
  assert.deepEqual(invalid.metadata.dimensionTypesRaw, [true, false, true]);
  for (const raw of ['provider-specific flags', { directions: [1, 0, 1], note: 'nonstandard source shape' }]) {
    const nonstandard = siRecord([[2, 0, 0], [0, 2, 0], [0, 0, 2]]); nonstandard.data[0].id = 'nomad-record-000000000001'; nonstandard.data[0].attributes.dimension_types = raw;
    const retained = await client.load('nomad-record-000000000001', { fetchImpl: async () => jsonResponse(nonstandard) });
    assert.equal(retained.metadata.dimensionTypes, null);
    assert.deepEqual(retained.metadata.dimensionTypesRaw, raw, 'supplied bounded JSON scalar/object is kept separately and not interpreted as standard flags');
  }
});

test('fractional positions are not converted through a singular provider lattice', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-jarvis']);
  const payload = siRecord();
  delete payload.data[0].attributes.cartesian_site_positions;
  payload.data[0].attributes.fractional_site_positions = [[0.25, 0.5, 0.75]];

  await assert.rejects(client.load('jarvis-si-record', { fetchImpl: async () => jsonResponse(payload) }), /invalid or missing atom positions/u);
});

const nomadEntryId = '-0PErIpuBxg6lWmUYMB9KfppzNF5';
const nomadUploadId = 'JhbxQD1lRlKWk6RvU779Lg';
const nomadHit = (overrides = {}) => ({ entry_id: nomadEntryId, upload_id: nomadUploadId,
  mainfile: 'scr_relaxation_dataset/B3/ZnO/pbesol/trm_2012/aims.out',
  results: { material: { chemical_formula_hill: 'ZnO', chemical_formula_reduced: 'OZn', elements: ['O', 'Zn'] } }, ...overrides });
const nomadOptimade = (overrides = {}) => ({ chemical_formula_descriptive: 'ZnO', chemical_formula_reduced: 'OZn', nsites: 2,
  lattice_vectors: [[2.8, 0, 0], [0, 2.8, 0], [0, 0, 3.0]], dimension_types: [true, true, true],
  species_at_sites: ['oxygen', 'zinc'],
  species: [{ name: 'oxygen', chemical_symbols: ['O'], concentration: [1] }, { name: 'zinc', chemical_symbols: ['Zn'], concentration: [1] }],
  cartesian_site_positions: [[0, 0, 0], [1.4, 1.4, 1.5]], ...overrides });
const graphResponse = (overrides = {}) => jsonResponse({ entries: { [nomadEntryId]: { archive: { metadata: {
  entry_id: nomadEntryId, upload_id: nomadUploadId, license: 'CC BY 4.0', optimade: nomadOptimade(), ...overrides,
} } } } });

test('explicit selected NOMAD load uses one exact public Entry then its identity-bound Graph record', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
  const requests = [];
  const loaded = await client.loadSelectedNomadEntry(nomadEntryId, 'ZnO', { fetchImpl: async (url, init = {}) => {
    const parsed = new URL(String(url)); requests.push({ parsed, init });
    if (parsed.pathname.endsWith('/api/v1/entries/query')) return jsonResponse({ data: [nomadHit()] });
    if (parsed.pathname.endsWith('/api/v1/graph/query')) return graphResponse();
    throw new Error(`unexpected explicit selected-entry request ${parsed.href}`);
  } });
  assert.equal(requests.length, 2, 'the user-triggered selected path does not depend on an OPTIMADE failure');
  assert.equal(requests[0].parsed.pathname, '/prod/v1/api/v1/entries/query');
  assert.equal(JSON.parse(requests[0].init.body).owner, 'public');
  assert.deepEqual(JSON.parse(requests[0].init.body).query, { entry_id: nomadEntryId });
  assert.equal(requests[1].parsed.pathname, '/prod/v1/api/v1/graph/query');
  assert.equal(loaded.id, nomadEntryId);
  assert.equal(loaded.metadata.nativeUploadId, nomadUploadId);
  assert.equal(loaded.metadata.sourceLicense, 'CC BY 4.0');
  assert.equal(loaded.metadata.retrievalMode, 'NOMAD public Entries API + exact-entry Graph metadata.optimade');
});

test('explicit selected NOMAD load rejects Entry cardinality, identity, and formula mismatches before Graph', async (t) => {
  const cases = [
    ['zero match', [], 'exactly one'],
    ['duplicate hits', [nomadHit(), nomadHit({ upload_id: 'second-upload' })], 'exactly one'],
    ['wrong entry', [nomadHit({ entry_id: 'different-entry-00000000001' })], 'did not confirm'],
    ['different formula', [nomadHit({ results: { material: { chemical_formula_hill: 'Si', chemical_formula_reduced: 'Si', elements: ['Si'] } } })], 'formula did not match'],
  ];
  for (const [name, data, expected] of cases) await t.test(name, async () => {
    const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
    let requests = 0;
    await assert.rejects(client.loadSelectedNomadEntry(nomadEntryId, 'ZnO', { fetchImpl: async () => {
      requests++; return jsonResponse({ data });
    } }), new RegExp(expected, 'u'));
    assert.equal(requests, 1, 'an unverified Entry result must not trigger Graph geometry');
  });
});

test('explicit selected NOMAD load does not synthesize rights and stops after cancellation', async (t) => {
  await t.test('license absent', async () => {
    const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
    const loaded = await client.loadSelectedNomadEntry(nomadEntryId, 'ZnO', { fetchImpl: async url => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith('/entries/query')) return jsonResponse({ data: [nomadHit()] });
      return graphResponse({ license: null });
    } });
    assert.equal(loaded.metadata.sourceLicense, null);
    assert.equal(loaded.license, 'Review entry metadata');
  });
  await t.test('cancelled after Entry response', async () => {
    const client = createOptimadeClient(optimadeProviders['optimade-nomad']), controller = new AbortController();
    let requests = 0;
    await assert.rejects(client.loadSelectedNomadEntry(nomadEntryId, 'ZnO', { signal: controller.signal, fetchImpl: async () => {
      requests++; controller.abort(); return jsonResponse({ data: [nomadHit()] });
    } }), /cancel|abort/iu);
    assert.equal(requests, 1, 'cancellation between Entry and Graph must not continue retrieval');
  });
});

test('explicit selected NOMAD load rejects a Graph response not bound to the Entry upload', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
  let requests = 0;
  await assert.rejects(client.loadSelectedNomadEntry(nomadEntryId, 'ZnO', { fetchImpl: async url => {
    requests++;
    return new URL(String(url)).pathname.endsWith('/entries/query')
      ? jsonResponse({ data: [nomadHit()] }) : graphResponse({ upload_id: 'different-upload' });
  } }), /did not match the selected entry and upload identity/u);
  assert.equal(requests, 2);
});

test('NOMAD 5xx formula search falls back to public Entry and identity-matched Graph geometry', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
  const requests = [];
  const fetchImpl = async (url, init = {}) => {
    const parsed = new URL(url); requests.push({ url: parsed, init });
    if (parsed.pathname.endsWith('/optimade/v1/structures')) return new Response('upstream error', { status: 500 });
    if (parsed.pathname.endsWith('/api/v1/entries/query')) return jsonResponse({ data: [nomadHit()] });
    if (parsed.pathname.endsWith('/api/v1/graph/query')) return graphResponse();
    throw new Error(`unexpected request ${parsed.href}`);
  };
  const results = await client.search('ZnO', { fetchImpl });
  assert.equal(results.length, 1);
  assert.equal(results[0].id, nomadEntryId);
  assert.match(results[0].sourceUrl, /gui\/search\/entries\/entry\/id\//u);
  assert.match(results[0].metadata.retrievalMode, /public Entries API/u);
  assert.deepEqual(JSON.parse(requests[1].init.body).query, { 'results.material.chemical_formula_reduced': 'OZn' });
  assert.equal(JSON.parse(requests[1].init.body).owner, 'public');

  const loaded = await client.load(results[0].id, { fetchImpl });
  assert.equal(requests.length, 3, 'the cached Entry identity should go directly to one exact Graph read');
  assert.equal(new URL(requests[2].url).pathname, '/prod/v1/api/v1/graph/query');
  assert.equal(loaded.id, nomadEntryId);
  assert.equal(loaded.source, 'optimade-nomad');
  assert.equal(loaded.license, 'CC BY 4.0');
  assert.equal(loaded.metadata.nativeUploadId, nomadUploadId);
  assert.equal(loaded.metadata.siteCount, 2);
  assert.equal(loaded.metadata.geometryUnits, 'angstrom');
  assert.deepEqual(loaded.metadata.latticeVectors, nomadOptimade().lattice_vectors);
  assert.match(loaded.data, /O 0\.000000 0\.000000 0\.000000/u);
  assert.match(loaded.data, /Zn 1\.400000 1\.400000 1\.500000/u);
});

test('NOMAD Graph rejects a response from a different entry or upload', async (t) => {
  for (const [name, metadata] of [
    ['entry', { entry_id: '0000000000000000000000000000' }],
    ['upload', { upload_id: 'different-upload' }],
  ]) {
    await t.test(name, async () => {
      const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
      let calls = 0;
      const fetchImpl = async url => {
        calls++;
        const path = new URL(url).pathname;
        if (path.endsWith('/optimade/v1/structures')) return new Response('upstream error', { status: 500 });
        if (path.endsWith('/api/v1/entries/query')) return jsonResponse({ data: [nomadHit()] });
        const response = graphResponse();
        const json = await response.json();
        Object.assign(json.entries[nomadEntryId].archive.metadata, metadata);
        return jsonResponse(json);
      };
      const [result] = await client.search('ZnO', { fetchImpl });
      await assert.rejects(client.load(result.id, { fetchImpl }), /did not match the selected entry and upload identity/u);
      assert.equal(calls, 3);
    });
  }
});

test('NOMAD Graph rejects formula and malformed geometry instead of normalizing it', async (t) => {
  const cases = [
    ['formula', { ...nomadOptimade(), chemical_formula_reduced: 'Si' }, /formula did not match/u],
    ['invalid cell shape', { ...nomadOptimade(), lattice_vectors: [[1, 0], [0, 1], [0, 0, 1]] }, /valid 3×3/u],
    ['frame count', { ...nomadOptimade(), nsites: 3 }, /nsites does not match/u],
    ['missing position', { ...nomadOptimade(), cartesian_site_positions: [[0, 0, 0]] }, /invalid or missing Cartesian/u],
    ['unknown site species', { ...nomadOptimade(), species_at_sites: ['oxygen', 'unknown'] }, /unknown species/u],
  ];
  for (const [name, optimade, expected] of cases) await t.test(name, async () => {
    const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
    const fetchImpl = async url => {
      const path = new URL(url).pathname;
      if (path.endsWith('/optimade/v1/structures')) return new Response('upstream error', { status: 500 });
      if (path.endsWith('/api/v1/entries/query')) return jsonResponse({ data: [nomadHit()] });
      return jsonResponse({ entries: { [nomadEntryId]: { archive: { metadata: {
        entry_id: nomadEntryId, upload_id: nomadUploadId, license: 'CC BY 4.0', optimade,
      } } } } });
    };
    const [result] = await client.search('ZnO', { fetchImpl });
    await assert.rejects(client.load(result.id, { fetchImpl }), expected);
  });
});

test('NOMAD Graph preserves a valid nonperiodic Cartesian structure with singular-cell status', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
  const singular = { ...nomadOptimade(), lattice_vectors: [[1, 0, 0], [2, 0, 0], [0, 0, 1]] };
  const fetchImpl = async url => {
    const path = new URL(url).pathname;
    if (path.endsWith('/optimade/v1/structures')) return new Response('upstream error', { status: 500 });
    if (path.endsWith('/api/v1/entries/query')) return jsonResponse({ data: [nomadHit()] });
    return jsonResponse({ entries: { [nomadEntryId]: { archive: { metadata: {
      entry_id: nomadEntryId, upload_id: nomadUploadId, license: 'CC BY 4.0', optimade: singular,
    } } } } });
  };
  const [result] = await client.search('ZnO', { fetchImpl });
  const loaded = await client.load(result.id, { fetchImpl });
  assert.equal(loaded.metadata.providerCellStatus, 'unavailable');
  assert.equal(Object.hasOwn(loaded.metadata, 'latticeVectors'), false);
  assert.match(loaded.metadata.description, /singular/u);
  assert.match(loaded.data, /O 0\.000000 0\.000000 0\.000000/u);
});

test('NOMAD fallback is excluded for throttling, Retry-After, authorization, and network failures', async (t) => {
  const excluded = [
    ['429', () => new Response('slow down', { status: 429 })],
    ['500 with Retry-After', () => new Response('try later', { status: 500, headers: { 'Retry-After': '17' } })],
    ['500 with rate-reset metadata', () => new Response('capacity limited', { status: 500, headers: { 'X-RateLimit-Reset': '17' } })],
    ['401', () => new Response('auth required', { status: 401 })],
    ['403', () => new Response('denied', { status: 403 })],
    ['successful HTTP with invalid JSON', () => new Response('not-json', { status: 200, headers: { 'content-type': 'application/json' } })],
    ['network/no headers', () => { throw new Error('connection reset'); }],
  ];
  for (const [name, response] of excluded) await t.test(name, async () => {
    const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
    let calls = 0;
    await assert.rejects(client.search('ZnO', { fetchImpl: async () => { calls++; return response(); } }));
    assert.equal(calls, 1, 'an excluded failure must not start the public Entries request');
  });
  await t.test('caller cancellation', async () => {
    const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
    const controller = new AbortController();
    let calls = 0;
    await assert.rejects(client.search('ZnO', { signal: controller.signal, fetchImpl: async (_url, init) => {
      calls++;
      if (calls === 1) { controller.abort(); return new Response('upstream error', { status: 500 }); }
      if (init.signal.aborted) throw new DOMException('aborted', 'AbortError');
      return jsonResponse({ data: [nomadHit()] });
    } }));
    assert.equal(calls, 1, 'a cancelled load must not start the native fallback');
  });
});

test('NOMAD 5xx fallback returns no substitute when the public Entry result is not an exact formula match', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
  let calls = 0;
  await assert.rejects(client.search('ZnO', { fetchImpl: async url => {
    calls++;
    if (new URL(url).pathname.endsWith('/optimade/v1/structures')) return new Response('upstream error', { status: 500 });
    return jsonResponse({ data: [nomadHit({ results: { material: { chemical_formula_reduced: 'Si', elements: ['Si'] } } })] });
  } }), /no exact matching records/u);
  assert.equal(calls, 2);
});

test('explicit NOMAD identifier fallback revalidates the exact public entry before Graph geometry', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
  const requested = [];
  const fetchImpl = async (url, init = {}) => {
    const parsed = new URL(url); requested.push({ parsed, init });
    if (parsed.pathname.includes('/optimade/v1/structures/')) return new Response('upstream error', { status: 500 });
    if (parsed.pathname.endsWith('/api/v1/entries/query')) return jsonResponse({ data: [nomadHit()] });
    return graphResponse();
  };
  const loaded = await client.load(nomadEntryId, { fetchImpl });
  assert.equal(requested.length, 3);
  assert.equal(JSON.parse(requested[1].init.body).query.entry_id, nomadEntryId);
  assert.equal(loaded.id, nomadEntryId);
  assert.equal(loaded.metadata.nativeUploadId, nomadUploadId);
});

test('NOMAD phase queries do not invoke formula or exact-ID fallback', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
  let calls = 0;
  await assert.rejects(client.search('diamond', { fetchImpl: async () => { calls++; return new Response('upstream error', { status: 500 }); } }));
  assert.equal(calls, 1);
});

test('exact identifier search excludes unrelated and differently cased provider records', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
  const id = 'EntryCaseSensitive000001';
  let requestedFilter;
  const results = await client.search('id:' + id, { fetchImpl: async url => {
    requestedFilter = new URL(url).searchParams.get('filter');
    return jsonResponse({ data: [id, id.toLowerCase(), 'OtherEntry00000000000001'].map(recordId => ({
      id: recordId, attributes: { chemical_formula_reduced: 'SiO2', chemical_formula_descriptive: 'SiO2', nsites: 3 }
    })) });
  } });
  assert.equal(requestedFilter, 'id="' + id + '"');
  assert.deepEqual(results.map(result => result.id), [id]);
});
