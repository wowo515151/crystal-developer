import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { searchNomadPeriodicData, inspectNomadPeriodicData } from '../packages/sdk/src/nomad-periodic-data.mjs';
import { dispatchNomadDataAgent } from '../packages/sdk/src/nomad-data-agent.mjs';
import { qualifyNomadMgOPublic } from '../scripts/qualify-nomad-mgo-public.mjs';

// Authored responses shaped like the maintained NOMAD fixture. No live provider data.
const ids = ['AuthoredFixtureEntry000001', 'AuthoredFixtureEntry000002'];
const uploads = ['AuthoredFixtureUpload000001', 'AuthoredFixtureUpload000002'];
const supported = { id: 'AuthoredFixtureControl000001', uploadId: 'AuthoredFixtureUploadControl01' };
const allIds = [supported.id, ...ids], allUploads = [supported.uploadId, ...uploads];
const json = value => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
function fixture({ wrongUpload = false, rights = 'CC BY 4.0', axes = [1, 1, 1], onRequest = () => {}, magnesium = false, fractional = undefined, omitAxes = false } = {}) {
  const formula = magnesium ? 'MgO' : 'ZnO', reduced = magnesium ? 'MgO' : 'OZn';
  const metal = magnesium ? 'magnesium' : 'zinc';
  return async (url, init) => {
    const path = new URL(url).pathname, body = JSON.parse(init.body);
    onRequest(path, body);
    if (path.endsWith('/api/v1/entries/query')) {
      const selected = body.query.entry_id ? allIds.filter(id => id === body.query.entry_id) : ids;
      return json({ data: selected.map(id => ({ entry_id: id, upload_id: allUploads[allIds.indexOf(id)],
        results: { material: { chemical_formula_hill: formula, chemical_formula_reduced: reduced } } })) });
    }
    if (path.endsWith('/api/v1/graph/query')) {
      const id = Object.keys(body.entries)[0], index = allIds.indexOf(id);
      assert.ok(index >= 0);
      return json({ entries: { [id]: { archive: { metadata: { entry_id: id,
        upload_id: wrongUpload ? 'wrong-upload' : allUploads[index], license: rights, optimade: {
          chemical_formula_descriptive: formula, chemical_formula_reduced: reduced, nsites: 2,
          lattice_vectors: [[2.8, 0, 0], [0, 2.8, 0], [0, 0, 3]], ...(omitAxes ? {} : { dimension_types: axes }),
          species_at_sites: ['oxygen', metal], species: [
            { name: 'oxygen', chemical_symbols: ['O'], concentration: [1] },
            { name: metal, chemical_symbols: [magnesium ? 'Mg' : 'Zn'], concentration: [1] }],
          cartesian_site_positions: [[0, 0, 0], [1.4 + index * 0.1, 1.4, 1.5]],
          ...(fractional ? { fractional_site_positions: [[0, 0, 0], [fractional, 0.5, 0.5]] } : {})
        } } } } } });
    }
    throw Error('Unexpected endpoint');
  };
}
const command = async (method, arg, options) => JSON.parse(await dispatchNomadDataAgent(JSON.stringify({
  protocolVersion: 1, requestId: 'fixture:1', method, arguments: [arg]
}), options));

