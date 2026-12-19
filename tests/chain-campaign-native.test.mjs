import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { geometryContentHash } from '../packages/chains/src/chain-a.ts';
import { campaignMethod, campaignMethodBundleSHA256, runChainCampaign, resumeChainCampaign, verifyCampaignEvidence } from '../packages/chains/src/chain-campaign.ts';
import { exportCampaignProject, reopenCampaignProject } from '../packages/chains/src/chain-campaign-project.ts';

async function fixture() {
  const geometry = { coordinatesAngstrom: [[0,0,0],[3,0,0],[0,4,0]], siteLabels: ['A','B','C'] };
  geometry.source = { id: 'triangle', representation: 'synthetic:3-4-5 triangle', dimensionality: 'finite-3d',
    sha256: await geometryContentHash(geometry, 'finite-3d') };
  const definition = { schemaVersion: 1, id: 'triangleChain', nodes: [
    { id: 'project', operator: 'project-finite-points@1', parameters: { indices: [0,1,2], name: 'triangle', binEdgesAngstrom: [0,3,4,5] }, binding: { input: 'geometry' } },
    { id: 'histogram', operator: 'pair-distance-histogram@1', parameters: {}, binding: { node: 'project', port: 'result' } }
  ], outputs: ['histogram'], limits: { maxNodes: 4, concurrency: 1, timeoutMs: 1000, runTimeoutMs: 5000 } };
  const entry = { id: 'triangle', geometry, definition };
  return { schemaVersion: 1, id: 'fixtureCampaign', method: campaignMethod,
    methodBundleSHA256: campaignMethodBundleSHA256,
    policy: { duplicates: 'first-content-and-definition', concurrency: 1, minStartIntervalMs: 0 }, entries: [entry] };
}
test('reviewed method bundle matches actual LF-normalized runtime sources', () => {
  const paths = ['dataviewer/solvers/adapter-contract.mjs','dataviewer/solvers/adapters/first-party-pair-distance-histogram-contract.mjs',
    'dataviewer/solvers/adapters/first-party-pair-distance-histogram-core.mjs','dataviewer/solvers/adapters/molstar-view-contract.mjs',
    'packages/chains/src/chain-a.ts','packages/chains/src/chain-executor.ts','packages/chains/src/sha256.ts','packages/contracts/src/json.ts',
    'packages/imports/src/json.ts','packages/runner/src/scheduler.ts'];
  const digest = text => createHash('sha256').update(text).digest('hex');
  const inventory = paths.map(path => ({ path, sha256LF: digest(readFileSync(new URL('../' + path, import.meta.url), 'utf8').replaceAll('\r\n','\n')) }));
  assert.equal(digest(JSON.stringify(inventory)), campaignMethodBundleSHA256);
});
test('analytical triangle, duplicate coverage, invalid source and operator failure', async () => {
  const manifest = await fixture();
  const duplicate = structuredClone(manifest.entries[0]); duplicate.id = 'duplicate';
  const invalid = structuredClone(manifest.entries[0]); invalid.id = 'invalid'; invalid.geometry.source.sha256 = '0'.repeat(64);
  const failed = structuredClone(manifest.entries[0]); failed.id = 'failed'; failed.geometry.coordinatesAngstrom[1][0] = 201;
  failed.geometry.source.sha256 = await geometryContentHash(failed.geometry, 'finite-3d');
  manifest.entries.push(duplicate, invalid, failed);
  const handle = await runChainCampaign(manifest);
  const evidence = await verifyCampaignEvidence(handle.evidence);
  assert.deepEqual(evidence.rows.map(row => row.status), ['succeeded','duplicate','validation-failed','operator-failed']);
  assert.equal(evidence.rows[1].duplicateOf, 'triangle');
  assert.equal(Object.values(evidence.counts).reduce((a,b) => a+b, 0), 4);
  const histogram = evidence.rows[0].result.outputs[0].artifact.value;
  assert.equal(histogram.pairMeasurement.distanceAngstrom, 5);
  const values = Object.fromEntries(histogram.metrics.map(m => [m.label, m.value]));
  assert.equal(values['Total unordered pair count'], 3);
  assert.equal(values['Mean pair separation'], 4);
  assert.ok(Math.abs(values['RMS pair separation'] - Math.sqrt(50/3)) < 1e-12);
  assert.equal(values['Bin 2 pair count [3, 4) Å'], 1);
  assert.equal(values['Bin 3 pair count [4, 5] Å'], 2);
  const resumed = await resumeChainCampaign(handle, manifest);
  assert.deepEqual(resumed.evidence.rows, evidence.rows);
});
test('cancellation retains denominator, restart only missing entries and rejects changed context', async () => {
  const manifest = await fixture();
  const other = structuredClone(manifest.entries[0]); other.id = 'other'; other.definition.id = 'otherChain';
  manifest.entries.push(other); manifest.policy.minStartIntervalMs = 1000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 100);
  const handle = await runChainCampaign(manifest, controller.signal); clearTimeout(timer);
  assert.equal(handle.evidence.rows[0].status, 'succeeded');
  assert.equal(handle.evidence.rows[1].status, 'skipped');
  const changed = structuredClone(manifest); changed.id = 'changedCampaign';
  await assert.rejects(() => resumeChainCampaign(handle, changed), /context mismatch/);
  changed.methodBundleSHA256 = '1'.repeat(64);
  await assert.rejects(() => resumeChainCampaign(handle, changed), /Invalid campaign manifest/);
  const resumed = await resumeChainCampaign(handle, manifest);
  assert.deepEqual(resumed.evidence.rows[0], handle.evidence.rows[0]);
  assert.equal(resumed.evidence.rows[1].status, 'succeeded');
  assert.throws(() => resumeChainCampaign({ evidence: handle.evidence }, manifest), /cannot authorize/);
});
test('pre-cancellation and inert project reopening reject tampering', async () => {
  const manifest = await fixture(); const controller = new AbortController(); controller.abort();
  const stopped = await runChainCampaign(manifest, controller.signal);
  assert.equal(stopped.evidence.rows[0].status, 'skipped');
  const completed = await resumeChainCampaign(stopped, manifest);
  const text = await exportCampaignProject(completed.evidence);
  const reopened = await reopenCampaignProject(text);
  assert.equal(reopened.trust, 'integrity-checked-untrusted');
  assert.deepEqual(reopened.evidence, completed.evidence);
  assert.throws(() => resumeChainCampaign(reopened, manifest), /cannot authorize/);
  const tampered = structuredClone(completed.evidence); tampered.rows[0].result.outputs[0].artifact.value = null;
  await assert.rejects(() => verifyCampaignEvidence(tampered), /digest mismatch/);
});
