import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { CampaignController, inspectCampaign, syntheticCampaignManifest } from '../packages/chains/src/chain-campaign-controller.ts';
import { runChainCampaign, resumeChainCampaign } from '../packages/chains/src/chain-campaign.ts';
import { exportCampaignProject, reopenCampaignProject } from '../packages/chains/src/chain-campaign-project.ts';
import { createCampaignServer } from '../scripts/serve-chain-campaign.mjs';

test('progress cancellation retains coverage and resumes only missing local entries', async () => {
  let cancelled = false;
  const controller = new CampaignController(undefined, () => {
    if (!cancelled && controller.state.progress?.id === 'triangle') { cancelled = true; controller.cancel(); }
  });
  assert.equal(await controller.run(), true);
  const first = inspectCampaign(controller.state.evidence);
  assert.equal(first.denominator, 5);
  assert.deepEqual(first.rows.map(row => row.status), ['succeeded','duplicate','skipped','validation-failed','skipped']);
  assert.equal(first.rows[1].duplicateOf, 'triangle'); assert.equal(controller.state.canResume, true);
  assert.equal(await controller.resume(), true);
  const final = inspectCampaign(controller.state.evidence);
  assert.deepEqual(final.rows.map(row => row.status), ['succeeded','duplicate','succeeded','validation-failed','operator-failed']);
  assert.equal(final.rows[0].steps[1].artifactSHA256, first.rows[0].steps[1].artifactSHA256);
  assert.equal(controller.state.canResume, false);
  const project = await controller.export();
  assert.equal(await controller.reopen(project), true); assert.equal(controller.state.imported, true);
  assert.equal(controller.state.canResume, false); await assert.rejects(() => controller.resume(), /No local/);
  await assert.rejects(() => controller.reopen('{}'));
  assert.equal(controller.state.imported, true); assert.equal(await controller.export(), project);
});
test('superseded manifest and reopen cannot publish stale evidence', async () => {
  let finishManifest, finishReopen;
  const services = { manifest: () => new Promise(resolve => { finishManifest = resolve; }), run: runChainCampaign,
    resume: resumeChainCampaign, export: exportCampaignProject,
    reopen: () => new Promise(resolve => { finishReopen = resolve; }) };
  const controller = new CampaignController(services);
  const run = controller.run(), reopen = controller.reopen('untrusted text');
  finishManifest(await syntheticCampaignManifest()); assert.equal(await run, false);
  controller.cancel(); finishReopen({ evidence: null }); assert.equal(await reopen, false);
  assert.equal(controller.state.evidence, null); assert.equal(controller.state.busy, false);
});
test('loopback routes serve stripped browser modules and reject other requests', async () => {
  const server = createCampaignServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    const page = await fetch(base + '/'); assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /connect-src 'self'/);
    assert.match(await page.text(), /Synthetic finite-point campaign/);
    const module = await fetch(base + '/packages/chains/src/chain-campaign-controller.ts');
    assert.equal(module.status, 200); const source = await module.text();
    assert.match(source, /class CampaignController/); assert.doesNotMatch(source, /private readonly/);
    const queue = [base + '/apps/web/chain-campaign/entry.mjs'], visited = new Set();
    while (queue.length) {
      const url = queue.shift(); if (visited.has(url)) continue; visited.add(url);
      const response = await fetch(url); assert.equal(response.status, 200, url);
      const body = await response.text();
      for (const match of body.matchAll(/(?:\bfrom\s*|\bimport\s*)['"]([^'"]+)['"]/g)) {
        assert.ok(match[1].startsWith('.'), 'Unexpected browser import ' + match[1]);
        const next = new URL(match[1], url); assert.equal(next.origin, base); queue.push(next.href);
      }
    }
    assert.ok(visited.size >= 14);
    assert.equal((await fetch(base + '/packages/projects/src/store.ts')).status, 200);
    assert.equal((await fetch(base + '/README.md')).status, 404);
    assert.equal((await fetch(base + '/', { method: 'POST' })).status, 404);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
