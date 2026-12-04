import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ARCHIVED_DATASET_CASES, ELECTRONIC_IMAGE_NAMES, NOMAD_GRAPH_CASES, PUBLISHED_RELEASE_COMMIT,
  validateElectronicMatrixManifest,
} from '../scripts/electronic-ui-matrix-spec.mjs';

function fixture() {
  const waterFields = ['mo4', 'mo5', 'mo6', 'mo7', 'density'].map(id => ({ id, quantity: id === 'density' ? 'electron-density' : 'orbital', sha256: 'a'.repeat(64) }));
  const datasets = ARCHIVED_DATASET_CASES.map(target => ({ id: target.datasetId, providerId: 'archived-orbital-fields', formula: target.formula,
    kind: target.datasetId === 'diamond-lda-gth-szv' ? 'crystal' : 'molecule', geometry: { format: 'xyz', data: '1\nfixture\nC 0 0 0\n', sha256: 'f'.repeat(64) },
    fields: target.datasetId === 'water-b3lyp-631gstar' ? waterFields : [{ id: target.fieldId,
      quantity: target.datasetId === 'diamond-lda-gth-szv' ? 'valence-electron-density' : 'orbital', sha256: 'b'.repeat(64) }] }));
  // Keep a realistic 32-field fixture without making the UI matrix enumerate every orbital.
  let fillerIndex = 0;
  while (datasets.reduce((sum, dataset) => sum + dataset.fields.length, 0) < 30) {
    const dataset = datasets[(fillerIndex % (datasets.length - 1)) + 1];
    dataset.fields.push({ id: `fixture-extra-${fillerIndex++}`, quantity: 'orbital', sha256: 'e'.repeat(64) });
  }
  datasets.push({ id: 'materials-cloud-al-neutral', providerId: 'materials-cloud-electron-density', formula: 'Al',
    provenance: { kind: 'retrieved-data' }, license: 'CC BY 4.0', source: { id: 'mc-al', url: 'https://example.invalid/al', doi: '10.0000/al', license: 'CC BY 4.0', creators: ['Example'] },
    fields: [{ id: 'neutral-electron-density', quantity: 'electron-density', unitsBasis: 'fixture units basis', sha256: 'c'.repeat(64) }] });
  datasets.push({ id: 'materialscloud-nio-down-projectors', providerId: 'materials-cloud-nio-spin-projectors', formula: 'NiO',
    source: { id: '8ag45-80d77', url: 'https://example.invalid/nio', doi: '10.24435/materialscloud:zb-sz', license: 'CC BY 4.0' },
    license: 'CC BY 4.0', fields: [{ id: 'nio-dn-00001', quantity: 'orbital', orbitalKind: 'wannier-function-projector', units: 'source units (not supplied)', unitsUnknown: true, probabilityAllowed: false, sha256: 'd'.repeat(64) }] });
  return { schema: 1, datasets };
}

test('finite electronic UI matrix binds seven archived datasets and distinct Al, NiO source types', () => {
  const result = validateElectronicMatrixManifest(fixture());
  assert.equal(result.datasets.size, 9);
  assert.equal(result.fieldCount, 32);
  assert.equal(ARCHIVED_DATASET_CASES.length, 7);
  assert.equal(NOMAD_GRAPH_CASES.length, 3);
  assert.deepEqual(NOMAD_GRAPH_CASES.map(item => item.program), ['FHI-aims', 'FHI-aims', 'VASP']);
  assert.match(PUBLISHED_RELEASE_COMMIT, /^[a-f0-9]{40}$/u);
  assert.equal(ELECTRONIC_IMAGE_NAMES.length, 19);
  assert.equal(new Set(ELECTRONIC_IMAGE_NAMES).size, ELECTRONIC_IMAGE_NAMES.length);
});

test('matrix refuses a missing target field or changed source quantity', () => {
  const missing = fixture(); missing.datasets.find(item => item.id === 'hydrogen-b3lyp-631gstar').fields[0].id = 'fixture-missing-mo1';
  assert.throws(() => validateElectronicMatrixManifest(missing), /representative field mo1/u);
  const mislabeled = fixture();
  mislabeled.datasets.find(item => item.id === 'materialscloud-nio-down-projectors').fields[0].orbitalKind = 'molecular-orbital';
  assert.throws(() => validateElectronicMatrixManifest(mislabeled), /wannier-function-projector/u);
  const wrongQuantity = fixture();
  wrongQuantity.datasets.find(item => item.id === 'hydrogen-b3lyp-631gstar').fields[0].quantity = 'electron-density';
  assert.throws(() => validateElectronicMatrixManifest(wrongQuantity), /quantity/u);
});

test('matrix requires the one actually published NiO field and rejects an invented second field', () => {
  const extra = fixture();
  extra.datasets.find(item => item.id === 'materialscloud-nio-down-projectors').fields.push({ id: 'invented-second-field', sha256: 'e'.repeat(64) });
  assert.throws(() => validateElectronicMatrixManifest(extra), /only the currently published projector field/u);
});

