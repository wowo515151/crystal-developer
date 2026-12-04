import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFormula, resolveQuery, sameFormula, sameMolecularFormula } from '../dataviewer/clients/query.mjs';
import * as pubchem from '../dataviewer/clients/pubchem.mjs';
import * as rcsb from '../dataviewer/clients/rcsb.mjs';
import { createOptimadeClient, optimadeProviders } from '../dataviewer/clients/optimade.mjs';
import { searchDatabases } from '../dataviewer/clients/index.mjs';

const jsonResponse = (value) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });

test('formula parsing requires valid element symbols and exact stoichiometric ratios', () => {
  assert.equal(parseFormula('SiO2').canonical, 'O2Si');
  assert.equal(sameFormula('SiO2', 'Si4O8'), true);
  assert.equal(sameMolecularFormula('C', 'C60'), false);
  assert.equal(sameMolecularFormula('H2O', 'H4O2'), false);
  assert.equal(sameFormula('SiO2', 'MgSiO3'), false);
  assert.equal(parseFormula('SiXx2'), null);
  assert.equal(parseFormula('SiO2garbage'), null);
  assert.equal(parseFormula('Fe0'), null);
  assert.equal(parseFormula('H2O-2'), null);
});

test('intent resolver keeps phase aliases, formulas, and digit-bearing identifiers distinct', () => {
  assert.equal(resolveQuery('Water').intent, 'name');
  assert.equal(resolveQuery('water').normalized, 'water');
  assert.equal(resolveQuery('H2O').intent, 'formula');
  assert.equal(resolveQuery('C').intent, 'formula');
  assert.equal(resolveQuery('diamond').phase.spaceGroupITNumber, 227);
  assert.equal(resolveQuery('graphite').phase.spaceGroupITNumber, 194);
  for (const term of ['iron', 'gold', 'water']) assert.notEqual(resolveQuery(term).intent, 'identifier');
  assert.equal(resolveQuery('1CRN').recordId, '1CRN');
  assert.deepEqual(resolveQuery('id:mv-31000000'), { text: 'id:mv-31000000', normalized: 'MV-31000000', intent: 'identifier', exact: true, related: false, recordId: 'mv-31000000' });
  assert.equal(resolveQuery('id:-85SBKElWDFDl0KF9B_ZNOdy3fSG').recordId, '-85SBKElWDFDl0KF9B_ZNOdy3fSG');
  assert.equal(resolveQuery('id:_85SBKElWDFDl0KF9B_ZNOdy3fSG').recordId, '_85SBKElWDFDl0KF9B_ZNOdy3fSG');
  assert.notEqual(resolveQuery('id:bad%20id').intent, 'identifier');
  assert.equal(resolveQuery('gold', { broadText: true }).intent, 'broad-text');
});

test('explicit OPTIMADE record IDs use a bounded exact-id search filter', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-matterverse']);
  let requestUrl;
  const result = await client.search('id:mv-31000000', { fetchImpl: async (url) => {
    requestUrl = new URL(url);
    return jsonResponse({ data: [{ id: 'mv-31000000', attributes: { chemical_formula_reduced: 'B2O4Pd', chemical_formula_descriptive: 'B2O4Pd', nsites: 28 } }] });
  } });
  assert.equal(requestUrl.searchParams.get('filter'), 'id="mv-31000000"');
  assert.equal(requestUrl.searchParams.get('page_limit'), '30');
  assert.equal(result.length, 1);
  assert.equal(result[0].id, 'mv-31000000');
});

