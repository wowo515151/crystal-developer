import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { projectPublicElectronicBaseline } from '../scripts/public-electronic-rights-projection.mjs';
import { stageVerifiedElectronicBaseline } from '../scripts/stage-verified-electronic-baseline.mjs';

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

test('public staging writes only the approved field and declares withheld entries', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'crystal-public-rights-'));
  try {
    const destinationRoot = path.join(root, 'orbitals');
    const outputEvidencePath = path.join(root, 'receipt.json');
    const receipt = stageVerifiedElectronicBaseline({ destinationRoot, outputEvidencePath, publicRights: true,
      identity: { sourceRepository: 'wowo515151/crystal-developer', sourceRef: 'refs/heads/main',
        sourceCommit: 'a'.repeat(40), workflowRunId: '1', workflowRunAttempt: '1' } });
    const manifest = JSON.parse(readFileSync(path.join(destinationRoot, 'library.json'), 'utf8'));
    assert.deepEqual(manifest.datasets.map(dataset => dataset.id), ['materials-cloud-al-neutral']);
    assert.equal(manifest.publicAvailability.withheld.length, 8);
    assert.equal(receipt.fieldCount, 1);
    assert.equal(receipt.baseline.fieldCount, 32);
    for (const dataset of baseline.datasets.filter(dataset => dataset.id !== 'materials-cloud-al-neutral')) {
      for (const field of dataset.fields) assert.equal(existsSync(path.join(destinationRoot, field.file)), false);
    }
  } finally {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('crystal-public-rights-'));
    rmSync(root, { recursive: true, force: true });
  }
});
