import test from 'node:test';
import assert from 'node:assert/strict';
import { archivedFields, materialsCloudFields, materialsCloudNioProjectors, cafesSpatialFields } from '../dataviewer/clients/field-library.mjs';
const field = (id, quantity) => ({ id, label:id, quantity, units:quantity==='orbital'?'bohr^-3/2':'electron/bohr^3', file:id+'.cube',bytes:12,textBytes:12,sha256:'a'.repeat(64),textSHA256:'b'.repeat(64),grid:{size:[2,2,2]} });
const manifest = {datasets:[
  {id:'water-reference',name:'Water',formula:'H2O',kind:'molecule',providerId:'archived-orbital-fields',geometry:{format:'xyz',units:'angstrom',data:'1\nfixture\nO 0 0 0\n'},fields:[field('homo','orbital')],provenance:{kind:'archived-reference',description:'Existing reference data; no new calculation',sourceUrl:'https://data.example/reference'},license:'Project-authored'},
  {id:'al-neutral',name:'Aluminum neutral',formula:'Al',providerId:'materials-cloud-electron-density',geometry:{format:'xyz',units:'angstrom',data:'1\nfixture\nAl 0 0 0\n',latticeVectorsAngstrom:[[3,0,0],[0,3,0],[0,0,3]]},fields:[field('rho','electron-density')],provenance:{kind:'retrieved-data',sourceUrl:'https://archive.materialscloud.org/records/example'},license:'CC BY 4.0'},
  {id:'materialscloud-nio-down-projectors',name:'Nickel oxide (NiO) · spin-down Wannier/projector field 1',formula:'NiO',kind:'crystal',providerId:'materials-cloud-nio-spin-projectors',geometry:{format:'xyz',units:'angstrom',data:'2\nfixture geometry\nNi 0 0 0\nO 1 1 1\n',latticeVectorsAngstrom:[[3,0,0],[0,3,0],[0,0,3]]},fields:[{...field('nio-dn-00001','orbital'),orbitalKind:'wannier-function-projector',units:'source units (not supplied)',unitsUnknown:true,probabilityAllowed:false}],provenance:{kind:'retrieved-data',sourceUrl:'https://archive.materialscloud.org/records/8ag45-80d77',description:'Deposited real-space spin-down Wannier/projector field; not a molecular orbital.'},license:'CC BY 4.0'},
]};
const options={fetchImpl:async()=>new Response(JSON.stringify(manifest),{headers:{'content-type':'application/json'}})};
test('field discovery respects provider and formula/name rather than offering unrelated volumes',async()=>{
  assert.equal((await archivedFields.search('H2O',options)).length,1);
  assert.equal((await archivedFields.search('water',options))[0].volume.fieldId,'homo');
  assert.equal((await archivedFields.search('H4O2',options)).length,0);
  assert.equal((await materialsCloudFields.search('Al',options))[0].metadata.commonName,'Aluminum neutral');
  assert.equal((await materialsCloudFields.search('Water',options)).length,0);
  const nio = await materialsCloudNioProjectors.search('NiO',options);
  assert.equal(nio.length,1);
  assert.equal(nio[0].metadata.providerId,'materials-cloud-nio-spin-projectors');
  assert.equal(nio[0].metadata.orbitalKind,'wannier-function-projector');
  assert.equal(nio[0].metadata.unitsUnknown,true);
  assert.equal(nio[0].metadata.probabilityAllowed,false);
  assert.equal((await materialsCloudNioProjectors.search('Al',options)).length,0);
});
test('field selection retains its own geometry, cell, license and matching field identity',async()=>{
  const record=await materialsCloudFields.load('al-neutral::rho',options);
  assert.equal(record.data,manifest.datasets[1].geometry.data);
  assert.equal(record.license,'CC BY 4.0');
  assert.deepEqual(record.metadata.latticeVectors,manifest.datasets[1].geometry.latticeVectorsAngstrom);
  assert.deepEqual(record.volume,{datasetId:'al-neutral',fieldId:'rho'});
  await assert.rejects(archivedFields.load('al-neutral::rho',options),/does not belong/u);
  await assert.rejects(materialsCloudFields.load('../elsewhere',options),/dataset and field/u);
  const nio = await materialsCloudNioProjectors.load('materialscloud-nio-down-projectors::nio-dn-00001',options);
  assert.equal(nio.source,'materials-cloud-nio-spin-projectors');
  assert.equal(nio.license,'CC BY 4.0');
  assert.equal(nio.metadata.orbitalKind,'wannier-function-projector');
  assert.equal(nio.metadata.unitsUnknown,true);
  assert.equal(nio.metadata.probabilityAllowed,false);
  assert.equal(nio.sourceUrl,'https://archive.materialscloud.org/records/8ag45-80d77');
  assert.deepEqual(nio.volume,{datasetId:'materialscloud-nio-down-projectors',fieldId:'nio-dn-00001'});
});