test('Water name lookup returns only PubChem identity hits and never dispatches default RCSB text search', async () => {
  let rcsbCalled = false;
  const fetchImpl = async (url) => {
    if (url.includes('/compound/name/')) return jsonResponse({ IdentifierList: { CID: [962] } });
    if (url.includes('/property/')) return jsonResponse({ PropertyTable: { Properties: [{ CID: 962, Title: 'Water', IUPACName: 'water', MolecularFormula: 'H2O' }] } });
    if (url.includes('/cod/result')) return jsonResponse([{ file: '9000001', common_name: 'Water', formula: 'H2O' }]);
    rcsbCalled = true;
    throw new Error('unexpected text search');
  };
  const result = await searchDatabases('Water', { sourceIds: ['pubchem', 'rcsb-pdb', 'cod'], fetchImpl });
  assert.equal(result[0].id, '962');
  assert.equal(result[0].source, 'pubchem');
  assert.equal(result[1].source, 'cod');
  assert.equal(result[0].title, 'Water');
  assert.equal(result[0].metadata.formula, 'H2O');
  assert.equal(result[0].matchType, 'exact');
  const lower = await searchDatabases('water', { sourceIds: ['pubchem', 'rcsb-pdb', 'cod'], fetchImpl });
  assert.equal(lower[0].id, '962');
  assert.equal(rcsbCalled, false);
});

test('PubChem formula results are validated against genuine formula metadata', async () => {
  let step = 0;
  const result = await pubchem.search('H2O', { fetchImpl: async () => {
    step++;
    return step === 1
      ? jsonResponse({ IdentifierList: { CID: [962, 123] } })
      : jsonResponse({ PropertyTable: { Properties: [
        { CID: 962, Title: 'Water', MolecularFormula: 'H2O' },
        { CID: 123, Title: 'Hydrogen peroxide', MolecularFormula: 'H2O2' },
      ] } });
  } });
  assert.deepEqual(result.map((item) => item.id), ['962']);
});

test('aggregate formula ranking preserves PubChem provider order for equally exact CIDs', async () => {
  const result = await searchDatabases('H2O', { sourceIds: ['pubchem'], fetchImpl: async (url) => {
    if (url.includes('/fastformula/')) return jsonResponse({ IdentifierList: { CID: [962, 24602] } });
    return jsonResponse({ PropertyTable: { Properties: [
      { CID: 962, Title: 'Water', IUPACName: 'water', MolecularFormula: 'H2O' },
      { CID: 24602, Title: 'Deuterium Oxide', IUPACName: 'deuterium oxide', MolecularFormula: 'H2O' },
    ] } });
  } });
  assert.deepEqual(result.map(({ id }) => id), ['962', '24602']);
  assert.deepEqual(result.map(({ title }) => title), ['Water', 'Deuterium Oxide']);
});

test('PubChem name aliases retain canonical source titles while ranking genuine name lookup hits', async () => {
  const result = await searchDatabases('ethanoic acid', { sourceIds: ['pubchem'], fetchImpl: async (url) => {
    if (url.includes('/compound/name/')) return jsonResponse({ IdentifierList: { CID: [176] } });
    return jsonResponse({ PropertyTable: { Properties: [{ CID: 176, Title: 'Acetic acid', IUPACName: 'acetic acid', MolecularFormula: 'C2H4O2' }] } });
  } });
  assert.equal(result.length, 1);
  assert.equal(result[0].title, 'Acetic acid');
  assert.equal(result[0].metadata.matchedBy, 'PubChem name lookup');
  assert.equal(result[0].matchType, 'exact');
});

test('RCSB does not infer a PDB accession from four-letter words', async () => {
  let called = false;
  assert.deepEqual(await rcsb.search('gold', { fetchImpl: async () => { called = true; throw new Error('unexpected'); } }), []);
  assert.deepEqual(await rcsb.search('iron', { fetchImpl: async () => { called = true; throw new Error('unexpected'); } }), []);
  assert.equal(called, false);
  assert.equal((await rcsb.search('1CRN'))[0].id, '1CRN');
});

test('broad RCSB text hits are opt-in and remain in the separate related-results collection', async () => {
  let called = false;
  const result = await searchDatabases('carbonic anhydrase', {
    sourceIds: ['rcsb-pdb'], broadText: true,
    fetchImpl: async (_url, init) => {
      called = true;
      assert.equal(init.method, 'POST');
      return jsonResponse({ result_set: [{ identifier: '1ABC', score: 12 }, { identifier: '1CRN', score: 5 }] });
    },
  });
  assert.equal(called, true);
  assert.equal(result.length, 0);
  assert.equal(result.relatedResults.length, 2);
  assert.ok(result.relatedResults.every((item) => item.matchType === 'related'));
  assert.deepEqual(result.query, { intent: 'broad-text', exact: false, related: true, text: 'carbonic anhydrase' });
});

