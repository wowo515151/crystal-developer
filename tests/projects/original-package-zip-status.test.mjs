import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { inspectOriginalPackageZip } from '../../apps/web/src/original-package-zip-status.ts';
import { decodeResearchPackageZip, encodeResearchPackageZip } from '../../apps/web/src/research-package-zip.ts';
import { sealResearchPackage } from '../../packages/projects/src/research-package.ts';

test('distinguishes verified bytes, absence and verification failure', async () => {
  const bytes = new Uint8Array([80, 75, 3, 4]);
  assert.deepEqual(await inspectOriginalPackageZip(async () => bytes), { state: 'available', bytes });
  assert.deepEqual(await inspectOriginalPackageZip(async () => undefined), { state: 'absent' });
  for (const code of ['DEPENDENCY_UNAVAILABLE', 'INTEGRITY_MISMATCH']) {
    let calls = 0;
    const result = await inspectOriginalPackageZip(async () => { calls++; throw Object.assign(new Error('read failed'), { code }); });
    assert.deepEqual(result, { state: 'unverified' }); assert.equal(calls, 1);
  }
});
test('a later explicit retry can recover without substituting JSON or mutating bytes', async () => {
  const bytes = new Uint8Array([80, 75, 3, 4, 0, 255]);
  const failed = await inspectOriginalPackageZip(async () => { throw new Error('storage unavailable'); });
  assert.equal(failed.state, 'unverified');
  const retried = await inspectOriginalPackageZip(async () => bytes);
  assert.equal(retried.state, 'available'); assert.deepEqual(retried.bytes, bytes);
  assert.deepEqual([...bytes], [80, 75, 3, 4, 0, 255]);
});
test('verified ZIP and retained JSON remain distinct when ZIP bytes fail validation', async () => {
  const hash = async text => createHash('sha256').update(text, 'utf8').digest('hex');
  const sealed = await sealResearchPackage({
    packageId: 'research:zip-recovery', createdAt: '2026-12-01T00:00:00Z',
    producer: { id: 'fixture', version: '1' },
    completeness: { requestedState: 'incomplete', dependencyInventory: 'unknown', reasons: [] },
    replayCompatibility: { state: 'not-assessed' },
    entries: [
      { id: 'source', kind: 'source', path: 'source/source.txt', required: true, availability: 'included', data: 'inert' },
      { id: 'input', kind: 'inputs', path: 'inputs/input.json', required: true, availability: 'included', data: {} },
      { id: 'events', kind: 'events', path: 'events/events.json', required: true, availability: 'included', data: [] }
    ], dependencies: []
  }, hash);
  const retainedHash = await hash(sealed.text);
  const zip = await encodeResearchPackageZip(sealed.manifest, hash);
  const inspect = bytes => inspectOriginalPackageZip(async () => {
    const decoded = await decodeResearchPackageZip(bytes, hash);
    assert.equal(decoded.text, sealed.text);
    return bytes;
  });
  assert.equal((await inspect(zip)).state, 'available');
  const corrupt = zip.slice(); corrupt[0] ^= 1;
  assert.deepEqual(await inspect(corrupt), { state: 'unverified' });
  assert.equal((await inspect(zip)).state, 'available');
  assert.equal(await hash(sealed.text), retainedHash);
});
