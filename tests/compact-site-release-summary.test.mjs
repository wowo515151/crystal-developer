import assert from 'node:assert/strict';
import test from 'node:test';
import { compactSiteReleaseDatasetSummary } from '../scripts/compact-site-release-summary.mjs';

test('site release summarizes field quantities without duplicating field hashes', () => {
  const summary = compactSiteReleaseDatasetSummary([{ id: 'cafes-1', providerId: 'cafes-qm9-spatial',
    origin: 'stored-source-GTO-evaluation-no-solver', atoms: 5, fields: [
      { id: 'rhf-mo-0', quantity: 'orbital', bytes: 100, sha256: 'a'.repeat(64) },
      { id: 'rhf-mo-1', quantity: 'orbital', bytes: 100, sha256: 'b'.repeat(64) },
      { id: 'ccsd-density', quantity: 'electron-density', bytes: 100, sha256: 'c'.repeat(64) },
    ] }]);
  assert.deepEqual(summary, [{ id: 'cafes-1', providerId: 'cafes-qm9-spatial',
    origin: 'stored-source-GTO-evaluation-no-solver', atoms: 5, fieldCount: 3,
    quantities: { orbital: 2, 'electron-density': 1 } }]);
  assert.equal(JSON.stringify(summary).includes('sha256'), false);
  assert.equal(JSON.stringify(summary).includes('rhf-mo-'), false);
});
