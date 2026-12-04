import assert from 'node:assert/strict';

export const PUBLISHED_RELEASE_COMMIT = '75a075ad0da27909405a11a7879c706743d8d6e8';
export const ARCHIVED_DATASET_CASES = Object.freeze([
  { datasetId: 'water-b3lyp-631gstar', formula: 'H2O', fieldId: 'mo5', label: 'water archived HOMO' },
  { datasetId: 'methane-b3lyp-631gstar', formula: 'CH4', fieldId: 'mo5', label: 'methane archived HOMO' },
  { datasetId: 'ammonia-b3lyp-631gstar', formula: 'H3N', fieldId: 'mo5', label: 'ammonia archived HOMO' },
  { datasetId: 'carbon-dioxide-b3lyp-631gstar', formula: 'CO2', fieldId: 'mo11', label: 'carbon dioxide archived HOMO' },
  { datasetId: 'benzene-b3lyp-631gstar', formula: 'C6H6', fieldId: 'mo21', label: 'benzene archived HOMO' },
  { datasetId: 'hydrogen-b3lyp-631gstar', formula: 'H2', fieldId: 'mo1', label: 'hydrogen archived HOMO' },
  { datasetId: 'diamond-lda-gth-szv', formula: 'C', fieldId: 'valence-density', label: 'diamond archived valence density' },
]);

export const NOMAD_GRAPH_CASES = Object.freeze([
  { query: 'Si', recordId: '1EJK0UuAd17kH1qdaTkAR_ISH9nc', program: 'FHI-aims', formula: 'Si' },
  { query: 'Al2O3', recordId: 'Wq4p4eJG7cDP_W5LiW9rjvowkwUA', program: 'FHI-aims', formula: 'Al2O3' },
  { query: 'id:4L2AFCIuYbEwEw-qWFU-ECNhrw_0', recordId: '4L2AFCIuYbEwEw-qWFU-ECNhrw_0', program: 'VASP', formula: 'Si' },
]);

export const ELECTRONIC_IMAGE_NAMES = Object.freeze([
  'archive-water-mo5.png', 'archive-water-mo6.png', 'archive-water-density.png',
  'archive-methane-mo5.png', 'archive-ammonia-mo5.png', 'archive-carbon-dioxide-mo11.png',
  'archive-benzene-mo21.png', 'archive-hydrogen-mo1.png', 'archive-diamond-valence-density.png',
  'materials-cloud-al-density.png', 'materials-cloud-nio-projector-phase.png', 'materials-cloud-nio-projector-cloud.png',
  'nomad-fhi-si-bands.png', 'nomad-fhi-si-dos.png', 'nomad-fhi-al2o3-bands.png', 'nomad-fhi-al2o3-dos.png',
  'nomad-vasp-si-bands.png', 'nomad-vasp-si-dos.png', 'mobile-nioprojector-field.png',
]);

