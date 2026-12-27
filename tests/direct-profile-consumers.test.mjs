import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyDirectConsumers } from '../scripts/inventory-direct-profile-consumers.mjs';

const targetPath = 'apps/web/generated-discovery/view.mjs';
const targetSHA256 = 'a'.repeat(64), staleSHA256 = 'b'.repeat(64);
const profile = (name, files, sha256 = 'c'.repeat(64)) => ({
  path: `solver-pipeline/hosted-${name}/profile.json`, sha256, files: files.map(value => ({ path: targetPath, sha256: value }))
});
const workflow = (name, profilePath, profileSHA256) => ({ path: `.github/workflows/${name}.yml`, profilePath, profileSHA256 });

test('classifies exact, stale, missing and unreachable direct profile consumers', () => {
  const exact = profile('exact', [targetSHA256]);
  const stale = profile('stale', [staleSHA256], 'd'.repeat(64));
  const missing = { path: 'solver-pipeline/hosted-missing/profile.json', sha256: 'e'.repeat(64), files: [] };
  const unreachable = profile('unreachable', [staleSHA256], 'f'.repeat(64));
  const result = classifyDirectConsumers({ targetPath, targetSHA256, profiles: [exact, stale, missing, unreachable], workflows: [
    workflow('exact-consumer', exact.path, exact.sha256),
    workflow('stale-consumer', stale.path, '9'.repeat(64)),
    workflow('missing-consumer', missing.path, missing.sha256)
  ], profileCatalog: [exact, stale, missing] });
  assert.deepEqual(result.profiles.map(row => row.state), ['exact', 'stale', 'missing', 'unreachable']);
  assert.deepEqual(result.workflows.map(row => row.profileState), ['exact', 'stale']);
  assert.deepEqual(result.profiles[0].reachableBy, ['.github/workflows/exact-consumer.yml']);
  assert.equal(result.profiles[3].reachableBy.length, 0);
  const outsider = classifyDirectConsumers({ targetPath, targetSHA256, profiles: [exact], profileCatalog: [exact],
    workflows: [workflow('unrelated', 'solver-pipeline/hosted-other/profile.json', '8'.repeat(64))] });
  assert.equal(outsider.workflows.length, 0);
});

test('fails closed on duplicate profiles and malformed target bindings', () => {
  const row = profile('one', [targetSHA256]);
  assert.throws(() => classifyDirectConsumers({ targetPath, targetSHA256, profiles: [row, row], workflows: [] }), /Duplicate profile path/);
  assert.throws(() => classifyDirectConsumers({ targetPath: '../escape', targetSHA256, profiles: [], workflows: [] }), /Invalid target binding/);
});
