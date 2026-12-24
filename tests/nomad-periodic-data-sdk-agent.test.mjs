import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { searchNomadPeriodicData, inspectNomadPeriodicData } from '../packages/sdk/src/nomad-periodic-data.mjs';
import { dispatchNomadDataAgent } from '../packages/sdk/src/nomad-data-agent.mjs';
import { qualifyNomadMgOPublic } from '../scripts/qualify-nomad-mgo-public.mjs';

// Authored responses shaped like the maintained NOMAD fixture. No live provider data.
const ids = ['AuthoredFixtureEntry000001', 'AuthoredFixtureEntry000002'];
const uploads = ['AuthoredFixtureUpload000001', 'AuthoredFixtureUpload000002'];
const json = value => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
function fixture({ wrongUpload = false, rights = 'CC BY 4.0', axes = [1, 1, 1], onRequest = () => {}, magnesium = false } = {}) {
  const formula = magnesium ? 'MgO' : 'ZnO', reduced = magnesium ? 'MgO' : 'OZn';
  const metal = magnesium ? 'magnesium' : 'zinc';
  return async (url, init) => {
    const path = new URL(url).pathname, body = JSON.parse(init.body);
    onRequest(path, body);
    if (path.endsWith('/api/v1/entries/query')) {
      const selected = body.query.entry_id ? ids.filter(id => id === body.query.entry_id) : ids;
      return json({ data: selected.map(id => ({ entry_id: id, upload_id: uploads[ids.indexOf(id)],
        results: { material: { chemical_formula_hill: formula, chemical_formula_reduced: reduced } } })) });
    }
    if (path.endsWith('/api/v1/graph/query')) {
      const id = Object.keys(body.entries)[0], index = ids.indexOf(id);
      assert.ok(index >= 0);
      return json({ entries: { [id]: { archive: { metadata: { entry_id: id,
        upload_id: wrongUpload ? 'wrong-upload' : uploads[index], license: rights, optimade: {
          chemical_formula_descriptive: formula, chemical_formula_reduced: reduced, nsites: 2,
          lattice_vectors: [[2.8, 0, 0], [0, 2.8, 0], [0, 0, 3]], dimension_types: axes,
          species_at_sites: ['oxygen', metal], species: [
            { name: 'oxygen', chemical_symbols: ['O'], concentration: [1] },
            { name: metal, chemical_symbols: [magnesium ? 'Mg' : 'Zn'], concentration: [1] }],
          cartesian_site_positions: [[0, 0, 0], [1.4 + index * 0.1, 1.4, 1.5]]
        } } } } } });
    }
    throw Error('Unexpected endpoint');
  };
}
const command = async (method, arg, options) => JSON.parse(await dispatchNomadDataAgent(JSON.stringify({
  protocolVersion: 1, requestId: 'fixture:1', method, arguments: [arg]
}), options));

