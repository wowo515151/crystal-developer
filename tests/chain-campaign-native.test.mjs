import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { geometryContentHash } from '../packages/chains/src/chain-a.ts';
import { campaignMethod, campaignMethodBundleSHA256, priorCurrentCampaignMethodBundleSHA256, supersededCampaignMethodBundleSHA256, campaignMethodAvailability, runChainCampaign, resumeChainCampaign, verifyCampaignEvidence } from '../packages/chains/src/chain-campaign.ts';
import { CampaignController, inspectCampaign } from '../packages/chains/src/chain-campaign-controller.ts';
import { exportCampaignProject, reopenCampaignProject } from '../packages/chains/src/chain-campaign-project.ts';
import { canonical } from '../packages/imports/src/json.ts';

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
test('superseded runtime identity remains inert and cannot execute', async () => {
  assert.equal(campaignMethodAvailability(supersededCampaignMethodBundleSHA256), 'historical-unavailable-for-replay');
  const manifest = await fixture(); manifest.methodBundleSHA256 = supersededCampaignMethodBundleSHA256;
  await assert.rejects(() => runChainCampaign(manifest), /Historical campaign method unavailable for execution/);
  assert.equal(campaignMethodAvailability(priorCurrentCampaignMethodBundleSHA256), 'historical-unavailable-for-replay');
  const prior = await fixture(); prior.methodBundleSHA256 = priorCurrentCampaignMethodBundleSHA256;
  await assert.rejects(() => runChainCampaign(prior), /Historical campaign method unavailable for execution/);
});

