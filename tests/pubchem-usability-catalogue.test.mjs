import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createPubChemUsabilityCatalogue } from '../packages/sdk/src/pubchem-usability-catalogue.mjs';
import { dispatchPubChemUsabilityAgent } from '../packages/sdk/src/pubchem-usability-agent.mjs';

const catalogueText = readFileSync(new URL('../packages/data/src/pubchem-usability-catalogue.json', import.meta.url), 'utf8');
const service = createPubChemUsabilityCatalogue({ readCatalogueText: async () => catalogueText });

test('pinned usability choices preserve all observed positions, misses and private holdout rows', async () => {
  const discovery = await service.list({ group: 'discovery' });
  assert.equal(discovery.rows.length, 16);
  assert.deepEqual(discovery.rows.map(row => row.position), Array.from({ length: 16 }, (_, i) => i + 1));
  assert.equal(discovery.accounting.candidateRows, 15);
  assert.equal(discovery.accounting.followedUpRows, 8);
  assert.equal(discovery.accounting.rightsPermittedRows, 0);
  assert.equal(discovery.accounting.methodEligibleRows, 0);
  assert.deepEqual(discovery.rows.filter(row => row.challengeTag === 'ring').map(row => row.position), [1, 2, 15]);
  assert.equal(discovery.rows[13].firstFailure, 'NO_CANDIDATE');
  assert.equal(discovery.rows[14].firstFailure, 'NO_RETAINED_FOLLOWUP');
  const held = await service.list({ group: 'holdout', challengeTag: 'mixture-query' });
  assert.equal(held.rows.length, 1);
  assert.equal(held.rows[0].firstFailure, 'QUERY_HELD_OUT');
  assert.equal(held.accounting.searchedRows, 0);
  const details = await service.inspect({ group: 'discovery', position: 7 });
  assert.equal(details.holdDetails.code, 'NO_RETAINED_FOLLOWUP');
  assert.match(details.holdDetails.explanation, /without a retained item followup/);
});

test('method-first and record-first filters preserve the same 16 reviewed record-method pair outcomes', async () => {
  const records = await service.list({ group: 'discovery', direction: 'record-first' });
  const method = await service.list({ group: 'discovery', direction: 'method-first', methodId: 'openchemlib-mmff94' });
  const retained = records.rows.filter(row => row.followedUp);
  assert.equal(retained.length, 8);
  assert.equal(retained.reduce((sum, row) => sum + row.methodChecks.length, 0), 16);
  assert.equal(method.rows.filter(row => row.followedUp).length, 8);
  assert.ok(method.rows.filter(row => row.followedUp).every(row => row.methodChecks.length === 1 &&
    row.methodChecks[0].methodId === 'openchemlib-mmff94' && row.methodChecks[0].firstFailure === 'SOURCE_RIGHTS_UNASSESSED'));
  assert.equal(records.authority, 'none');
  assert.equal(method.execution, 'not-run');
});

test('caller selectors are closed and cannot forge candidate admission or replace the pinned catalogue', async () => {
  await assert.rejects(service.list({ group: 'discovery', challengeTag: 'a private search query' }), { code: 'VALIDATION_FAILED' });
  await assert.rejects(service.list({ group: 'discovery', rightsPermitted: true }), { code: 'VALIDATION_FAILED' });
  await assert.rejects(service.inspect({ group: 'discovery', position: 7, candidate: true }), { code: 'VALIDATION_FAILED' });
  const removed = JSON.parse(catalogueText);
  removed.groups[0].rows.splice(6, 1);
  const forged = createPubChemUsabilityCatalogue({ readCatalogueText: async () => JSON.stringify(removed) });
  await assert.rejects(forged.list({ group: 'discovery' }), { code: 'DATA_DIGEST' });
});

test('serialized agent and headless CLI return the same bounded, non-identifying choices', async () => {
  const command = { protocolVersion: 1, requestId: 'safe-list', method: 'molecular.compatibility.choices',
    arguments: [{ operation: 'list', query: { group: 'discovery', challengeTag: 'ring' } }] };
  const response = JSON.parse(await dispatchPubChemUsabilityAgent(JSON.stringify(command), catalogueText));
  assert.equal(response.ok, true);
  assert.deepEqual(response.value.rows.map(row => row.position), [1, 2, 15]);
  assert.equal(JSON.stringify(response).includes('SOURCE_RIGHTS_UNASSESSED'), true);
  const entry = fileURLToPath(new URL('../apps/headless/commands/pubchem-usability.mjs', import.meta.url));
  const cli = spawnSync(process.execPath, [entry, 'choices'], { input: JSON.stringify(command), encoding: 'utf8',
    windowsHide: true, timeout: 8000, env: { SystemRoot: process.env.SystemRoot, NODE_OPTIONS: '', NODE_PATH: '' } });
  assert.equal(cli.status, 0, cli.stderr);
  assert.deepEqual(JSON.parse(cli.stdout), response);
  const invalid = { ...command, arguments: [{ operation: 'list', query: { group: 'discovery', cid: '962' } }] };
  assert.equal(JSON.parse(await dispatchPubChemUsabilityAgent(JSON.stringify(invalid), catalogueText)).ok, false);
});

test('public catalogue contains no query text, CID value, license bytes or rights-positive claim', () => {
  const publicText = catalogueText.toLowerCase();
  const inventory = JSON.parse(readFileSync(new URL('./fixtures/molecular-selection-cohorts.json', import.meta.url), 'utf8'));
  for (const group of inventory.queryGroups) for (const query of group.queries)
    assert.equal(publicText.includes(query.text.toLowerCase()), false, 'private query text must stay out of the public catalogue');
  for (const cid of ['962', '702', '241', '5234', '223', '123591']) assert.equal(publicText.includes('"' + cid + '"'), false);
  assert.equal(publicText.includes('license'), false);
  assert.equal(JSON.parse(catalogueText).accounting.rightsPermittedPairs, 0);
});

test('build command regenerates the same public projection from pinned private evidence', () => {
  const script = fileURLToPath(new URL('../scripts/build-pubchem-usability-catalogue.mjs', import.meta.url));
  const run = spawnSync(process.execPath, [script], { encoding: 'utf8', windowsHide: true, timeout: 10000,
    env: { SystemRoot: process.env.SystemRoot, NODE_OPTIONS: '', NODE_PATH: '' } });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), JSON.parse(catalogueText));
});