test('broad related hits survive partial failures when there are no exact matches', async () => {
  const result = await searchDatabases('carbonic anhydrase', {
    sourceIds: ['rcsb-pdb', 'pubchem'], broadText: true,
    fetchImpl: async (url) => {
      if (url.includes('search.rcsb.org')) return jsonResponse({ result_set: [{ identifier: '1ABC', score: 12 }] });
      throw new Error('PubChem unavailable');
    },
  });
  assert.equal(result.length, 0);
  assert.equal(result.relatedResults.length, 1);
  assert.equal(result.relatedResults[0].id, '1ABC');
  assert.deepEqual(result.errors.map((item) => item.source), ['pubchem']);
});

test('numeric PubChem CIDs resolve directly without network access', async () => {
  let called = false;
  const result = await pubchem.search('2244', { fetchImpl: async () => { called = true; throw new Error('unexpected'); } });
  assert.equal(result[0].id, '2244');
  assert.equal(called, false);
});

test('OPTIMADE filters and verifies exact formulas instead of matching element membership', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-aflow']);
  let request;
  const result = await client.search('SiO2', { fetchImpl: async (url) => {
    request = new URL(url);
    return jsonResponse({ data: [
      { id: 'quartz', attributes: { chemical_formula_reduced: 'SiO2', chemical_formula_descriptive: 'SiO2' } },
      { id: 'silicate', attributes: { chemical_formula_reduced: 'MgSiO3', chemical_formula_descriptive: 'MgSiO3' } },
      { id: 'wrong-stoich', attributes: { chemical_formula_reduced: 'SiO4', chemical_formula_descriptive: 'SiO4' } },
    ] });
  } });
  assert.match(request.searchParams.get('filter'), /chemical_formula_reduced=/u);
  assert.doesNotMatch(request.searchParams.get('filter'), /elements HAS/u);
  assert.deepEqual(result.map((item) => item.id), ['quartz']);
  await assert.rejects(client.search('SiO2garbage', { fetchImpl: async () => jsonResponse({ data: [] }) }), /invalid chemical formula/u);
});

test('aggregate formula ranking preserves element case and exact stoichiometric intent', async () => {
  const exactFormula = await searchDatabases('SiO2', { sourceIds: ['optimade-alexandria'], fetchImpl: async () => jsonResponse({ data: [
    { id: 'source-silica', attributes: { chemical_formula_reduced: 'SiO2', chemical_formula_descriptive: 'SiO2' } },
  ] }) });
  assert.equal(exactFormula.length, 1);
  assert.equal(exactFormula[0].matchType, 'exact');
  const exactElement = await searchDatabases('Si', { sourceIds: ['optimade-alexandria'], fetchImpl: async () => jsonResponse({ data: [
    { id: 'elemental-silicon', attributes: { chemical_formula_reduced: 'Si', chemical_formula_descriptive: 'Si' } },
    { id: 'silica-is-not-silicon', attributes: { chemical_formula_reduced: 'SiO2', chemical_formula_descriptive: 'SiO2' } },
  ] }) });
  assert.deepEqual(exactElement.map((item) => item.id), ['elemental-silicon']);
  assert.equal(exactElement[0].matchType, 'exact');
});

test('elemental carbon is exact composition but receives no automatic phase label', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-aflow']);
  const result = await client.search('C', { fetchImpl: async () => jsonResponse({ data: [
    { id: 'carbon-phase', attributes: { chemical_formula_reduced: 'C', chemical_formula_descriptive: 'C8' } },
    { id: 'carbon-oxide', attributes: { chemical_formula_reduced: 'CO', chemical_formula_descriptive: 'CO' } },
  ] }) });
  assert.deepEqual(result.map((item) => item.id), ['carbon-phase']);
  assert.equal(result[0].metadata.phaseIdentity, undefined);
});

