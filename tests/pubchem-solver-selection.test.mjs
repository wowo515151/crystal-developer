import test from 'node:test';
import assert from 'node:assert/strict';
import { acquirePubChemIdentityCapture } from '../packages/chains/src/pubchem-identity-data.ts';
import { preparePubChemMMFF94Selection } from '../packages/sdk/src/pubchem-solver-selection.mjs';
import { makeFixtureFetch } from '../scripts/pubchem-identity-fixtures.mjs';

test('retained synthetic identity prepares a registry input without execution', async () => {
  const { fetchFixture } = makeFixtureFetch();
  const fetchImpl = async (...args) => {
    const response = await fetchFixture(...args);
    if (!String(args[0]).includes('/property/')) return response;
    const body = await response.json();
    body.PropertyTable.Properties[0].SMILES = 'CCO';
    return Response.json(body);
  };
  const capture = await acquirePubChemIdentityCapture(['900000001'], { fetchImpl });
  const selection = await preparePubChemMMFF94Selection(capture, '900000001');
  assert.equal(selection.status, 'input-ready');
  assert.deepEqual(selection.input, { smiles: 'CCO', maxIterations: 1000 });
  assert.equal(selection.executed, false);
  assert.equal(selection.scientificAdmission, false);
  await assert.rejects(preparePubChemMMFF94Selection(capture, '900000002'));
  const altered = structuredClone(capture);
  altered.records[0].properties.rawText += ' ';
  await assert.rejects(preparePubChemMMFF94Selection(altered, '900000001'));
});