test('reviewed method bundle matches actual LF-normalized runtime sources', () => {
  const paths = ['dataviewer/solvers/adapter-contract.mjs','dataviewer/solvers/adapters/first-party-pair-distance-histogram-contract.mjs',
    'dataviewer/solvers/adapters/first-party-pair-distance-histogram-core.mjs','dataviewer/solvers/adapters/molstar-view-contract.mjs',
    'packages/chains/src/chain-a.ts','packages/chains/src/chain-a-result-cache.ts','packages/chains/src/chain-executor.ts','packages/chains/src/sha256.ts','packages/contracts/src/json.ts',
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
  const settlement = [];
  const handle = await runChainCampaign(manifest, undefined, undefined, row => settlement.push([
    row.id, row.status, row.disposition, row.settled, row.executable, row.requested]));
  assert.deepEqual(settlement, [
    ['triangle','succeeded','executed',1,4,4], ['duplicate','duplicate','duplicate',2,4,4],
    ['invalid','validation-failed','preflight-rejected',3,4,4], ['failed','operator-failed','executed',4,4,4]
  ]);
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
  manifest.entries.push(other);
  const controller = new AbortController();
  const legacyProgress = [], settlement = [];
  const handle = await runChainCampaign(manifest, controller.signal, row => {
    legacyProgress.push([row.id, row.status]);
    if (row.id === 'triangle' && row.status === 'succeeded') controller.abort();
  }, row => settlement.push([row.id, row.status, row.disposition, row.settled, row.executable, row.requested]));
  assert.deepEqual(legacyProgress, [['triangle','succeeded']]);
  assert.deepEqual(settlement, [['triangle','succeeded','executed',1,2,2], ['other','skipped','skipped',2,2,2]]);
  assert.equal(handle.evidence.rows[0].status, 'succeeded');
  assert.equal(handle.evidence.rows[1].status, 'skipped');
  const changed = structuredClone(manifest); changed.id = 'changedCampaign';
  await assert.rejects(() => resumeChainCampaign(handle, changed), /context mismatch/);
  changed.methodBundleSHA256 = '1'.repeat(64);
  await assert.rejects(() => resumeChainCampaign(handle, changed), /method bundle is unavailable/);
  const resumedLegacyProgress = [], resumedSettlement = [];
  const resumed = await resumeChainCampaign(handle, manifest, undefined, row => resumedLegacyProgress.push([row.id, row.status]),
    row => resumedSettlement.push([row.id, row.status, row.disposition, row.settled, row.executable, row.requested]));
  assert.deepEqual(resumedLegacyProgress, [['other','succeeded']]);
  assert.deepEqual(resumedSettlement, [['triangle','succeeded','retained',1,2,2], ['other','succeeded','executed',2,2,2]]);
  assert.deepEqual(resumed.evidence.rows[0], handle.evidence.rows[0]);
  assert.equal(resumed.evidence.rows[1].status, 'succeeded');
  assert.throws(() => resumeChainCampaign({ evidence: handle.evidence }, manifest), /cannot authorize/);
});
test('abort at executor teardown discards a late output and retries only unfinished rows', async () => {
  const manifest = await fixture();
  const second = structuredClone(manifest.entries[0]);
  second.id = 'second';
  second.definition.id = 'secondChain';
  manifest.entries.push(second);
  const controller = new AbortController();
  const signal = controller.signal;
  const detach = signal.removeEventListener.bind(signal);
  signal.removeEventListener = (type, listener, options) => {
    detach(type, listener, options);
    if (type === 'abort') controller.abort();
  };
  const events = [];
  const stopped = await runChainCampaign(manifest, signal, undefined, event => events.push(event));
  assert.equal(signal.aborted, true);
  assert.deepEqual(events.map(event => event.disposition), ['executed', 'skipped']);
  assert.deepEqual(stopped.evidence.rows.map(row => row.status), ['cancelled', 'skipped']);
  assert.ok(stopped.evidence.rows.every(row => !Object.hasOwn(row, 'result')));
  await verifyCampaignEvidence(stopped.evidence);
  const resumed = await resumeChainCampaign(stopped, manifest);
  const fresh = await runChainCampaign(manifest);
  assert.equal(resumed.evidence.counts.succeeded, 2);
  assert.deepEqual(resumed.evidence.rows, fresh.evidence.rows);
});
test('native controller exposes full settlement counts across cancellation and resume', async () => {
  let controller, cancelled = false, phase = 'initial';
  const observations = [];
  controller = new CampaignController(undefined, () => {
    const row = controller?.state.progress;
    if (row) {
      const observation = { phase, row };
      const previous = observations.at(-1);
      if (!previous || previous.phase !== phase || JSON.stringify(previous.row) !== JSON.stringify(row)) observations.push(observation);
    }
    if (!cancelled && row?.id === 'triangle' && row.disposition === 'executed') {
      cancelled = true;
      controller.cancel();
    }
  });
  assert.equal(await controller.run(), true);
  assert.equal(controller.state.canResume, true);
  assert.deepEqual(observations.filter(item => item.phase === 'initial').map(({ row }) =>
    [row.id, row.status, row.disposition, row.settled, row.executable, row.requested]), [
    ['triangle','succeeded','executed',1,5,5], ['repeat','duplicate','duplicate',2,5,5],
    ['equal','skipped','skipped',3,5,5], ['invalid','validation-failed','preflight-rejected',4,5,5],
    ['outside','skipped','skipped',5,5,5]
  ]);
  phase = 'resume';
  const before = observations.length;
  assert.equal(await controller.resume(), true);
  assert.equal(controller.state.canResume, false);
  assert.deepEqual(observations.slice(before).map(({ row }) =>
    [row.id, row.status, row.disposition, row.settled, row.executable, row.requested]), [
    ['triangle','succeeded','retained',1,5,5], ['repeat','duplicate','retained',2,5,5],
    ['equal','succeeded','executed',3,5,5], ['invalid','validation-failed','retained',4,5,5],
    ['outside','operator-failed','executed',5,5,5]
  ]);
  assert.deepEqual(inspectCampaign(controller.state.evidence).rows.map(row => row.status),
    ['succeeded','duplicate','succeeded','validation-failed','operator-failed']);
});
test('resealed contradictory coverage and chain evidence is rejected without execution', async () => {
  const manifest = await fixture();
  const duplicate = structuredClone(manifest.entries[0]); duplicate.id = 'duplicate'; manifest.entries.push(duplicate);
  const handle = await runChainCampaign(manifest);
  const changes = [
    e => { delete e.rows[0].result; },
    e => { e.rows[1].duplicateOf = 'missing'; },
    e => { delete e.rows[1].duplicateOf; },
    e => { e.rows[1].result = e.rows[0].result; },
    e => { e.rows[0].status = 'operator-failed'; e.counts.succeeded--; e.counts['operator-failed']++; },
    e => { e.counts.extra = 0; },
    e => { e.rows[0].result.outputs[0].id = 'project'; },
    e => { e.rows[0].result.results.reverse(); },
    e => { e.rows[0].result.results[0].receipt.inputSHA256 = '0'.repeat(64); },
    e => { e.rows[0].result.inputsSHA256 = '0'.repeat(64); },
    e => {
      const result = e.rows[0].result, node = result.results[1];
      node.artifact.value.network.nodeLabels[0] = 'wrong';
      node.artifact.sha256 = createHash('sha256').update(canonical(node.artifact.value)).digest('hex');
      node.receipt.outputSHA256 = node.artifact.sha256; result.outputs[0] = structuredClone(node);
    }
  ];
  for (const change of changes) {
    const evidence = JSON.parse(JSON.stringify(handle.evidence)); change(evidence);
    const { evidenceSHA256, ...body } = evidence;
    evidence.evidenceSHA256 = createHash('sha256').update(canonical(body)).digest('hex');
    await assert.rejects(() => verifyCampaignEvidence(evidence));
  }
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
