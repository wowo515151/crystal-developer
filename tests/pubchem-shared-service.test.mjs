import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as web from '../apps/web/owned-workbench/pubchem-lookup.mjs';
import * as shared from '../packages/data/src/pubchem-lookup.mjs';

test('web compatibility exports use the shared service', async () => {
  for (const name of ['searchPubChemMolecules', 'loadPubChemMolecule', 'loadPubChemIdentitySdf',
    'loadPubChemIdentityProperties', 'loadPubChemDepiction']) assert.equal(web[name], shared[name]);
  for (const path of ['chain-a-acquisition.ts', 'chain-a-data.ts', 'pubchem-identity-data.ts']) {
    const source = readFileSync('packages/chains/src/' + path, 'utf8');
    assert.ok(source.includes('../../data/src/pubchem-lookup.mjs'));
    assert.ok(!source.includes('apps/web/'));
  }
  const calls = [];
  const fetchImpl = async url => {
    calls.push(url);
    const value = url.includes('/property/') ? { PropertyTable: { Properties: [{ CID: 962, Title: 'Water', MolecularFormula: 'H2O' }] } }
      : { IdentifierList: { CID: [962] } };
    return new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
  };
  const rows = await web.searchPubChemMolecules('water', { fetchImpl });
  assert.equal(rows[0].id, '962');
  assert.equal(calls.length, 2);
  await assert.rejects(shared.searchPubChemMolecules('../bad', { fetchImpl }), TypeError);
  assert.equal(calls.length, 2);
});
