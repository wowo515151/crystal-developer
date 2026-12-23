import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { search } from '../dataviewer/clients/pubchem.mjs';
import { inspectCodCrystal } from '../packages/data/src/cod-crystal-lookup.mjs';

const json = value => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
const cod = () => json({ data: { type: 'structures', id: '1234567', attributes: { chemical_formula_reduced: 'MgO' } } });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

test('owned workbench pins the shared provider modules', () => {
  const manifest = JSON.parse(readFileSync('scripts/owned-workbench-manifest.json', 'utf8'));
  for (const path of ['dataviewer/clients/provider-pacing.mjs', 'dataviewer/clients/pubchem-pacing.mjs',
    'packages/data/src/cod-crystal-lookup.mjs']) {
    const pin = manifest.modules.find(item => item.path === path);
    const hash = createHash('sha256').update(readFileSync(path, 'utf8').replaceAll('\r\n', '\n')).digest('hex');
    assert.equal(pin?.sha256, hash);
  }
});

test('real adapters share provider-specific pacing with authored HTTP responses', async () => {
  const calls = { pubchem: [], cod: [] };
  let pubchemMode = 'limited', codMode = 'ok';
  const pubchemFetch = async (url, init) => {
    calls.pubchem.push(Date.now());
    assert.equal(init.credentials, 'omit'); assert.equal(init.redirect, 'error');
    if (pubchemMode === 'limited') return new Response(null, { status: 429, headers: { 'retry-after': '1' } });
    if (url.includes('/property/')) return json({ PropertyTable: { Properties: [{ CID: 962, Title: 'Water', MolecularFormula: 'H2O' }] } });
    return json({ IdentifierList: { CID: [962] } });
  };
  const codFetch = async (_url, init) => {
    calls.cod.push(Date.now());
    assert.equal(init.credentials, 'omit'); assert.equal(init.redirect, 'error');
    if (codMode === 'unavailable') return new Response(null, { status: 503, headers: { 'retry-after': '1' } });
    return cod();
  };
  const inspect = signal => inspectCodCrystal('1234567', 'MgO', { fetchImpl: codFetch, signal });
  await assert.rejects(search('water', { fetchImpl: pubchemFetch }), e => e.kind === 'rate-limit' && e.retryAfterMs === 1000);
  assert.equal((await inspect()).id, '1234567'); // COD remains available while PubChem is blocked.
  await assert.rejects(search('water', { fetchImpl: pubchemFetch }), e => e.kind === 'rate-limit' && e.retryAfterMs > 0);
  const abort = new AbortController();
  const pending = inspect(abort.signal);
  const cancelled = assert.rejects(pending, e => e.kind === 'aborted');
  abort.abort(); await cancelled;
  assert.equal(calls.cod.length, 1);
  codMode = 'unavailable';
  await assert.rejects(inspect(), e => e.kind === 'temporarily-unavailable' && e.retryAfterMs === 1000);
  await assert.rejects(inspect(), e => e.kind === 'rate-limit' && e.retryAfterMs > 0);
  assert.equal(calls.cod.length, 2); assert.equal(calls.pubchem.length, 1);
  assert.ok(calls.cod[1] - calls.cod[0] >= 490);
  await sleep(1100);
  pubchemMode = 'ok'; codMode = 'ok';
  const hits = await search('water', { fetchImpl: pubchemFetch });
  assert.equal(hits[0].id, '962'); assert.equal(hits[0].metadata.formula, 'H2O');
  assert.equal((await inspect()).id, '1234567');
  assert.equal(calls.pubchem.length, 3); assert.equal(calls.cod.length, 3);
  assert.ok(calls.pubchem[2] - calls.pubchem[1] >= 340);
});
