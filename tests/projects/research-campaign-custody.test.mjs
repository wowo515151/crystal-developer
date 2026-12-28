import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryProjectBackend, ProjectStore } from '../../packages/projects/src/store.ts';
import { createResearchCampaignCustody, inspectResearchCampaignCustody,
  inspectResearchCampaignCustodyPart, restoreResearchCampaignCustodyInert } from '../../apps/headless/src/research-campaign-custody.ts';
import { projectFixture, projectRunFixture } from './cases.ts';
import { sha256Text } from '../../packages/chains/src/sha256.ts';
import { mountResearchCampaignCustody } from '../../apps/web/owned-workbench/research-campaign-custody-view.mjs';
import { spawnSync } from 'node:child_process';

const at = '2026-12-28T00:00:00.000Z';
function services() { return { hash: sha256Text, timestamp: () => at, contracts: new Proxy({}, { get: () => () => true }) }; }

class Element {
  constructor(tag = 'div') { this.tag = tag; this.children = []; this.handlers = new Map(); this.value = ''; this.files = []; this.textContent = ''; this.disabled = false; }
  addEventListener(name, handler) { this.handlers.set(name, handler); }
  async fire(name) { return await this.handlers.get(name)?.({ target: this }); }
  append(child) { this.children.push(child); if (this.tag === 'select' && !this.value) this.value = child.value; }
  replaceChildren(...children) { this.children = children; if (this.tag === 'select' && !children.length) this.value = ''; }
}
function campaignPanel() {
  const fields = new Map(), document = { createElement: tag => new Element(tag) };
  const root = { ownerDocument: document, querySelector(selector) {
    const match = selector.match(/data-campaign-custody="([^"]+)"/u);
    if (!fields.has(match[1])) fields.set(match[1], new Element(match[1] === 'ordinal' ? 'select' : 'input'));
    return fields.get(match[1]);
  } };
  return { root, get: key => fields.get(key) ?? root.querySelector('[data-campaign-custody="' + key + '"]') };
}
const localFile = text => ({ size: Buffer.byteLength(text), text: async () => text });

