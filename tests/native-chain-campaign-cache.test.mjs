import assert from 'node:assert/strict';
import { test } from 'node:test';
import { geometryContentHash } from '../packages/chains/src/chain-a.ts';
import { ChainAController } from '../packages/chains/src/chain-a-controller.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';
import { syntheticCampaignManifest, CampaignController } from '../packages/chains/src/chain-campaign-controller.ts';
import { createCachedChainCampaign, resumeChainCampaign, verifyCampaignEvidence, prepareAcquiredCampaign } from '../packages/chains/src/chain-campaign.ts';
import { exportCampaignProject, reopenCampaignProject } from '../packages/chains/src/chain-campaign-project.ts';

async function fixture() {
  const manifest = structuredClone(await syntheticCampaignManifest());
  manifest.policy.minStartIntervalMs = 0;
  manifest.entries = [manifest.entries[0], manifest.entries[2]];
  return manifest;
}
function succeeded(handle) {
  assert.deepEqual(handle.evidence.rows.map(row => row.status), ['succeeded','succeeded']);
}
function counts(cache, computations, hits, entries) {
  const state = cache.snapshot();
  assert.equal(state.computations, computations); assert.equal(state.hits, hits); assert.equal(state.entries, entries);
  assert.ok(state.bytes <= 1048576);
}
test('owned reuse binds source and definition and invalidates descendants independently', async () => {
  const cache = createCachedChainCampaign(), manifest = await fixture();
  const pending = cache.run(manifest);
  manifest.entries[0].geometry.coordinatesAngstrom[1][0] = 99;
  const first = await pending; succeeded(first);
  assert.equal(first.evidence.manifest.entries[0].geometry.coordinatesAngstrom[1][0], 3);
  counts(cache, 4, 0, 4);
  const original = structuredClone(first.evidence.manifest);
  const repeat = await cache.run(original); succeeded(repeat);
  assert.deepEqual(repeat.evidence, first.evidence); counts(cache, 4, 4, 4);
  const changedSource = structuredClone(original), geometry = changedSource.entries[0].geometry;
  geometry.coordinatesAngstrom[1][0] = 2;
  geometry.source.sha256 = await geometryContentHash(geometry, 'finite-3d');
  const sourceRun = await cache.run(changedSource); succeeded(sourceRun); counts(cache, 6, 6, 6);
  assert.notEqual(sourceRun.evidence.rows[0].result.outputs[0].artifact.sha256, first.evidence.rows[0].result.outputs[0].artifact.sha256);
  assert.deepEqual(sourceRun.evidence.rows[1], first.evidence.rows[1]);
  const changedMethodInput = structuredClone(original);
  changedMethodInput.entries[0].definition.nodes[0].parameters.binEdgesAngstrom = [0,2,4,5];
  const definitionRun = await cache.run(changedMethodInput); succeeded(definitionRun); counts(cache, 8, 8, 8);
  assert.deepEqual(definitionRun.evidence.rows[1], first.evidence.rows[1]);
  assert.notEqual(definitionRun.evidence.rows[0].result.outputs[0].artifact.sha256, first.evidence.rows[0].result.outputs[0].artifact.sha256);
  const changedIdentity = structuredClone(original); changedIdentity.entries[0].geometry.source.id = 'differentSource';
  const identityRun = await cache.run(changedIdentity); succeeded(identityRun); counts(cache, 10, 10, 10);
  assert.equal(identityRun.evidence.rows[0].result.results[0].receipt.source.id, 'differentSource');
  cache.clear(); counts(cache, 10, 10, 0);
  succeeded(await cache.run(original)); counts(cache, 14, 10, 4);
  await verifyCampaignEvidence(first.evidence);
});
test('bounded eviction and clear during a campaign prevent later publication', async () => {
  const cache = createCachedChainCampaign({maxEntries: 2}), manifest = await fixture();
  succeeded(await cache.run(manifest));
  assert.equal(cache.snapshot().entries, 2); assert.ok(cache.snapshot().evictions >= 2);
  const cleared = createCachedChainCampaign();
  const result = await cleared.run(manifest, undefined, row => { if (row.id === 'triangle') cleared.clear(); });
  succeeded(result); counts(cleared, 2, 0, 0);
  succeeded(await cleared.run(manifest)); counts(cleared, 6, 0, 4);
  assert.throws(() => createCachedChainCampaign({maxEntries: 65}));
});
test('cancellation retains completed prior rows and only the original owner resumes', async () => {
  const cache = createCachedChainCampaign(), other = createCachedChainCampaign(), manifest = await fixture();
  const abort = new AbortController(); abort.abort();
  const skipped = await cache.run(manifest, abort.signal);
  assert.deepEqual(skipped.evidence.rows.map(r => r.status), ['skipped','skipped']); counts(cache, 0, 0, 0);
  const controller = new AbortController();
  const partial = await cache.run(manifest, controller.signal, row => { if (row.id === 'triangle') controller.abort(); });
  assert.deepEqual(partial.evidence.rows.map(r => r.status), ['succeeded','skipped']); counts(cache, 2, 0, 2);
  assert.throws(() => other.resume(partial, manifest), /cannot authorize/);
  assert.throws(() => resumeChainCampaign(partial, manifest), /cannot authorize/);
  const text = await exportCampaignProject(partial.evidence), imported = await reopenCampaignProject(text);
  assert.equal(imported.trust, 'integrity-checked-untrusted');
  assert.throws(() => cache.resume(imported, manifest), /cannot authorize/);
  assert.throws(() => cache.resume(JSON.parse(JSON.stringify(partial)), manifest), /cannot authorize/);
  const changed = structuredClone(manifest); changed.id = 'changed';
  await assert.rejects(() => cache.resume(partial, changed), /context mismatch/);
  const resumed = await cache.resume(partial, manifest); succeeded(resumed); counts(cache, 4, 0, 4);
  assert.deepEqual(resumed.evidence.rows[0], partial.evidence.rows[0]);
  const nativeController = new CampaignController();
  assert.equal(nativeController.state.cacheEnabled, false); assert.equal(nativeController.state.cache, null);
  nativeController.setCacheEnabled(true); assert.equal(nativeController.state.cacheEnabled, true);
  nativeController.clearCache(); assert.equal(nativeController.state.cache.entries, 0);
});
async function authoredCapture(cid, dimension) {
  const atoms = [0,1,2].map(i => [i, i % 2, 0].map(x => x.toFixed(4).padStart(10)).join('') + ' C');
  const sdf = [cid, 'Authored fixture ' + dimension + 'D', '', '  3  0 V2000', ...atoms,
    'M  END', '> <PUBCHEM_COMPOUND_CID>', cid, '', '$$$$', ''].join('\n');
  return {cid, sourceUrl: 'https://pubchem.ncbi.nlm.nih.gov/compound/' + cid,
    retrievalUrl: 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/' + cid + '/SDF?record_type=' + dimension + 'd',
    retrievedAt: '2026-12-19T00:00:00Z', rights: 'Synthetic test fixture only',
    representation: 'PubChem SDF text returned by maintained client', dimension,
    identityCheck: 'Embedded CID matches the requested CID.', sdf, sha256: await sha256Text(sdf)};
}
test('acquired v2 preserves source coverage and inert portable evidence', async () => {
  const controller = new ChainAController();
  await controller.run({schemaVersion: 2, cids: ['11','12','13'], records: [
    await authoredCapture('11', 3), await authoredCapture('12', 2), {cid: '13', unavailable: {code: 'not-found', message: 'Authored missing'}}
  ]});
  const manifest = await prepareAcquiredCampaign(controller.campaignSnapshot()), cache = createCachedChainCampaign();
  const first = await cache.run(manifest), repeat = await cache.run(manifest);
  assert.equal(first.evidence.schemaVersion, 2);
  assert.deepEqual(first.evidence.acquiredCoverage.map(r => r.status), ['succeeded','ineligible','unavailable']);
  assert.deepEqual(repeat.evidence, first.evidence); counts(cache, 2, 2, 2);
  const reopened = await reopenCampaignProject(await exportCampaignProject(first.evidence));
  assert.deepEqual(reopened.evidence, first.evidence);
  assert.throws(() => cache.resume(reopened, manifest), /cannot authorize/);
  assert.throws(() => cache.run(reopened.evidence.manifest), /fresh local snapshot/);
  counts(cache, 2, 2, 2);
});
