import test from 'node:test';
import assert from 'node:assert/strict';
import { searchPubChemMolecules, loadPubChemMolecule, loadPubChemDepiction } from '../apps/web/owned-workbench/pubchem-lookup.mjs';

const json = value => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
const sdf = cid => 'Test compound\nPubChem\n\n  1  0  0  0  0  0            999 V2000\n'
  + '    0.0000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0\n'
  + 'M  END\n> <PUBCHEM_COMPOUND_CID>\n' + cid + '\n\n$$$$\n';

test('CID lookup is local until selection; formula results require exact molecular formula', async () => {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push(url); assert.equal(init.credentials, 'omit'); assert.equal(init.redirect, 'error');
    if (url.endsWith('/cids/JSON')) return json({ IdentifierList: { CID: [962, 123] } });
    return json({ PropertyTable: { Properties: [
      { CID: 962, Title: 'Water', MolecularFormula: 'H2O' }, { CID: 123, Title: 'Other', MolecularFormula: 'H4O2' },
    ] } });
  };
  const direct = await searchPubChemMolecules('962', { fetchImpl });
  assert.equal(direct[0].id, '962'); assert.equal(requests.length, 0);
  const found = await searchPubChemMolecules('H2O', { fetchImpl });
  assert.deepEqual(found.map(row => row.id), ['962']);
  assert.deepEqual(requests, [
    'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/fastformula/H2O/cids/JSON',
    'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/962,123/property/Title,IUPACName,MolecularFormula/JSON',
  ]);
});

test('selected CID retains source and explicitly distinguishes 2D fallback from 3D', async () => {
  const requests = [];
  const result = await loadPubChemMolecule('962', { fetchImpl: async (url, init) => {
    requests.push(url); assert.equal(init.credentials, 'omit'); assert.equal(init.redirect, 'error');
    return requests.length === 1 ? new Response('', { status: 404 }) : new Response(sdf('962'));
  } });
  assert.deepEqual(requests.map(url => new URL(url).search), ['?record_type=3d', '?record_type=2d']);
  assert.equal(result.metadata.geometryDimension, 2);
  assert.match(result.metadata.coordinateUnits, /not physical 3D/u);
  assert.equal(result.sourceUrl, 'https://pubchem.ncbi.nlm.nih.gov/compound/962');
  assert.match(result.identityCheck, /Embedded CID matches/u);
  assert.equal(result.data, sdf('962'));
});

test('invalid, mismatched, oversized and throttled records fail without extra requests', async () => {
  let calls = 0;
  const noFetch = async () => { calls++; throw new Error('unexpected'); };
  for (const query of ['../x', 'id:abc', '0', 'diamond', 'water?x']) await assert.rejects(() => searchPubChemMolecules(query, { fetchImpl: noFetch }));
  await assert.rejects(() => loadPubChemMolecule('962/evil', { fetchImpl: noFetch }));
  assert.equal(calls, 0);
  await assert.rejects(() => loadPubChemMolecule('962', { fetchImpl: async () => new Response(sdf('123')) }), /CID/u);
  const unknown = await loadPubChemMolecule('962', { fetchImpl: async () => new Response('M  END\n$$$$\n') });
  assert.match(unknown.identityCheck, /embedded CID unavailable/u);
  await assert.rejects(() => loadPubChemMolecule('962', { fetchImpl: async () =>
    new Response('x', { headers: { 'content-length': '4194305' } }) }), /byte limit/u);
});

test('selected CID depiction uses bounded PNG bytes and retains endpoint-only identity', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aX8AAAAASUVORK5CYII=', 'base64');
  const requests = [];
  const result = await loadPubChemDepiction('2244', { fetchImpl: async (url, init) => {
    requests.push(url);
    assert.equal(init.credentials, 'omit'); assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Accept, 'image/png');
    return new Response(png, { headers: { 'content-type': 'image/png' } });
  } });
  assert.deepEqual(requests, ['https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/2244/PNG?record_type=2d&image_size=300x300']);
  assert.deepEqual(Buffer.from(result.data), png);
  assert.equal(result.width, 1); assert.equal(result.height, 1);
  assert.equal(result.cid, '2244'); assert.equal(result.mediaType, 'image/png');
  assert.equal(result.sourceUrl, 'https://pubchem.ncbi.nlm.nih.gov/compound/2244');
  assert.match(result.identityCheck, /endpoint only/u);
});

test('depiction rejects invalid CID, media, size, header and dimensions', async () => {
  let calls = 0;
  await assert.rejects(() => loadPubChemDepiction('../2244', { fetchImpl: async () => { calls++; } }));
  assert.equal(calls, 0);
  const reply = (body, type, headers = {}) => async () => new Response(body, { headers: { 'content-type': type, ...headers } });
  await assert.rejects(() => loadPubChemDepiction('2244', { fetchImpl: reply('<svg/>', 'image/svg+xml') }), /media type/u);
  await assert.rejects(() => loadPubChemDepiction('2244', { fetchImpl: reply('<html/>', 'image/png') }), /PNG header/u);
  await assert.rejects(() => loadPubChemDepiction('2244', { fetchImpl: reply('x', 'image/png', { 'content-length': '512001' }) }), /byte limit/u);
  const header = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aX8AAAAASUVORK5CYII=', 'base64');
  header.writeUInt32BE(301, 16);
  await assert.rejects(() => loadPubChemDepiction('2244', { fetchImpl: reply(header, 'image/png') }), /dimensions/u);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(() => loadPubChemDepiction('2244', { signal: controller.signal, fetchImpl: async () => { calls++; } }));
  assert.equal(calls, 0);
});

test('a long provider reset is retained without a new request or a shortened cooldown', async () => {
  let calls = 0;
  const noFetch = async () => { calls++; throw new Error('unexpected'); };
  await assert.rejects(() => loadPubChemMolecule('962', { fetchImpl: async () => {
    calls++; return new Response('', { status: 429, headers: { 'x-ratelimit-reset': '172800' } });
  } }), error => error.kind === 'rate-limit' && error.retryAfterMs === 172800000);
  await assert.rejects(() => loadPubChemMolecule('962', { fetchImpl: noFetch }),
    error => error.kind === 'rate-limit' && error.retryAfterMs > 86400000);
  assert.equal(calls, 1);
});
