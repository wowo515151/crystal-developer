import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { NativeCampaignLedger } from '../../apps/headless/src/campaign-ledger.ts';
import { WorkbenchProjectSession } from '../../apps/headless/src/project-session.ts';
import { MemoryProjectBackend } from '../../packages/projects/src/store.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../packages/projects/src/owned-project-contracts.ts';

// Native custody fixtures only. Failed records carry no emitted code or scientific result.
test('campaign commits bind snapshots and a reopened session checks the exact interrupted head', async () => {
  const hash = async value => createHash('sha256').update(value).digest('hex');
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash, timestamp: () => '2026-12-21T00:00:00.000Z' });
  const profile = { id: 'profile:fixture', version: '1', sha256: 'a'.repeat(64),
    dependencies: [{ id: 'model:fixture', version: '1', sha256: 'b'.repeat(64) }] };
  const host = { nowMs: () => 1000, newId: () => 'campaign:fixture', resolveProfile: async () => structuredClone(profile) };
  const request = { profileId: profile.id, profileVersion: profile.version, profileHash: profile.sha256,
    taskInputRevision: 1, seed: 7, wallTimeMs: 100, maxStudies: 3 };
  const budget = { sourceBytes: 1, inputBytes: 1, rpcBytes: 1, guestHeapBytes: 1048576, guestStackBytes: 65536,
    pendingCalls: 1, logEvents: 1, logBytes: 1, wallTimeMs: 1, compileTimeMs: 1, artifactBytes: 1, nativeWorkers: 1 };
  const source = '// inert custody fixture';
  const inputs = { productSpec: { form: 'fixture' }, conditions: { temperature: null }, economics: {}, constraints: {} };
  const doc = { source: { documentId: 'document:fixture', revision: 1, source, hash: await hash(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await hash(JSON.stringify(inputs)) },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const session = await WorkbenchProjectSession.open(store, 'project:fixture', 'Fixture', doc);
  const ledger = new NativeCampaignLedger(session, host);
  const created = await ledger.create(request);
  const campaignId = created.event.campaignId;
  async function record(runId, snapshot) {
    await session.capture(runId, snapshot);
    const manifest = { schema: 1, runId, state: 'failed', sourceHash: snapshot.source.hash, inputHash: snapshot.input.hash,
      emittedHash: null, releaseId: 'release:fixture', versions: { sdk: '1', compiler: null, runtime: null, algorithms: [] },
      seed: 7, budget, packs: [], models: profile.dependencies, scenarios: [], coverage: { synthetic: true },
      diagnostics: [], artifacts: [] };
    await session.finalize({ run: { runId, source: snapshot.source, input: snapshot.input }, state: 'failed',
      compilation: null, artifacts: [] }, manifest);
  }
  const otherSource = '// different inert custody fixture';
  await record('run:other-source', { ...doc, source: { ...doc.source, revision: 2, source: otherSource, hash: await hash(otherSource) } });
  await assert.rejects(() => ledger.commit(campaignId, 1, 'batch:source', 'key:source', 'run:other-source'), /Run inputs, packs or seed differ/);
  await record('run:other-input', { ...doc, input: { ...doc.input, revision: 2 } });
  await assert.rejects(() => ledger.commit(campaignId, 1, 'batch:input', 'key:input', 'run:other-input'), /Run inputs, packs or seed differ/);
  const unchanged = await ledger.inspect(campaignId);
  assert.equal(unchanged.checkpoint, 1);
  assert.equal(unchanged.committedRunCount, 0);
  await record('run:matching', doc);
  const committed = await ledger.commit(campaignId, 1, 'batch:matching', 'key:matching', 'run:matching');
  assert.equal(committed.event.seq, 2);
  assert.equal((await ledger.inspect(campaignId)).committedRunCount, 1);
  const retry = await ledger.commit(campaignId, 1, 'batch:matching', 'key:matching', 'run:matching');
  assert.equal(retry.event.hash, committed.event.hash);

  const forkStore = createOwnedProjectStore(new MemoryProjectBackend(), { hash, timestamp: () => '2026-12-21T00:00:00.000Z' });
  await forkStore.import(await session.export(), 'project:fixture');
  const fork = await WorkbenchProjectSession.open(forkStore, 'project:fixture', 'Unused', doc);
  const alternate = await new NativeCampaignLedger(fork, host).transition(campaignId, 2, 'pause');
  const interrupted = await ledger.transition(campaignId, 2, 'interrupt');
  const reopened = await WorkbenchProjectSession.open(store, 'project:fixture', 'Fixture', doc);
  const recovered = new NativeCampaignLedger(reopened, host);
  const checkpoint = await recovered.inspect(campaignId);
  assert.equal(checkpoint.checkpointHash, interrupted.event.hash);
  assert.equal(alternate.event.seq, checkpoint.checkpoint);
  assert.equal(alternate.event.previous, interrupted.event.previous);
  await assert.rejects(recovered.resumeCheckpoint(campaignId, 3, alternate.event.hash), { code: 'REVISION_CONFLICT' });
  await assert.rejects(recovered.resumeCheckpoint(campaignId, 3, undefined), /Invalid campaign digest/);
  const changed = structuredClone(profile);
  changed.dependencies[0].sha256 = 'c'.repeat(64);
  const drifted = new NativeCampaignLedger(reopened, { ...host, resolveProfile: async () => changed });
  await assert.rejects(drifted.resumeCheckpoint(campaignId, 3, checkpoint.checkpointHash), /dependencies changed/);
  assert.deepEqual(await recovered.inspect(campaignId), checkpoint);
  const resumed = await recovered.resumeCheckpoint(campaignId, 3, checkpoint.checkpointHash);
  assert.equal(resumed.event.previous, interrupted.event.hash);
  assert.equal(resumed.event.action, 'resume');
  await assert.rejects(recovered.resumeCheckpoint(campaignId, 3, checkpoint.checkpointHash), { code: 'REVISION_CONFLICT' });
  assert.equal((await recovered.inspect(campaignId)).committedRunCount, 1);
});
