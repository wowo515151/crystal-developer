import test from 'node:test';
import assert from 'node:assert/strict';
import { archivedFields, materialsCloudFields } from '../dataviewer/clients/field-library.mjs';
const field = (id, quantity) => ({ id, label:id, quantity, units:quantity==='orbital'?'bohr^-3/2':'electron/bohr^3', file:id+'.cube',bytes:12,textBytes:12,sha256:'a'.repeat(64),textSHA256:'b'.repeat(64),grid:{size:[2,2,2]} });
const manifest = {datasets:[
  {id:'water-reference',name:'Water',formula:'H2O',kind:'molecule',providerId:'archived-orbital-fields',geometry:{format:'xyz',units:'angstrom',data:'1\nfixture\nO 0 0 0\n'},fields:[field('homo','orbital')],provenance:{kind:'archived-reference',description:'Existing reference data; no new calculation',sourceUrl:'https://data.example/reference'},license:'Project-authored'},
  {id:'al-neutral',name:'Aluminum neutral',formula:'Al',providerId:'materials-cloud-electron-density',geometry:{format:'xyz',units:'angstrom',data:'1\nfixture\nAl 0 0 0\n',latticeVectorsAngstrom:[[3,0,0],[0,3,0],[0,0,3]]},fields:[field('rho','electron-density')],provenance:{kind:'retrieved-data',sourceUrl:'https://archive.materialscloud.org/records/example'},license:'CC BY 4.0'},
]};
const options={fetchImpl:async()=>new Response(JSON.stringify(manifest),{headers:{'content-type':'application/json'}})};
test('field discovery respects provider and formula/name rather than offering unrelated volumes',async()=>{
  assert.equal((await archivedFields.search('H2O',options)).length,1);
  assert.equal((await archivedFields.search('water',options))[0].volume.fieldId,'homo');
  assert.equal((await archivedFields.search('H4O2',options)).length,0);
  assert.equal((await materialsCloudFields.search('Al',options))[0].metadata.commonName,'Aluminum neutral');
  assert.equal((await materialsCloudFields.search('Water',options)).length,0);
});
test('field selection retains its own geometry, cell, license and matching field identity',async()=>{
  const record=await materialsCloudFields.load('al-neutral::rho',options);
  assert.equal(record.data,manifest.datasets[1].geometry.data);
  assert.equal(record.license,'CC BY 4.0');
  assert.deepEqual(record.metadata.latticeVectors,manifest.datasets[1].geometry.latticeVectorsAngstrom);
  assert.deepEqual(record.volume,{datasetId:'al-neutral',fieldId:'rho'});
  await assert.rejects(archivedFields.load('al-neutral::rho',options),/does not belong/u);
  await assert.rejects(materialsCloudFields.load('../elsewhere',options),/dataset and field/u);
});
