import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { researchPackageContentGaps, sealResearchPackage, validateResearchPackageJSON } from '../../packages/projects/src/research-package.ts';

const hash = async text => createHash('sha256').update(text, 'utf8').digest('hex');
function draft() {
  return {
    packageId: 'research:gap-fixture', createdAt: '2026-12-01T00:00:00Z',
    producer: { id: 'fixture', version: '1' },
    completeness: { requestedState: 'incomplete', dependencyInventory: 'unknown', reasons: [] },
    replayCompatibility: { state: 'not-assessed' },
    entries: [
      { id: 'source', kind: 'source', path: 'source/source.txt', required: true, availability: 'included', data: 'inert fixture' },
      { id: 'input', kind: 'inputs', path: 'inputs/input.json', required: true, availability: 'included', data: {} },
      { id: 'events', kind: 'events', path: 'events/session-log.json', required: true, availability: 'unavailable', unavailableReason: 'not-retained' },
      { id: 'artifact', kind: 'artifact-data', path: 'artifacts/result.json', required: false, availability: 'unavailable', unavailableReason: 'redacted' },
      { id: 'reference', kind: 'evidence', path: 'evidence/ref.json', required: false, availability: 'reference-only',
        reference: { dependencyKind: 'data', id: 'data:fixture', version: '1', sha256: 'a'.repeat(64), bytes: 10 } }
    ],
    dependencies: [{ kind: 'data', id: 'data:fixture', version: '1', availability: 'reference-only', sha256: 'a'.repeat(64), bytes: 10 }]
  };
}
test('validated package reports required and optional unembedded entries without payloads', async () => {
  const sealed = await sealResearchPackage(draft(), hash);
  const { manifest } = await validateResearchPackageJSON(sealed.text, hash);
  assert.deepEqual(researchPackageContentGaps(manifest), [
    { id: 'events', kind: 'events', path: 'events/session-log.json', required: true, availability: 'unavailable', reason: 'not-retained' },
    { id: 'artifact', kind: 'artifact-data', path: 'artifacts/result.json', required: false, availability: 'unavailable', reason: 'redacted' },
    { id: 'reference', kind: 'evidence', path: 'evidence/ref.json', required: false, availability: 'reference-only', reason: null }
  ]);
  assert.equal(manifest.completeness.state, 'incomplete');
  const mutable = JSON.parse(JSON.stringify(manifest));
  const projected = researchPackageContentGaps(mutable);
  mutable.entries[2].path = 'changed.json';
  assert.equal(projected[0].path, 'events/session-log.json');
  assert.ok(Object.isFrozen(projected) && projected.every(Object.isFrozen));
  assert.ok(projected.every(row => !('data' in row) && !('reference' in row)));
});
test('included entries do not appear as missing and projection does not change the manifest', async () => {
  const input = draft();
  input.entries = input.entries.slice(0, 3);
  input.entries[2] = { id: 'events', kind: 'events', path: 'events/session-log.json', required: true, availability: 'included', data: [] };
  input.dependencies = [];
  const sealed = await sealResearchPackage(input, hash);
  const before = JSON.stringify(sealed.manifest);
  assert.deepEqual(researchPackageContentGaps(sealed.manifest), []);
  assert.equal(JSON.stringify(sealed.manifest), before);
});
