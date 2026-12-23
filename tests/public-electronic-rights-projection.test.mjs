import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { projectPublicElectronicBaseline } from '../scripts/public-electronic-rights-projection.mjs';

const baseline = JSON.parse(readFileSync(new URL('../electronic-pipeline/fixtures/baseline-728871/library.json', import.meta.url), 'utf8'));

test('public projection retains only the reviewed aluminum field and preserves history', () => {
  const original = structuredClone(baseline);
  const result = projectPublicElectronicBaseline(baseline);
  assert.deepEqual(result.datasets.map(dataset => dataset.id), ['materials-cloud-al-neutral']);
  assert.equal(result.datasets[0].fields[0].id, 'neutral-electron-density');
  assert.equal(result.withheld.length, 8);
  assert.ok(result.withheld.some(item => item.id === 'materialscloud-nio-down-projectors' && item.status === 'unavailable'));
  result.datasets[0].fields[0].id = 'changed';
  assert.deepEqual(baseline, original);
});

test('unknown identities or changed rights fail closed', () => {
  const unknown = structuredClone(baseline);
  unknown.datasets.push({ id: 'unreviewed' });
  assert.throws(() => projectPublicElectronicBaseline(unknown));
  const changed = structuredClone(baseline);
  changed.datasets.find(dataset => dataset.id === 'materials-cloud-al-neutral').source.license = 'unknown';
  assert.throws(() => projectPublicElectronicBaseline(changed));
});