test('anonymous cohort stops on a precise, non-disclosing response boundary', async () => {
  const accepted = await qualifyNomadMgOPublic(fixture({ magnesium: true }));
  assert.equal(accepted.status, 'completed');
  assert.equal(accepted.records.length, 2);
  assert.equal(accepted.requests.length, 7);
  assert.equal(accepted.executionAuthority, false);
  const cases = [
    ['GRAPH_IDENTITY', metadata => { metadata.upload_id = 'private-diagnostic'; }],
    ['GRAPH_FORMULA', metadata => { metadata.optimade.chemical_formula_reduced = 'CaO'; }],
    ['GRAPH_SITE_ARRAYS', metadata => { metadata.optimade.species = null; }],
    ['GRAPH_LATTICE', metadata => { metadata.optimade.lattice_vectors = [[1,0]]; }],
    ['GRAPH_POSITIONS', metadata => { metadata.optimade.cartesian_site_positions = null; }],
    ['GRAPH_SITE_COUNT', metadata => { metadata.optimade.nsites = 3; }],
    ['GRAPH_SPECIES', metadata => { metadata.optimade.species[0].concentration = [0.4]; }],
    ['GRAPH_SITE_LABEL', metadata => { metadata.optimade.species_at_sites[0] = 'private-diagnostic'; }],
    ['GRAPH_STOICHIOMETRY', metadata => { metadata.optimade.species[0].chemical_symbols = ['Al']; }],
    ['LATTICE_NULL', metadata => { metadata.optimade.lattice_vectors = null; }],
    ['LATTICE_OMITTED', metadata => { delete metadata.optimade.lattice_vectors; }],
    ['LATTICE_UNUSABLE', metadata => { metadata.optimade.lattice_vectors[2] = [0,0,0]; }]
  ];
  for (const [code, mutate] of cases) {
    const local = fixture({ magnesium: true });
    const result = await qualifyNomadMgOPublic(async (url, init) => {
      const body = await (await local(url, init)).json();
      if (body.entries) mutate(body.entries[ids[0]].archive.metadata);
      return json(body);
    });
    assert.equal(result.failure, code);
    assert.equal(result.selectionOrdinal, 1);
    assert.deepEqual(result.requests.map(row => row.status), [200,200,200,200]);
    assert.equal(result.records.length, 0);
    assert.ok(!JSON.stringify(result).includes('private-diagnostic') && !JSON.stringify(result).includes(ids[0]));
    if (code.startsWith('LATTICE_')) {
      const fetchImpl = async (url, init) => {
        const body = await (await local(url, init)).json();
        if (body.entries) mutate(body.entries[ids[0]].archive.metadata);
        return json(body);
      };
      const reply = await command('nomad.data.inspect', { query: { id: ids[0] }, id: ids[0] }, { fetchImpl });
      assert.equal(reply.ok, false);
      assert.equal(reply.error.code, 'VALIDATION_FAILED');
      assert.equal(reply.error.reason, code);
      assert.equal(Object.hasOwn(reply, 'value'), false);
    }
  }
  const empty = await qualifyNomadMgOPublic(async () => json({ data: [] }));
  assert.equal(empty.failure, 'EMPTY_PUBLIC_PAGE');
  assert.equal(empty.requests.length, 1);
  const refused = await qualifyNomadMgOPublic(async () => { throw Object.assign(Error('private-diagnostic'), { kind: 'private-diagnostic' }); });
  assert.ok(!JSON.stringify(refused).includes('private-diagnostic'));
  assert.equal(refused.requests.length, 1);
});

test('explicit selections retain distinct identities, source declarations and normalized hashes', async () => {
  const options = { fetchImpl: fixture() }, query = { formula: 'ZnO' };
  const found = await searchNomadPeriodicData(query, options);
  assert.deepEqual(found.results.map(row => row.id), ids);
  assert.equal(found.selectionRequired, true);
  const results = [];
  for (const id of ids) {
    const native = await inspectNomadPeriodicData({ query, id }, options);
    const agent = await command('nomad.data.inspect', { query, id }, options);
    assert.equal(agent.ok, true);
    assert.equal(agent.value.normalizedXYZSHA256, native.normalizedXYZSHA256);
    assert.equal(native.normalizedXYZSHA256, createHash('sha256').update(native.record.data).digest('hex'));
    assert.equal(native.record.metadata.nativeUploadId, uploads[ids.indexOf(id)]);
    assert.equal(native.eligibility.periodic3D, true);
    assert.equal(native.eligibility.sourceDeclaredRightsEligible, true);
    assert.equal(native.eligibility.executionAuthorized, false);
    results.push(native);
  }
  assert.notEqual(results[0].normalizedXYZSHA256, results[1].normalizedXYZSHA256);
  const byId = await command('nomad.data.search', { id: ids[1] }, options);
  assert.deepEqual(byId.value.results.map(row => row.id), [ids[1]]);
});

test('negative identity, rights, dimensionality and late cancellation remain inert', async () => {
  const query = { formula: 'ZnO' }, id = ids[0];
  await assert.rejects(() => inspectNomadPeriodicData({ query, id: 'UnknownFixtureEntry000001' }, { fetchImpl: fixture() }));
  await assert.rejects(() => inspectNomadPeriodicData({ query, id }, { fetchImpl: fixture({ wrongUpload: true }) }));
  const denied = await inspectNomadPeriodicData({ query: { id }, id }, { fetchImpl: fixture({ rights: 'Review entry metadata', axes: [1, 0, 1] }) });
  assert.equal(denied.eligibility.periodic3D, false);
  assert.equal(denied.eligibility.sourceDeclaredRightsEligible, false);
  const controller = new AbortController();
  const cancelled = await command('nomad.data.search', query, { signal: controller.signal,
    fetchImpl: fixture({ onRequest: () => controller.abort() }) });
  assert.equal(cancelled.ok, false); assert.equal(cancelled.error.code, 'CANCELLED');
  const invalid = await command('nomad.data.inspect', { query: { id }, id: ids[1] }, { fetchImpl: fixture() });
  assert.equal(invalid.ok, false);
});
