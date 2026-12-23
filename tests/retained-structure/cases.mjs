import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { inspectRetainedStructure } from '../../packages/sdk/src/retained-structure-native.mjs';
import { dispatchRetainedStructureAgent } from '../../packages/sdk/src/retained-structure-agent.mjs';
import { canonicalPackJson } from '../../packages/data/src/pack.ts';

const dir = '../../apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const command = value => JSON.stringify({ protocolVersion: 1, requestId: 'retained-test', method: 'catalogue.structure', arguments: [value] });
export async function runRetainedStructureCases(step) {
  const manifestBytes = await readFile(new URL(dir + 'manifest.json', import.meta.url));
  assert.equal(sha(manifestBytes), '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3');
  const manifest = JSON.parse(manifestBytes);
  const shard = manifest.shards.find(s => s.kind === 'structures');
  assert.equal(shard.path, 'structures/structures_000_bb9b5e88b383c3fc.json');
  const bytes = await readFile(new URL(dir + shard.path, import.meta.url));
  assert.equal(sha(bytes), shard.sha256);
  const source = JSON.parse(bytes);
  let listing;
  await step('finite-list', async () => {
    listing = await inspectRetainedStructure({ operation: 'list' });
    assert.equal(listing.structures.length, 28);
    assert.deepEqual(listing.structures.map(x => x.structureId).sort(), source.map(x => x.id).sort());
    const agent = JSON.parse(await dispatchRetainedStructureAgent(command({ operation: 'list' })));
    assert.equal(agent.ok, true); assert.deepEqual(agent.value, listing);
  });
  await step('selected-source-geometry', async () => {
    for (const record of ['JVASP-1002', 'JVASP-10076', 'JVASP-101']) {
      const original = source.find(s => s.id.endsWith(':' + record + ':structure'));
      assert.ok(original);
      const request = { operation: 'inspect', structureId: original.id };
      const result = await inspectRetainedStructure(request);
      assert.deepEqual(result.structure, original);
      assert.equal(result.structureSHA256, sha(canonicalPackJson(original)));
      assert.equal(result.material.phaseId, original.phaseId);
      assert.equal(result.pack.manifestSHA256, sha(manifestBytes));
      assert.equal(result.measuredPropertyInheritance, false);
      assert.equal(result.material.measuredSpecimen.status, 'unknown');
      const agent = JSON.parse(await dispatchRetainedStructureAgent(command(request)));
      assert.equal(agent.ok, true); assert.deepEqual(agent.value, result);
    }
  });
  await step('invalid-missing-cancelled', async () => {
    await assert.rejects(inspectRetainedStructure({ operation: 'inspect', structureId: 'missing' }), { code: 'NOT_FOUND' });
    await assert.rejects(inspectRetainedStructure({ operation: 'list', url: 'https://example.invalid' }), { code: 'VALIDATION_FAILED' });
    await assert.rejects(inspectRetainedStructure({ operation: 'inspect', structureId: '../bad' }), { code: 'VALIDATION_FAILED' });
    const abort = new AbortController(); abort.abort();
    await assert.rejects(inspectRetainedStructure({ operation: 'list' }, abort.signal), { code: 'CANCELLED' });
    const response = JSON.parse(await dispatchRetainedStructureAgent(command({ operation: 'list' }), abort.signal));
    assert.equal(response.error.code, 'CANCELLED');
    const invalid = JSON.parse(await dispatchRetainedStructureAgent('{"method":"other"}'));
    assert.equal(invalid.ok, false);
  });
}