test('diamond alias requires real Fd-3m elemental carbon with four-neighbor identity', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-oqmd']);
  const lattice = [[3.57, 0, 0], [0, 3.57, 0], [0, 0, 3.57]];
  const fractional = [[0, 0, 0], [0, .5, .5], [.5, 0, .5], [.5, .5, 0], [.25, .25, .25], [.25, .75, .75], [.75, .25, .75], [.75, .75, .25]];
  const diamond = { id: 'database-diamond-1', attributes: {
    chemical_formula_reduced: 'C', chemical_formula_descriptive: 'C8', nsites: 8, lattice_vectors: lattice,
    space_group_it_number: 227, species_at_sites: Array(8).fill('carbon'),
    species: [{ name: 'carbon', chemical_symbols: ['C'], concentration: [1] }],
    cartesian_site_positions: fractional.map((f) => f.map((v) => v * 3.57)),
  } };
  const falsePositive = { ...diamond, id: 'wrong-spacegroup', attributes: { ...diamond.attributes, space_group_it_number: 194 } };
  const result = await client.search('diamond', { fetchImpl: async () => jsonResponse({ data: [falsePositive, diamond] }) });
  assert.equal(result.length, 1);
  assert.equal(result[0].id, 'database-diamond-1');
  assert.equal(result[0].metadata.phaseIdentity, 'diamond');
  assert.equal(result[0].metadata.spaceGroupITNumber, 227);
  assert.match(result[0].title, /diamond/u);
});

test('Alexandria phase lookup uses its reported extension and only supported response fields', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-alexandria']);
  let requested;
  const a = 3.57;
  const diamond = { id: 'agm002050577', attributes: {
    chemical_formula_reduced: 'C', chemical_formula_descriptive: 'C2', nsites: 2, space_group_it_number: undefined,
    _alexandria_space_group: 227, lattice_vectors: [[0, a / 2, a / 2], [a / 2, 0, a / 2], [a / 2, a / 2, 0]],
    cartesian_site_positions: [[0, 0, 0], [a / 4, a / 4, a / 4]], species_at_sites: ['C', 'C'],
    species: [{ name: 'C', chemical_symbols: ['C'], concentration: [1] }],
  } };
  const result = await client.search('diamond', { fetchImpl: async (url) => { requested = new URL(url); return jsonResponse({ data: [diamond] }); } });
  assert.match(requested.searchParams.get('filter'), /_alexandria_space_group=227/u);
  assert.doesNotMatch(requested.searchParams.get('filter'), /space_group_it_number/u);
  assert.match(requested.searchParams.get('response_fields'), /_alexandria_space_group/u);
  assert.doesNotMatch(requested.searchParams.get('response_fields'), /fractional_site_positions/u);
  assert.equal(result[0].id, 'agm002050577');
  assert.equal(result[0].metadata.phaseIdentity, 'diamond');
});

test('graphite alias checks layered three-neighbor carbon identity and does not accept diamond', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-oqmd']);
  const a = 2.46, c = 6.70;
  const lattice = [[a, 0, 0], [-a / 2, a * Math.sqrt(3) / 2, 0], [0, 0, c]];
  const fractional = [[0, 0, 0], [1 / 3, 2 / 3, 0], [0, 0, .5], [2 / 3, 1 / 3, .5]];
  const graphite = { id: 'source-graphite', attributes: {
    chemical_formula_reduced: 'C', chemical_formula_descriptive: 'C4', nsites: 4, lattice_vectors: lattice,
    space_group_it_number: 194, species_at_sites: Array(4).fill('carbon'),
    species: [{ name: 'carbon', chemical_symbols: ['C'], concentration: [1] }],
    cartesian_site_positions: fractional.map((f) => [0, 1, 2].map((axis) => f[0] * lattice[0][axis] + f[1] * lattice[1][axis] + f[2] * lattice[2][axis])),
  } };
  const falsePositive = { ...graphite, id: 'not-graphite', attributes: { ...graphite.attributes, space_group_it_number: 227 } };
  const result = await client.search('graphite', { fetchImpl: async () => jsonResponse({ data: [falsePositive, graphite] }) });
  assert.equal(result.length, 1);
  assert.equal(result[0].id, 'source-graphite');
  assert.equal(result[0].metadata.phaseIdentity, 'graphite');
});