test('multi-package custody verifies and stages a synthetic study above the ordinary package limit', async () => {
  const native = services(), source = new ProjectStore(new MemoryProjectBackend(), native), projectIds = ['project:study-a', 'project:study-b'];
  for (const projectId of projectIds) {
    const document = await projectFixture(native);
    document.authoredRecords = [{ kind: 'synthetic:large-evidence', payload: 'x'.repeat(1_150_000) }];
    const created = await source.create(projectId, 'Synthetic campaign source', document);
    await source.finalize(projectId, created.project.revision, await projectRunFixture(native, created.project.revisions[0].document));
  }
  const bundle = await createResearchCampaignCustody(source, {
    campaignId: 'campaign:study-custody',
    parts: [
      { availability: 'included', projectId: projectIds[0], declarations: { packageId: 'research:study-a', createdAt: at,
        producer: { id: 'crystal:workbench', version: 'synthetic-fixture' } } },
      { availability: 'included', projectId: projectIds[1], declarations: { packageId: 'research:study-b', createdAt: at,
        producer: { id: 'crystal:workbench', version: 'synthetic-fixture' } } },
      { availability: 'reference-only', projectId: 'project:study-reference', sourceRunIds: ['run:reference'], sha256: 'a'.repeat(64), bytes: 512 },
      { availability: 'unavailable', projectId: 'project:study-unavailable', sourceRunIds: ['run:unavailable'], unavailableReason: 'rights-unresolved' },
    ],
    externalReceipt: { availability: 'included', id: 'receipt:synthetic-campaign', version: 'v1',
      text: JSON.stringify({ receipt: 'synthetic external source receipt', authority: 'none' }) },
  }, sha256Text);

  const includedBytes = bundle.parts.reduce((sum, part) => sum + Buffer.byteLength(part.text), 0);
  assert(includedBytes > 2 * 1024 * 1024, 'campaign aggregate should exceed the ordinary research package limit');
  assert(bundle.parts.every(part => Buffer.byteLength(part.text) <= 2 * 1024 * 1024));
  assert.equal(bundle.parts.length, 2);
  assert.deepEqual(bundle.parts.map(part => part.ordinal), [0, 1]);
  const inspected = await inspectResearchCampaignCustody(bundle, native, sha256Text);
  assert.equal(inspected.authority, 'none');
  assert.equal(inspected.scientificQualification, 'not-assessed');
  assert.deepEqual(inspected.parts.map(part => part.availability), ['included', 'included', 'reference-only', 'unavailable']);
  assert.deepEqual(inspected.parts[0].sourceRunIds, ['run:project-fixture']);
  assert.equal(inspected.externalReceipt.availability, 'included');
  assert.equal(inspected.externalReceipt.sha256, bundle.index.externalReceipt.sha256);

  const racing = structuredClone(bundle);
  let hashingStarted, continueHash;
  const started = new Promise(resolve => { hashingStarted = resolve; });
  const blocked = new Promise(resolve => { continueHash = resolve; });
  let firstHash = true;
  const gatedHash = async text => { if (firstHash) { firstHash = false; hashingStarted(); await blocked; } return sha256Text(text); };
  const pendingInspection = inspectResearchCampaignCustody(racing, native, gatedHash);
  await started;
  racing.parts[0].text += 'caller mutation while verification waits';
  continueHash();
  assert.equal((await pendingInspection).parts[0].state, 'verified-included');

  const one = await inspectResearchCampaignCustodyPart(bundle.index, bundle.indexSHA256, bundle.parts[0], native, sha256Text);
  assert.equal(one.state, 'verified-included');
  await assert.rejects(() => inspectResearchCampaignCustodyPart(bundle.index, '0'.repeat(64), bundle.parts[0], native, sha256Text),
    { code: 'INTEGRITY_MISMATCH' });

  const restored = await restoreResearchCampaignCustodyInert(bundle, native, sha256Text);
  assert.equal(restored.persisted, false);
  assert.equal(restored.importedInert, true);
  assert.deepEqual(restored.stagedProjects.map(row => row.project.id), projectIds);
  assert.deepEqual(restored.stagedProjects.map(row => row.project.runs.map(run => run.runId)), [['run:project-fixture'], ['run:project-fixture']]);
  assert.equal((await source.open(projectIds[0])).project.runs[0].runId, 'run:project-fixture');

  const sdk = await import('../../packages/sdk/src/research-campaign-custody.mjs');
  assert.equal((await sdk.inspectResearchCampaignCustody(bundle)).parts.length, 4);
  const agent = await import('../../packages/sdk/src/research-campaign-custody-agent.mjs');
  const agentResults = [];
  for (const part of bundle.parts) {
    const agentRequest = { protocolVersion: 1, requestId: 'campaign-part-' + part.ordinal,
      method: 'research.campaign.custody.inspect-part', arguments: [{ index: bundle.index, indexSHA256: bundle.indexSHA256, part }] };
    const response = JSON.parse(await agent.dispatchResearchCampaignCustodyAgent(JSON.stringify(agentRequest)));
    assert(response.ok && response.value.state === 'verified-included', JSON.stringify(response));
    agentResults.push(response.value.ordinal);
  }
  assert.deepEqual(agentResults, [0, 1]);
  const indexAgentResponse = JSON.parse(await agent.dispatchResearchCampaignCustodyAgent(JSON.stringify({ protocolVersion: 1,
    requestId: 'campaign-index', method: 'research.campaign.custody.inspect-index',
    arguments: [{ index: bundle.index, indexSHA256: bundle.indexSHA256 }] })));
  assert(indexAgentResponse.ok && indexAgentResponse.value.trust === 'validated-index-only');
  const receiptAgentResponse = JSON.parse(await agent.dispatchResearchCampaignCustodyAgent(JSON.stringify({ protocolVersion: 1,
    requestId: 'campaign-receipt', method: 'research.campaign.custody.inspect-receipt',
    arguments: [{ index: bundle.index, indexSHA256: bundle.indexSHA256, text: bundle.externalReceipt.text }] })));
  assert(receiptAgentResponse.ok && receiptAgentResponse.value.state === 'verified-included');
  const partRequest = { protocolVersion: 1, requestId: 'campaign-cli-part', method: 'research.campaign.custody.inspect-part',
    arguments: [{ index: bundle.index, indexSHA256: bundle.indexSHA256, part: bundle.parts[0] }] };
  const command = spawnSync(process.execPath, ['apps/headless/commands/research-campaign-custody.mjs'], {
    input: JSON.stringify(partRequest), encoding: 'utf8', timeout: 20000, maxBuffer: 1024 * 1024
  });
  assert.equal(command.error, undefined);
  assert.equal(command.status, 0, command.stdout + command.stderr);
  assert.equal(JSON.parse(command.stdout).value.ordinal, 0);
  const indexCommand = spawnSync(process.execPath, ['apps/headless/commands/research-campaign-custody.mjs'], {
    input: JSON.stringify({ protocolVersion: 1, requestId: 'campaign-cli-index', method: 'research.campaign.custody.inspect-index',
      arguments: [{ index: bundle.index, indexSHA256: bundle.indexSHA256 }] }), encoding: 'utf8', timeout: 20000, maxBuffer: 1024 * 1024
  });
  assert.equal(indexCommand.error, undefined);
  assert.equal(indexCommand.status, 0, indexCommand.stdout + indexCommand.stderr);
  assert.equal(JSON.parse(indexCommand.stdout).value.trust, 'validated-index-only');

  assert.equal(typeof sdk.inspectResearchCampaignCustodyIndex, 'function');
  const indexOnly = await sdk.inspectResearchCampaignCustodyIndex(bundle.index, bundle.indexSHA256);
  assert.equal(indexOnly.trust, 'validated-index-only');
  assert.equal(Object.hasOwn(indexOnly, 'partsText'), false);
  const receiptPin = await sdk.inspectResearchCampaignCustodyReceipt(bundle.index, bundle.indexSHA256, bundle.externalReceipt.text);
  assert.equal(receiptPin.state, 'verified-included');
  await assert.rejects(() => sdk.inspectResearchCampaignCustodyReceipt(bundle.index, bundle.indexSHA256,
    bundle.externalReceipt.text + 'altered'), { code: 'INTEGRITY_MISMATCH' });
  const stopped = new AbortController(); stopped.abort();
  await assert.rejects(() => sdk.inspectResearchCampaignCustodyPart(bundle.index, bundle.indexSHA256, bundle.parts[0], stopped.signal),
    { code: 'CANCELLED' });

  const panel = campaignPanel(), view = mountResearchCampaignCustody(panel.root);
  const indexField = panel.get('index'), pinField = panel.get('index-pin');
  indexField.files = [localFile(JSON.stringify(bundle.index))]; await indexField.fire('change');
  pinField.value = bundle.indexSHA256;
  await panel.get('load-index').fire('click');
  assert.match(panel.get('status').textContent, /receipt not checked/u);
  await panel.get('verify-receipt').fire('click');
  assert.match(panel.get('status').textContent, /Choose the required local file/u);
  panel.get('receipt').files = [localFile(bundle.externalReceipt.text)]; await panel.get('receipt').fire('change');
  await panel.get('verify-receipt').fire('click');
  assert.match(panel.get('status').textContent, /0\/2 included packages checked/u);
  panel.get('ordinal').value = '1';
  await panel.get('verify-part').fire('click');
  assert.match(panel.get('status').textContent, /Wrong order/u);
  panel.get('ordinal').value = '0';
  let releaseRead;
  const delayed = { size: Buffer.byteLength(bundle.parts[0].text), text: () => new Promise(resolve => { releaseRead = () => resolve(bundle.parts[0].text); }) };
  panel.get('part').files = [delayed]; await panel.get('part').fire('change');
  const stale = panel.get('verify-part').fire('click');
  await Promise.resolve();
  panel.get('part').files = [localFile(bundle.parts[0].text + 'dropped')]; await panel.get('part').fire('change');
  releaseRead(); await stale;
  assert.match(panel.get('status').textContent, /Package selection changed/u);
  panel.get('part').files = [localFile(bundle.parts[0].text + 'dropped')]; await panel.get('part').fire('change');
  await panel.get('verify-part').fire('click');
  assert.match(panel.get('status').textContent, /differs from the selected custody index/u);
  panel.get('part').files = [localFile(bundle.parts[0].text)]; await panel.get('part').fire('change');
  await panel.get('verify-part').fire('click');
  assert.match(panel.get('status').textContent, /1\/2 included packages checked/u);
  panel.get('part').files = [localFile(bundle.parts[1].text)]; await panel.get('part').fire('change');
  await panel.get('verify-part').fire('click');
  assert.match(panel.get('status').textContent, /Custody seal complete/u);
  panel.get('ordinal').value = '0'; panel.get('part').files = [localFile(bundle.parts[0].text)];
  await panel.get('verify-part').fire('click');
  assert.match(panel.get('status').textContent, /already checked/u);
  const rendered = JSON.stringify(panel.get('result').children);
  assert.equal(rendered.includes(bundle.parts[0].text), false);
  assert.match(rendered, /project:study-a/u);
  assert.match(rendered, /rights-unresolved/u);
  view.dispose();
});

