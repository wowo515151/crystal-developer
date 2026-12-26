import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { planRetainedElectronicInputEdit, retainedElectronicFreshnessForIdentity,
  retainedElectronicStudyIdentity } from '../apps/web/owned-workbench/retained-electronic-invalidation.mjs';

const identity = Object.freeze({ projectId: 'synthetic-study-1', projectRevision: 7,
  structureId: 'jarvis:v11:fixture:JVASP-1:structure', structureSHA256: 'a'.repeat(64), packSHA256: 'b'.repeat(64) });
const edit = input => ({ input, beforeSHA256: 'c'.repeat(64), afterSHA256: 'd'.repeat(64) });

test('projection edit exposes exact study binding, invalidates dependent electronic outputs and preserves plane geometry', async () => {
  const preview = await planRetainedElectronicInputEdit(identity, edit('projectionInput'));
  assert.equal(preview.studyIdentity.structureId, identity.structureId);
  assert.equal(preview.studyIdentity.structureSHA256, identity.structureSHA256);
  assert.equal(preview.edit.beforeSHA256, 'c'.repeat(64));
  assert.equal(preview.edit.afterSHA256, 'd'.repeat(64));
  assert.deepEqual(preview.plan.invalidated.map(row => row.nodeId),
    ['projection', 'density', 'densityView', 'spectrum', 'spectrumView', 'motion']);
  assert.equal(preview.retention.density.status, 'stale');
  assert.equal(preview.retention.spectrum.status, 'stale');
  assert.deepEqual(preview.retention.plane, { nodeId: 'planeGeometry', status: 'independent-of-declared-input-changes',
    integrityRecheckRequired: true });
});

test('single supplied product edits invalidate only that product and keep independent branches eligible for integrity recheck', async () => {
  const preview = await planRetainedElectronicInputEdit(identity, edit('stateDensityInput'));
  assert.deepEqual(preview.plan.invalidated.map(row => row.nodeId), ['density', 'densityView']);
  assert.equal(preview.retention.projection.status, 'independent-of-declared-input-changes');
  assert.equal(preview.retention.spectrum.status, 'independent-of-declared-input-changes');
  assert.equal(preview.retention.motion.status, 'independent-of-declared-input-changes');
  assert.equal(preview.retention.plane.integrityRecheckRequired, true);
});

test('structure edit invalidates the complete study, transport-mesh edit stays on its declared branch, and cancellation fails closed', async () => {
  const structure = await planRetainedElectronicInputEdit(identity, edit('structure'));
  assert.equal(structure.plan.invalidated.length, 10);
  assert.ok(Object.values(structure.retention).every(row => row.status === 'stale'));
  const mesh = await planRetainedElectronicInputEdit(identity, edit('transportMesh'));
  assert.deepEqual(mesh.plan.invalidated.map(row => row.nodeId), ['transport', 'transportView']);
  assert.equal(mesh.retention.plane.status, 'independent-of-declared-input-changes');
  const prerequisites = await planRetainedElectronicInputEdit(identity, edit('eligibilityInput'));
  assert.deepEqual(prerequisites.plan.invalidated.map(row => row.nodeId), ['eligibility']);
  await assert.rejects(() => planRetainedElectronicInputEdit(identity, edit('motionInput'), AbortSignal.abort()),
    error => error.code === 'CANCELLED');
});

test('workbench renders a live accessible preview with explicit cancel and reset controls', () => {
  const view = readFileSync(new URL('../apps/web/owned-workbench/retained-plane-view.mjs', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../apps/web/owned-workbench/index.html', import.meta.url), 'utf8');
  const browserService = readFileSync(new URL('../packages/sdk/src/chain-invalidation-browser.mjs', import.meta.url), 'utf8');
  assert.match(view, /planRetainedElectronicInputEdit\(/);
  assert.match(view, /checkMultiChainNodeRetention/);
  assert.match(view, /retainedElectronicFreshnessForIdentity/);
  assert.match(view, /freshElectronicOutputs = new Map\(\)/);
  assert.match(view, /chain-invalidation-browser\.mjs/);
  assert.match(browserService, /\.\.\/\.\.\/chains\/src\/chain-invalidation\.ts/);
  assert.doesNotMatch(browserService, /chain-executor|NativeScheduler|node:/);
  assert.match(view, /electronic-invalidation-cancel/);
  assert.match(view, /electronic-invalidation-reset/);
  assert.match(html, /aria-label="Electronic study dependency invalidation preview"/);
  assert.match(html, /data-part="electronic-invalidation-status" role="status" aria-live="polite"/);
  assert.match(html, /data-part="electronic-invalidation-rows"/);
});

test('an incomplete source binding cannot start a retained study invalidation plan', () => {
  assert.throws(() => retainedElectronicStudyIdentity({ ...identity, structureSHA256: null }),
    error => error.code === 'STALE_SELECTION');
});

test('a freshly rechecked product stays bound to exact project, revision and source identity', () => {
  assert.deepEqual(retainedElectronicFreshnessForIdentity(identity, { ...identity }), { status: 'freshly-rechecked' });
  for (const change of [
    { projectRevision: identity.projectRevision + 1 },
    { structureId: 'jarvis:v11:fixture:JVASP-2:structure' },
    { structureSHA256: 'e'.repeat(64) },
    { packSHA256: 'f'.repeat(64) }
  ]) {
    const result = retainedElectronicFreshnessForIdentity(identity, { ...identity, ...change });
    assert.equal(result.status, 'stale');
    assert.equal(result.code, 'STALE_SELECTION');
  }
  assert.equal(retainedElectronicFreshnessForIdentity(identity, null).status, 'stale');
});
