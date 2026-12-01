import test from 'node:test';
import assert from 'node:assert/strict';
import { releaseEvidenceProjection } from './release-evidence-projection.mjs';
test('release reports retain evidence identities without source, emission or raw exception bodies', () => {
  const snapshot = { documentId: 'document:fixture', revision: 7, source: 'private-source-marker', hash: 'a'.repeat(64) };
  const original = { state: 'succeeded', result: { run: { source: snapshot }, compilation: {
    emitted: { javascript: 'private-emission-marker', sourceMap: 'private-map-marker' },
    diagnostics: [{ code: 2322, severity: 'error', message: 'private-diagnostic-marker', rawStack: 'private-stack-marker', line: 3 }] } },
    startupEdit: { source: snapshot.source, editor: snapshot.source }, pageErrors: ['private-page-marker'] };
  const serialized = JSON.stringify(original, releaseEvidenceProjection), report = JSON.parse(serialized);
  assert.equal(serialized.includes('private-'), false);
  assert.equal(report.result.run.source.hash, snapshot.hash); assert.equal(report.result.run.source.revision, 7);
  assert.match(report.result.compilation.emitted.javascriptHash, /^[a-f0-9]{64}$/);
  assert.deepEqual(report.result.compilation.diagnostics, [{ code: 2322, severity: 'error', line: 3 }]);
  assert.equal(original.result.run.source.source, 'private-source-marker');
  assert.equal(report.state, 'succeeded');
});
