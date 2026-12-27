import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonical } from '../packages/imports/src/json.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';
import { executePlannedChain } from '../packages/chains/src/chain-executor.ts';

const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

test('executor retains the same immutable artifact bytes that it hashed', async () => {
  const subtle = globalThis.crypto.subtle;
  const original = subtle.digest;
  const entered = deferred(), release = deferred();
  subtle.digest = async (...args) => {
    const digest = await original.apply(subtle, args);
    entered.resolve();
    await release.promise;
    return digest;
  };
  const retained = { value: { label: 'captured' }, receipt: { phase: 'before-hash' } };
  const plan = {
    definition: { schemaVersion: 1, id: 'artifactIntegrity', nodes: [
      { id: 'result', operator: 'fixed-test', parameters: {}, binding: { input: 'source' } }
    ], outputs: ['result'], limits: { maxNodes: 1, concurrency: 1, timeoutMs: 3000, runTimeoutMs: 5000 } },
    inputs: { source: 'fixture' }, order: ['result'], definitionSHA256: '0'.repeat(64), inputsSHA256: '1'.repeat(64)
  };
  try {
    const pending = executePlannedChain(plan, async () => retained);
    await entered.promise;
    retained.value.label = 'mutated-after-operator-return';
    retained.receipt.phase = 'mutated-after-operator-return';
    release.resolve();
    const result = await pending;
    const artifact = result.results[0].artifact;
    assert.deepEqual(artifact.value, { label: 'captured' });
    assert.deepEqual(result.results[0].receipt, { phase: 'before-hash' });
    assert.equal(artifact.sha256, await sha256Text(canonical(artifact.value)));
  } finally {
    release.resolve();
    subtle.digest = original;
  }
});
