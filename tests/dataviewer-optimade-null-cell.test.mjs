import test from 'node:test';
import assert from 'node:assert/strict';
import {createOptimadeClient,optimadeProviders} from '../dataviewer/clients/optimade.mjs';
import {inspectOptimadeGeometry} from '../dataviewer/crystal/record-geometry.mjs';

const cell=[[4,0,0],[null,null,null],[0,0,5]];
const attrs=(extra={})=>({chemical_formula_reduced:'Si',nsites:1,dimension_types:[1,0,1],
  lattice_vectors:cell,cartesian_site_positions:[[0.125,2.5,1.2345678901234567]],
  species_at_sites:['Si'],species:[{name:'Si',chemical_symbols:['Si'],concentration:[1]}],...extra});
const response=value=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
const load=attributes=>createOptimadeClient(optimadeProviders['optimade-mp']).load('nullable-entry',{
  fetchImpl:async()=>response({data:{id:'nullable-entry',attributes}})});

test('nullable nonperiodic rows retain exact source data without an active cell',async()=>{
  for(const dimensions of [[1,0,1],[0,0,0],null,undefined]){
    const attributes=attrs({dimension_types:dimensions});
    const record=await load(attributes);
    assert.equal(record.id,'nullable-entry');assert.equal(record.source,'optimade-mp');
    assert.equal(record.license,optimadeProviders['optimade-mp'].license);
    assert.equal(new URL(record.sourceUrl).pathname,'/v1/structures/nullable-entry');
    assert.deepEqual(record.metadata.sourceLatticeVectors,cell);
    assert.equal(Object.hasOwn(record.metadata,'latticeVectors'),false);
    assert.equal(record.metadata.coordinateUnits,'angstrom');
    assert.equal(record.metadata.providerCellStatus,'unavailable');
    assert.equal(Number(record.data.split('\n')[2].split(' ')[3]),attributes.cartesian_site_positions[0][2]);
    assert.equal(inspectOptimadeGeometry(record).structure,undefined);
  }
});

test('missing and null lattice properties preserve Cartesian geometry and distinct source presence',async()=>{
  const missing=attrs();delete missing.lattice_vectors;
  const absent=await load(missing), explicit=await load(attrs({lattice_vectors:null}));
  assert.equal(absent.metadata.sourceLatticeVectorsPresence,'not-supplied');
  assert.equal(Object.hasOwn(absent.metadata,'sourceLatticeVectors'),false);
  assert.equal(explicit.metadata.sourceLatticeVectors,null);
  for(const record of [absent,explicit]){
    assert.equal(Object.hasOwn(record.metadata,'latticeVectors'),false);
    assert.match(record.metadata.description,/unavailable/u);
    assert.doesNotMatch(record.metadata.description,/singular|non-periodic/u);
    assert.match(record.data,/Si 0.125000 2.500000 1.2345678901234567/u);
  }
});

test('contradictory rows and insufficient fractional conversion are rejected',async()=>{
  for(const lattice_vectors of [
    [[4,0,0],[null,0,null],[0,0,5]],
    [[null,null,null],[0,4,0],[0,0,5]],
    [[4,0,0],[null,null],[0,0,5]],
    [[4,0,0],[0,0,0]],
    [[4,0,0],null,[0,0,5]],
  ]) await assert.rejects(load(attrs({lattice_vectors})),/3×3 lattice_vectors/u);
  const fractional=attrs({fractional_site_positions:[[0.25,0.5,0.75]]});
  delete fractional.cartesian_site_positions;
  await assert.rejects(load(fractional),/invalid or missing atom positions/u);
  const malformed=attrs({lattice_vectors:[[4,0,0],[0,4,0],[0,0,5]],
    cartesian_site_positions:null,fractional_site_positions:[[0.25,null,0.75]]});
  await assert.rejects(load(malformed),/invalid or missing atom positions/u);
});

