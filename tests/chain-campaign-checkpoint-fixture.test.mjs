import assert from 'node:assert/strict';
import { test } from 'node:test';
import { declaredCheckpointMatches, readDeclaredCheckpoint, syntheticCampaignManifest } from '../packages/chains/src/chain-campaign.ts';
import { canonical } from '../packages/imports/src/json.ts';

test('declared checkpoint read binds direct callers to the exact authored synthetic manifest', async () => {
  const keys = ['isSecureContext','location','navigator','sessionStorage'];
  const saved = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  let reads = 0;
  try {
    Object.defineProperty(globalThis, 'isSecureContext', { configurable:true, value:true });
    Object.defineProperty(globalThis, 'location', { configurable:true, value:{ pathname:'/workbench', origin:'https://example.test' } });
    Object.defineProperty(globalThis, 'navigator', { configurable:true, value:{ userAgent:'metadata-only fixture' } });
    Object.defineProperty(globalThis, 'sessionStorage', { configurable:true, value:{ getItem(){ reads++; return null; } } });

    const authored = await syntheticCampaignManifest();
    await assert.rejects(() => readDeclaredCheckpoint('a'.repeat(64), 'b'.repeat(64), authored), /Tab checkpoint absent/);
    assert.equal(reads, 1, 'the authored fixture reaches the checkpoint lookup');

    const substituted = structuredClone(authored);
    substituted.id = 'callerSuppliedCampaign';
    await assert.rejects(() => readDeclaredCheckpoint('a'.repeat(64), 'b'.repeat(64), substituted), /Only the declared synthetic example is eligible/);
    assert.equal(reads, 1, 'a caller manifest is rejected before storage access');

    const alteredPolicy = structuredClone(authored);
    alteredPolicy.policy.minStartIntervalMs = 0;
    await assert.rejects(() => readDeclaredCheckpoint('a'.repeat(64), 'b'.repeat(64), alteredPolicy), /Only the declared synthetic example is eligible/);
    assert.equal(reads, 1, 'a modified native-schema manifest is rejected before storage access');
  } finally {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});

test('checkpoint metadata comparison stays bound to the captured identity across an async boundary', async () => {
  const callerManifest = structuredClone(await syntheticCampaignManifest());
  const capturedIdentity = canonical(callerManifest);
  const mockedEvidence = { schemaVersion:1, manifest:structuredClone(callerManifest), rows:[{status:'skipped'}] };
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const pending = gate.then(() => declaredCheckpointMatches(mockedEvidence, capturedIdentity));
  callerManifest.id = 'changed-while-awaiting';
  release();
  assert.equal(await pending, true, 'stored metadata is checked against the captured fixture identity');
  assert.equal(declaredCheckpointMatches({ ...mockedEvidence, manifest:callerManifest }, capturedIdentity), false,
    'substituted stored metadata remains rejected');
  assert.equal(declaredCheckpointMatches({ ...mockedEvidence, schemaVersion:2 }, capturedIdentity), false,
    'acquired-schema evidence is not a declared checkpoint');
  assert.equal(declaredCheckpointMatches({ ...mockedEvidence, rows:[{status:'succeeded'}] }, capturedIdentity), false,
    'complete evidence without missing rows is not a resumable checkpoint');
});
