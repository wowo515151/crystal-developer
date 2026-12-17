import test from 'node:test';
import assert from 'node:assert/strict';
import { searchChoices, matchesLoadedEntry } from '../dataviewer/nomad-inspection.mjs';
import { createOptimadeClient, optimadeProviders } from '../dataviewer/clients/optimade.mjs';

// Synthetic summaries and identities, not provider records.
const id = 'A'.repeat(20), other = 'B'.repeat(20);
const summary = (overrides = {}) => ({ id, source: 'optimade-nomad',
  metadata: { reducedFormula: 'ZnO', uploadId: 'test-upload', siteCount: 2 }, ...overrides });
const loaded = (overrides = {}) => ({ id, source: 'optimade-nomad',
  sourceUrl: 'https://nomad-lab.eu/prod/v1/gui/search/entries/entry/id/' + id,
  metadata: { chemicalFormulaReduced: 'OZn', nativeUploadId: 'test-upload' }, ...overrides });

test('formula summaries preserve exact identity and do not invent upload or site metadata', () => {
  const choices = searchChoices([summary(), summary({ id: other, metadata: { chemicalFormula: 'OZn' } })], 'OZn');
  assert.deepEqual(choices, [
    { id, formula: 'ZnO', uploadId: 'test-upload', siteCount: 2 },
    { id: other, formula: 'OZn', uploadId: null, siteCount: null },
  ]);
  assert.ok(choices.every(Object.isFrozen));
});
test('ambiguous, malformed, mismatched or other-source summaries cannot be selected', () => {
  assert.deepEqual(searchChoices([summary(), summary(), summary({ id: 'bad' }),
    summary({ id: other, source: 'other' }), summary({ id: 'C'.repeat(20), metadata: { reducedFormula: 'Si' } }),
    summary({ id: 'D'.repeat(20), metadata: { reducedFormula: { canonical: 'OZn' } } }),
    summary({ id: 'E'.repeat(20), metadata: { reducedFormula: 'OZn', uploadId: '' } })], 'OZn'), []);
  assert.deepEqual(searchChoices([summary()], 'not a formula'), []);
  assert.equal(searchChoices([...Array.from({ length: 20 }, (_, i) => summary({ id: String(i) })),
    summary()], 'OZn').length, 0);
});
test('loaded identity must match exact source URL, formula and any selected upload', () => {
  assert.equal(matchesLoadedEntry(loaded(), id, 'ZnO', 'test-upload'), true);
  assert.equal(matchesLoadedEntry(loaded(), id, '', null), true);
  for (const record of [loaded({ id: other }), loaded({ source: 'other' }),
    loaded({ sourceUrl: 'https://nomad-lab.eu.evil/prod/v1/gui/search/entries/entry/id/' + id }),
    loaded({ sourceUrl: loaded().sourceUrl + '?x=1' }),
    loaded({ metadata: { chemicalFormulaReduced: 'Si', nativeUploadId: 'test-upload' } }),
    loaded({ metadata: { chemicalFormulaReduced: 'OZn', nativeUploadId: 'other' } })]) {
    assert.equal(matchesLoadedEntry(record, id, 'OZn', 'test-upload'), false);
  }
});

test('formula search uses one bounded public Entries query and retains upload identity', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ data: [{ entry_id: id, upload_id: 'test-upload',
      results: { material: { chemical_formula_hill: 'ZnO', chemical_formula_reduced: 'OZn', nsites: 2 } } }] }),
    { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const rows = await client.searchPublicNomadFormula('ZnO', { fetchImpl });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://nomad-lab.eu/prod/v1/api/v1/entries/query');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.credentials, 'omit');
  assert.equal(calls[0].options.redirect, 'error');
  const body = JSON.parse(calls[0].options.body);
  assert.equal(body.owner, 'public');
  assert.deepEqual(body.query, { 'results.material.chemical_formula_reduced': 'OZn' });
  assert.equal(body.pagination.page_size, 20);
  assert.equal(searchChoices(rows, 'ZnO')[0].uploadId, 'test-upload');
});

test('formula search stops on denial or invalid input without fallback', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
  let calls = 0;
  const fetchImpl = async () => { calls++; return new Response('', { status: 403 }); };
  await assert.rejects(client.searchPublicNomadFormula('ZnO', { fetchImpl }), /access denied/);
  assert.equal(calls, 1);
  await assert.rejects(client.searchPublicNomadFormula('invalid formula', { fetchImpl }), TypeError);
  assert.equal(calls, 1);
});

function selectedEntryFixture() {
  const calls = [];
  const json = value => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (url === 'https://nomad-lab.eu/prod/v1/api/v1/entries/query') {
      return json({ data: [{ entry_id: id, upload_id: 'current-upload',
        results: { material: { chemical_formula_hill: 'ZnO', chemical_formula_reduced: 'OZn' } } }] });
    }
    if (url === 'https://nomad-lab.eu/prod/v1/api/v1/graph/query') {
      return json({ entries: { [id]: { archive: { metadata: { entry_id: id, upload_id: 'current-upload', license: 'CC BY 4.0',
        optimade: { chemical_formula_descriptive: 'ZnO', chemical_formula_reduced: 'OZn', nsites: 2,
          lattice_vectors: [[2, 0, 0], [0, 2, 0], [0, 0, 2]], dimension_types: [1, 1, 1],
          species_at_sites: ['O', 'Zn'], species: [
            { name: 'O', chemical_symbols: ['O'], concentration: [1] },
            { name: 'Zn', chemical_symbols: ['Zn'], concentration: [1] },
          ], cartesian_site_positions: [[0, 0, 0], [1, 1, 1]] } } } } } });
    }
    throw new Error('Unexpected fixture request');
  };
  return { calls, fetchImpl };
}

test('selected upload mismatch stops before Graph', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
  const { calls, fetchImpl } = selectedEntryFixture();
  await assert.rejects(client.loadSelectedNomadEntry(id, 'OZn', { expectedUploadId: 'previous-upload', fetchImpl }), /upload did not match/);
  assert.equal(calls.length, 1);
  assert.equal(JSON.parse(calls[0].options.body).query.entry_id, id);
  await assert.rejects(client.loadSelectedNomadEntry(id, 'OZn', { expectedUploadId: '', fetchImpl }), TypeError);
  assert.equal(calls.length, 1);
});

test('selected upload matching and direct selected entry retain the bound Graph path', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
  for (const expectedUploadId of ['current-upload', undefined]) {
    const { calls, fetchImpl } = selectedEntryFixture();
    const record = await client.loadSelectedNomadEntry(id, 'OZn', { expectedUploadId, fetchImpl });
    assert.equal(calls.length, 2);
    assert.equal(calls[1].url, 'https://nomad-lab.eu/prod/v1/api/v1/graph/query');
    assert.equal(record.id, id);
    assert.equal(record.metadata.nativeUploadId, 'current-upload');
  }
});