test('anonymous cohort verifies a supported input and reports safe cell diagnostics', async () => {
  const controlProbe = await inspectNomadPeriodicData({ query: { id: supported.id }, id: supported.id },
    { fetchImpl: fixture({ magnesium: true }) });
  const control = { ...supported, expectedDataSHA256: controlProbe.normalizedXYZSHA256, expectedSiteCount: controlProbe.record.metadata.siteCount,
    expectedDimensionTypes: controlProbe.record.metadata.dimensionTypes, expectedCoordinateUnits: controlProbe.record.metadata.coordinateUnits };
  const accepted = await qualifyNomadMgOPublic(fixture({ magnesium: true }), control);
  assert.equal(accepted.status, 'completed');
  assert.equal(accepted.records.length, 1);
  assert.equal(accepted.requests.length, 7);
  assert.equal(accepted.executionAuthority, false);
  assert.equal(accepted.supportedControl.status, 'verified');
  assert.equal(accepted.supportedControl.entrySHA256, createHash('sha256').update(control.id).digest('hex'));
  assert.equal(accepted.supportedControl.uploadSHA256, createHash('sha256').update(control.uploadId).digest('hex'));
  assert.equal(accepted.supportedControl.dataSHA256, control.expectedDataSHA256);
  assert.equal(accepted.selectionRule,
    'first lexical MgO ID distinct from the retained control on the first public page (maximum 20)');
  assert.equal(accepted.records[0].coordinateUnits, 'angstrom');
  assert.equal(accepted.records[0].id, undefined);
  const cases = [
    ['GRAPH_IDENTITY', metadata => { metadata.upload_id = 'private-diagnostic'; }],
    ['GRAPH_FORMULA', metadata => { metadata.optimade.chemical_formula_reduced = 'CaO'; }],
    ['GRAPH_SITE_ARRAYS', metadata => { metadata.optimade.species = null; }],
    ['LATTICE_MALFORMED', metadata => { metadata.optimade.lattice_vectors = [[1,0]]; }],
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
      if (body.entries?.[ids[0]]) mutate(body.entries[ids[0]].archive.metadata);
      return json(body);
    }, control);
    assert.equal(result.failure, code);
    assert.equal(result.selectionOrdinal, 1);
    assert.deepEqual(result.requests.map(row => row.status), [200,200,200,200,200,200,200]);
    assert.equal(result.records.length, 0);
    assert.ok(!JSON.stringify(result).includes('private-diagnostic') && !JSON.stringify(result).includes(ids[0]));
    if (code.startsWith('LATTICE_')) {
      assert.equal(result.diagnostic.latticeVectors, code === 'LATTICE_OMITTED' ? 'omitted'
        : code === 'LATTICE_NULL' ? 'null' : code === 'LATTICE_MALFORMED' ? 'present-malformed' : 'present-but-unusable');
      assert.equal(result.diagnostic.coordinateUnits, 'angstrom');
      assert.equal(result.diagnostic.cellUnits, 'implicit-angstrom; no separate OPTIMADE unit field');
      assert.equal(result.diagnostic.entryUploadMatch, true);
      assert.deepEqual(result.diagnostic.schemaFields, {
        chemical_formula_reduced: 'matched-to-Entries', nsites: 'matched-to-normalized-sites',
        lattice_vectors: result.diagnostic.latticeVectors, dimension_types: 'three-periodic-axes',
        cartesian_site_positions: 'accepted-by-normalizer', species_at_sites: 'accepted-by-normalizer', species: 'accepted-by-normalizer'
      });
      assert.ok(!JSON.stringify(result.diagnostic).includes(ids[0]) && !JSON.stringify(result.diagnostic).includes(uploads[0]));
    }
    if (code.startsWith('LATTICE_')) {
      const fetchImpl = async (url, init) => {
        const body = await (await local(url, init)).json();
        if (body.entries?.[ids[0]]) mutate(body.entries[ids[0]].archive.metadata);
        return json(body);
      };
      const reply = await command('nomad.data.inspect', { query: { id: ids[0] }, id: ids[0] }, { fetchImpl });
      assert.equal(reply.ok, false);
      assert.equal(reply.error.code, 'VALIDATION_FAILED');
      assert.equal(Object.hasOwn(reply, 'value'), false);
      assert.equal(reply.error.reason, code);
    }
  }
  const dimensionCases = [
    [[1, 0, 1], 'present-but-not-3d'],
    [[1, 2, 1], 'missing-or-invalid'],
    [null, 'missing-or-invalid']
  ];
  for (const [axes, expectedState] of dimensionCases) {
    const local = fixture({ magnesium: true });
    const result = await qualifyNomadMgOPublic(async (url, init) => {
      const body = await (await local(url, init)).json();
      const metadata = body.entries?.[ids[0]]?.archive?.metadata;
      if (metadata) {
        metadata.optimade.lattice_vectors = null;
        if (axes === null) delete metadata.optimade.dimension_types;
        else metadata.optimade.dimension_types = axes;
      }
      return json(body);
    }, control);
    assert.equal(result.failure, 'LATTICE_NULL');
    assert.equal(result.diagnostic.dimensionTypes, expectedState);
    assert.equal(result.diagnostic.schemaFields.dimension_types, expectedState);
    assert.equal(result.diagnostic.dimensionTypes, result.diagnostic.schemaFields.dimension_types);
    assert.ok(!JSON.stringify(result).includes(ids[0]) && !JSON.stringify(result).includes(uploads[0]));
  }
  const empty = await qualifyNomadMgOPublic(async (url, init) => {
    const body = JSON.parse(init.body);
    if (new URL(url).pathname.endsWith('/graph/query') || body.query?.entry_id)
      return fixture({ magnesium: true })(url, init);
    return json({ data: [] });
  }, control);
  assert.equal(empty.failure, 'EMPTY_PUBLIC_PAGE');
  assert.equal(empty.requests.length, 4);
  const refused = await qualifyNomadMgOPublic(async (url, init) => {
    const body = JSON.parse(init.body);
    if (new URL(url).pathname.endsWith('/graph/query') || body.query?.entry_id)
      return fixture({ magnesium: true })(url, init);
    throw Object.assign(Error('private-diagnostic'), { kind: 'private-diagnostic' });
  }, control);
  assert.ok(!JSON.stringify(refused).includes('private-diagnostic'));
  assert.equal(refused.requests.length, 4);

  const rightsDenied = await qualifyNomadMgOPublic(async (url, init) => {
    const body = await (await fixture({ magnesium: true })(url, init)).json();
    if (body.entries?.[ids[0]]) body.entries[ids[0]].archive.metadata.license = 'Review entry metadata';
    return json(body);
  }, control);
  assert.equal(rightsDenied.status, 'stopped');
  assert.equal(rightsDenied.failure, 'RIGHTS_UNCONFIRMED');
  assert.equal(rightsDenied.supportedControl.status, 'verified');
  assert.equal(rightsDenied.selectedIds, undefined);
  assert.equal(rightsDenied.selectedIdsSHA256.length, 1);
  assert.equal(rightsDenied.records[0].entrySHA256, createHash('sha256').update(ids[0]).digest('hex'));
  assert.equal(rightsDenied.records[0].uploadSHA256, createHash('sha256').update(uploads[0]).digest('hex'));
  assert.ok(!JSON.stringify(rightsDenied).includes(ids[0]) && !JSON.stringify(rightsDenied).includes(uploads[0]));
  assert.equal(rightsDenied.requests.length, 7);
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