test('finite cells retain existing conversion and periodic display; species and identity stay guarded',async()=>{
  const vectors=[[4,0,0],[0,4,0],[0,0,5]];
  const record=await load(attrs({lattice_vectors:vectors,dimension_types:[1,1,1],
    cartesian_site_positions:null,fractional_site_positions:[[0.25,0.5,0.75]]}));
  assert.deepEqual(record.metadata.latticeVectors,vectors);
  assert.deepEqual(inspectOptimadeGeometry(record).structure.dimensionTypes,[1,1,1]);
  assert.match(record.data,/Si 1.000000 2.000000 3.750000/u);
  const direct=await load(attrs({lattice_vectors:vectors,fractional_site_positions:null}));
  assert.match(direct.data,/Si 0.125000 2.500000/u);
  for (const bad of [[],false,[[0,1]]]) {
    await assert.rejects(load(attrs({lattice_vectors:vectors,fractional_site_positions:bad})),/fractional source positions are malformed/u);
  }
  await assert.rejects(load(attrs({species:[{name:'Si',chemical_symbols:['Si'],concentration:[0.5]}]})),/disordered/u);
  await assert.rejects(createOptimadeClient(optimadeProviders['optimade-mp']).load('different',{
    fetchImpl:async()=>response({data:{id:'nullable-entry',attributes:attrs()}})}),/ID did not match/u);
});

test('NOMAD exact-entry ownership and formula guards remain with nullable geometry',async()=>{
  const id='-0PErIpuBxg6lWmUYMB9KfppzNF5', upload='JhbxQD1lRlKWk6RvU779Lg';
  const hit={entry_id:id,upload_id:upload,mainfile:'synthetic/structure',
    results:{material:{chemical_formula_hill:'Si',chemical_formula_reduced:'Si',elements:['Si']}}};
  const client=createOptimadeClient(optimadeProviders['optimade-nomad']);
  const graph=overrides=>({entries:{[id]:{archive:{metadata:{entry_id:id,upload_id:upload,license:'CC BY 4.0',optimade:attrs(),...overrides}}}}});
  const fetchGraph=overrides=>async url=>{
    const path=new URL(url).pathname;
    if(path.endsWith('/entries/query'))return response({data:[hit]});
    if(path.endsWith('/graph/query'))return response(graph(overrides));
    throw Error('Unexpected synthetic request');
  };
  const record=await client.loadSelectedNomadEntry(id,'Si',{fetchImpl:fetchGraph({})});
  assert.equal(record.id,id);assert.equal(record.metadata.nativeEntryId,id);
  assert.equal(record.metadata.nativeUploadId,upload);assert.equal(record.metadata.sourceLicense,'CC BY 4.0');
  assert.deepEqual(record.metadata.sourceLatticeVectors,cell);
  assert.equal(Object.hasOwn(record.metadata,'latticeVectors'),false);
  const malformedPayload='malformed-payload-must-not-be-retained';
  const malformed=await client.loadSelectedNomadEntry(id,'Si',{fetchImpl:fetchGraph({optimade:attrs({lattice_vectors:malformedPayload})})});
  assert.equal(malformed.metadata.sourceLatticeVectorsMalformed,true);
  assert.equal(Object.hasOwn(malformed.metadata,'sourceLatticeVectors'),false);
  assert.equal(JSON.stringify(malformed.metadata).includes(malformedPayload),false);
  const badRows=fetchGraph({optimade:attrs({lattice_vectors:[[4,0],[0,4,0],[0,0,5]]})});
  const diagnostic=await client.loadSelectedNomadEntry(id,'Si',{fetchImpl:badRows});
  assert.equal(diagnostic.metadata.sourceLatticeVectorsMalformed,true);
  assert.equal(Object.hasOwn(diagnostic.metadata,'latticeVectors'),false);
  assert.equal(Object.hasOwn(diagnostic.metadata,'sourceLatticeVectors'),false);
  await assert.rejects(client.loadSelectedNomadEntry(id,'Si',{fetchImpl:fetchGraph({upload_id:'other'})}),/identity|upload|match/iu);
});
