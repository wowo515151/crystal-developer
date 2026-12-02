import test from 'node:test';
import assert from 'node:assert/strict';
import { createOptimadeClient, optimadeProviders } from '../dataviewer/clients/optimade.mjs';

const jsonResponse = (value) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });

const siRecord = (lattice = [[1, 0, 0], [2, 0, 0], [0, 0, 1]]) => ({
  data: [{ id: 'jarvis-si-record', attributes: {
    chemical_formula_descriptive: 'Si', chemical_formula_reduced: 'Si', nsites: 1,
    lattice_vectors: lattice, cartesian_site_positions: [[0.25, 0.5, 0.75]],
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

test('fractional positions are not converted through a singular provider lattice', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-jarvis']);
  const payload = siRecord();
  delete payload.data[0].attributes.cartesian_site_positions;
  payload.data[0].attributes.fractional_site_positions = [[0.25, 0.5, 0.75]];

  await assert.rejects(client.load('jarvis-si-record', { fetchImpl: async () => jsonResponse(payload) }), /invalid or missing atom positions/u);
});
