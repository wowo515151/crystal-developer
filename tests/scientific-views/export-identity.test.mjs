import assert from 'node:assert/strict';
import { checkResultTransferPage } from '../../apps/web/src/scientific-view-data.ts';

// Authored transport metadata only. No renderer or scientific execution.
const summary = { id: 'artifact:a', runId: 'run:a' };
const first = { artifactId: summary.id, runId: summary.runId, offset: 0, limit: 1000, total: 2400, truncated: true };
checkResultTransferPage(first, summary, 0);
checkResultTransferPage({ ...first, offset: 1000 }, summary, 1000, 2400);
for (const changed of [
  { artifactId: 'artifact:b' }, { runId: 'run:b' }, { offset: 1 }, { limit: 999 },
  { total: 2401 }, { total: -1 }, { total: Infinity }, { total: 2097153 }
]) {
  assert.throws(() => checkResultTransferPage({ ...first, ...changed }, summary, 0, 2400),
    /Native export chunk identity or count changed/);
}
assert.throws(() => checkResultTransferPage({ ...first, total: NaN }, summary, 0));
console.log('EXPORT_IDENTITY_PASS');