test('CAFES local search binds exact formula and molecule ID to its source frame and default source orbital', async () => {
  const sampleId = 'qm9_000001:frame-000217';
  const moleculeId = 'qm9_000001';
  const sourceDataset = {
    id: 'cafes-qm9-000001-frame-000217', name: `CAFES-QM9 ${moleculeId} · sample ${sampleId}`,
    formula: 'CH4', providerId: 'cafes-qm9-spatial', kind: 'molecule',
    geometry: { format: 'xyz', units: 'angstrom', data: '5\nsource frame\nC 0 0 0\nH 1 0 0\nH 0 1 0\nH 0 0 1\nH -1 0 0\n', sampleId },
    source: { provider: 'CAFES-QM9', moleculeId, sampleId, recordId: '23068308', doi: '10.5281/zenodo.23068308',
      url: 'https://zenodo.org/records/23068308', license: 'CC BY 4.0' },
    provenance: { sourceUrl: 'https://zenodo.org/records/23068308', sourceSampleId: sampleId },
    fields: [{ ...field('rhf-mo-5', 'orbital'), sourceOccupation: 2, evaluator: undefined }],
  };
  const exactSample = { sample_id: sampleId, molecule_id: moleculeId, formula: 'CH4', status: 'retained',
    artifact: 'samples/qm9_000001__frame-000217.json.gz', raw_json_bytes: 800, raw_json_sha256: 'a'.repeat(64),
    gzip_bytes: 240, gzip_sha256: 'b'.repeat(64) };
  const localManifest = { datasets: [sourceDataset], cafesSpatialCatalogue: {
    record: 'https://zenodo.org/records/23068308', doi: '10.5281/zenodo.23068308', license: 'CC BY 4.0', samples: [exactSample],
  } };
  const localOptions = { fetchImpl: async () => new Response(JSON.stringify(localManifest), { headers: { 'content-type': 'application/json' } }) };
  const hits = await cafesSpatialFields.search('CH4', localOptions);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, moleculeId);
  assert.equal(hits[0].metadata.formula, 'CH4');
  assert.deepEqual(hits[0].volume, { datasetId: sourceDataset.id, fieldId: 'rhf-mo-5' });
  const loaded = await cafesSpatialFields.load(moleculeId, localOptions);
  assert.equal(loaded.data, sourceDataset.geometry.data);
  assert.equal(loaded.metadata.sourceSampleId, sampleId);
  assert.deepEqual(loaded.volume, { datasetId: sourceDataset.id, fieldId: 'rhf-mo-5' });
  assert.equal((await cafesSpatialFields.search('id:qm9_000001', localOptions)).length, 1);
  assert.equal((await cafesSpatialFields.search('ethane', localOptions)).length, 0);
  await assert.rejects(cafesSpatialFields.load('qm9_000002', localOptions), /not present in the retained catalogue/u);
});