test('SDK and serialized agent preserve optional fractional precision and report missing periodic declarations', async () => {
  const query = { id: ids[0] }, id = ids[0];
  const first = await inspectNomadPeriodicData({ query, id }, { fetchImpl: fixture({ fractional: 1.5 / 2.8 + 0.0000001 }) });
  const agent = await command('nomad.data.inspect', { query, id }, { fetchImpl: fixture({ fractional: 1.5 / 2.8 + 0.0000001 }) });
  const second = await inspectNomadPeriodicData({ query, id }, { fetchImpl: fixture({ fractional: 1.5 / 2.8 + 0.0000002 }) });
  assert.equal(agent.ok, true);
  assert.equal(agent.value.record.data, first.record.data);
  assert.deepEqual(agent.value.record.metadata.sourceGeometryBinding, first.record.metadata.sourceGeometryBinding);
  assert.equal(first.record.data, second.record.data);
  assert.notDeepEqual(first.record.metadata.sourceGeometryBinding.fractionalPositions,
    second.record.metadata.sourceGeometryBinding.fractionalPositions);
  assert.equal(first.record.metadata.sourceGeometryBinding.dualRepresentationCheck.status, 'consistent-within-tolerance');
  const missingAxes = await inspectNomadPeriodicData({ query, id }, { fetchImpl: fixture({ omitAxes: true, fractional: 1.5 / 2.8 }) });
  assert.equal(missingAxes.record.metadata.sourceGeometryBinding.periodicAxes, null);
  assert.equal(missingAxes.record.metadata.sourceGeometryBinding.periodicAxesStatus, 'not-supplied');
  assert.equal(missingAxes.eligibility.periodic3D, false);
  assert.equal(missingAxes.record.metadata.sourceGeometryBinding.sourceOrigin.status, 'not-supplied-by-OPTIMADE-attributes');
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
