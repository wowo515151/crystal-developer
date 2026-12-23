import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { projectPublicElectronicBaseline } from '../scripts/public-electronic-rights-projection.mjs';
import { stageVerifiedElectronicBaseline } from '../scripts/stage-verified-electronic-baseline.mjs';
import { buildCafesSpatialLibrary } from '../scripts/build-cafes-spatial-library.mjs';
import { validateElectronicPackage } from '../scripts/validate-electronic-package.mjs';
import { publicUnavailableEntries } from '../dataviewer/orbitals/public-availability.mjs';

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

test('public availability names withheld sources without creating selectable fields', () => {
  const projection = projectPublicElectronicBaseline(baseline);
  const manifest = { datasets: projection.datasets, publicAvailability: { profile: 'al-only-v1', withheld: projection.withheld } };
  const entries = publicUnavailableEntries(manifest);
  assert.equal(entries.length, 8);
  assert.ok(entries.some(entry => entry.label === 'NiO spin-down projector'));
  assert.ok(entries.every(entry => !Object.hasOwn(entry, 'file') && !Object.hasOwn(entry, 'fields')));
  assert.deepEqual(publicUnavailableEntries({ datasets: projection.datasets }), []);
  assert.throws(() => publicUnavailableEntries({ ...manifest, datasets: [...manifest.datasets, baseline.datasets[0]] }));
  assert.throws(() => publicUnavailableEntries({ ...manifest, publicAvailability: { ...manifest.publicAvailability, withheld: [] } }));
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

test('public electronic package merges and validates only eligible baseline and licensed CAFES data', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'crystal-public-rights-'));
  const identity = { sourceRepository: 'wowo515151/crystal-developer', sourceRef: 'refs/heads/main',
    sourceCommit: 'a'.repeat(40), workflowRunId: '1', workflowRunAttempt: '1' };
  try {
    const orbitalsRoot = path.join(root, 'dataviewer', 'orbitals');
    const evidencePath = path.join(root, 'receipt.json');
    stageVerifiedElectronicBaseline({ destinationRoot: orbitalsRoot, outputEvidencePath: evidencePath, identity, publicRights: true });
    buildCafesSpatialLibrary({ orbitalsRoot, evidencePath,
      stagedCatalogueDir: path.resolve('electronic-pipeline/fixtures/cafes-qm9/catalogue'),
      noticePath: path.resolve('electronic-pipeline/fixtures/cafes-qm9/NOTICE.md'), sourceCommit: identity.sourceCommit });
    const { manifest, summary } = validateElectronicPackage({ siteRoot: root, evidencePath, identity });
    assert.equal(manifest.datasets.length, 101);
    assert.equal(summary.fieldCount, 9338);
    assert.equal(summary.archivedDatasetCount, 0);
    assert.equal(summary.nioProjector, undefined);
    assert.equal(summary.cafesSpatialMoleculeCount, 100);
    for (const dataset of baseline.datasets.filter(dataset => dataset.id !== 'materials-cloud-al-neutral')) {
      for (const field of dataset.fields) assert.equal(existsSync(path.join(orbitalsRoot, field.file)), false);
    }
  } finally {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('crystal-public-rights-'));
    rmSync(root, { recursive: true, force: true });
  }
});