test('campaign custody rejects altered, missing, misordered, duplicate, and accessor-bearing parts before staging', async () => {
  const native = services(), source = new ProjectStore(new MemoryProjectBackend(), native), document = await projectFixture(native);
  await source.create('project:small-a', 'Small source', document);
  await source.create('project:small-b', 'Small source', document);
  const request = projectId => ({ availability: 'included', projectId, declarations: { packageId: 'research:' + projectId.slice(8),
    createdAt: at, producer: { id: 'crystal:workbench', version: 'synthetic-fixture' } } });
  const bundle = await createResearchCampaignCustody(source, { campaignId: 'campaign:adversarial', parts: [request('project:small-a'), request('project:small-b')],
    externalReceipt: { availability: 'reference-only', id: 'receipt:external', version: 'v1', sha256: 'f'.repeat(64), bytes: 99 } }, sha256Text);
  const rejects = value => assert.rejects(() => inspectResearchCampaignCustody(value, native, sha256Text));
  const altered = structuredClone(bundle); altered.parts[0].text += ' ';
  await rejects(altered);
  await assert.rejects(() => restoreResearchCampaignCustodyInert(altered, native, sha256Text));
  assert.equal((await source.open('project:small-a')).project.revision, 1);
  const missing = structuredClone(bundle); missing.parts.pop();
  await rejects(missing);
  const misordered = structuredClone(bundle); misordered.parts.reverse();
  await rejects(misordered);
  const duplicate = structuredClone(bundle); duplicate.parts[1] = structuredClone(duplicate.parts[0]);
  await rejects(duplicate);
  const accessor = structuredClone(bundle); Object.defineProperty(accessor.parts[0], 'text', { enumerable: true, get() { throw new Error('getter must not run'); } });
  await rejects(accessor);
  const receiptAltered = structuredClone(bundle); receiptAltered.externalReceipt.sha256 = 'e'.repeat(64);
  await rejects(receiptAltered);

  const held = await createResearchCampaignCustody(source, { campaignId: 'campaign:held', parts: [
    { availability: 'unavailable', projectId: 'project:held', sourceRunIds: ['run:held'], unavailableReason: 'rights-unresolved' }
  ], externalReceipt: { availability: 'unavailable', id: 'receipt:held', version: 'v1', unavailableReason: 'rights-unresolved' } }, sha256Text);
  const heldInspection = await inspectResearchCampaignCustody(held, native, sha256Text);
  assert.equal(heldInspection.parts[0].state, 'explicitly-unavailable');
  assert.equal(heldInspection.parts[0].identityBasis, 'declared-only');
  assert.equal(heldInspection.externalReceipt.availability, 'unavailable');
  const sdk = await import('../../packages/sdk/src/research-campaign-custody.mjs');
  const heldIndex = await sdk.inspectResearchCampaignCustodyIndex(held.index, held.indexSHA256);
  const heldReceipt = await sdk.inspectResearchCampaignCustodyReceipt(held.index, held.indexSHA256);
  assert.equal(heldIndex.parts[0].unavailableReason, 'rights-unresolved');
  assert.equal(heldReceipt.state, 'explicitly-unavailable');
  assert.equal(heldReceipt.unavailableReason, 'rights-unresolved');
  assert.equal((await restoreResearchCampaignCustodyInert(held, native, sha256Text)).stagedProjects.length, 0);
});