export function validateElectronicMatrixManifest(manifest) {
  assert.ok(manifest && Array.isArray(manifest.datasets), 'source field manifest must contain datasets');
  assert.equal(manifest.schema, 1, 'published source field manifest schema must remain version 1');
  assert.equal(manifest.datasets.length, 9, 'the current published field catalogue must retain nine datasets');
  const fieldCount = manifest.datasets.reduce((sum, dataset) => sum + (Array.isArray(dataset.fields) ? dataset.fields.length : 0), 0);
  const providers = new Set(manifest.datasets.map(dataset => dataset.providerId));
  assert.deepEqual([...providers].sort(), ['archived-orbital-fields', 'materials-cloud-electron-density', 'materials-cloud-nio-spin-projectors']);

  const datasets = new Map(manifest.datasets.map(dataset => [dataset.id, dataset]));
  for (const target of ARCHIVED_DATASET_CASES) {
    const dataset = datasets.get(target.datasetId);
    assert.ok(dataset, `published manifest is missing archived dataset ${target.datasetId}`);
    assert.equal(dataset.providerId, 'archived-orbital-fields');
    assert.equal(dataset.formula, target.formula, `${target.datasetId} formula differs from the bounded case definition`);
    assert.ok(dataset.geometry?.format === 'xyz' && typeof dataset.geometry.data === 'string');
    assert.match(dataset.geometry.sha256 || '', /^[a-f0-9]{64}$/iu, `${target.datasetId} geometry must be hash locked`);
    const field = dataset.fields.find(item => item.id === target.fieldId);
    assert.ok(field, `${target.datasetId} does not contain representative field ${target.fieldId}`);
    assert.equal(field.quantity, target.datasetId === 'diamond-lda-gth-szv' ? 'valence-electron-density' : 'orbital',
      `${target.datasetId}/${target.fieldId} quantity differs from the selected UI case`);
    assert.match(field.sha256 || '', /^[a-f0-9]{64}$/iu, `${target.datasetId}/${target.fieldId} must remain hash locked`);
  }
  const water = datasets.get('water-b3lyp-631gstar');
  for (const fieldId of ['mo5', 'mo6', 'density']) {
    const field = water.fields.find(item => item.id === fieldId);
    assert.ok(field, `water deep-control field ${fieldId} is required`);
    assert.match(field.sha256 || '', /^[a-f0-9]{64}$/iu);
  }
  assert.equal(water.fields.find(item => item.id === 'mo5').quantity, 'orbital');
  assert.equal(water.fields.find(item => item.id === 'mo6').quantity, 'orbital');
  assert.equal(water.fields.find(item => item.id === 'density').quantity, 'electron-density');

  const aluminum = manifest.datasets.find(dataset => dataset.providerId === 'materials-cloud-electron-density');
  assert.equal(aluminum?.id, 'materials-cloud-al-neutral');
  assert.deepEqual(aluminum.fields.map(field => field.id), ['neutral-electron-density']);
  assert.equal(aluminum.fields[0].quantity, 'electron-density');
  assert.match(aluminum.fields[0].sha256 || '', /^[a-f0-9]{64}$/iu, 'Al field must remain hash locked');
  assert.equal(aluminum.provenance?.kind, 'retrieved-data');
  assert.ok(aluminum.source?.id && /^https:\/\//u.test(aluminum.source.url || '') && aluminum.source.doi
    && Array.isArray(aluminum.source.creators) && aluminum.source.creators.length, 'Al source attribution must retain record identity, DOI, URL and creators');
  assert.match(aluminum.license || aluminum.source?.license || '', /CC\s*BY\s*4\.0/iu);
  assert.ok(aluminum.fields[0].unitsBasis, 'Al density must retain its qualified sampling and units basis');

  const nio = manifest.datasets.find(dataset => dataset.providerId === 'materials-cloud-nio-spin-projectors');
  assert.equal(nio?.id, 'materialscloud-nio-down-projectors');
  assert.deepEqual(nio.fields.map(field => field.id), ['nio-dn-00001'], 'only the currently published projector field is in scope');
  assert.equal(nio.fields[0].orbitalKind, 'wannier-function-projector');
  assert.equal(nio.fields[0].quantity, 'orbital');
  assert.equal(nio.fields[0].unitsUnknown, true);
  assert.equal(nio.fields[0].probabilityAllowed, false);
  assert.equal(nio.fields[0].units, 'source units (not supplied)');
  assert.match(nio.fields[0].sha256 || '', /^[a-f0-9]{64}$/iu, 'NiO field must remain hash locked');
  assert.equal(nio.source?.id, '8ag45-80d77');
  assert.match(nio.source?.doi || '', /10\.24435\/materialscloud:zb-sz/iu);
  assert.match(nio.license || nio.source?.license || '', /CC\s*BY\s*4\.0/iu);
  assert.equal(fieldCount, 32, 'the current published field catalogue must retain 32 fields');
  return { datasets, fieldCount };
}

