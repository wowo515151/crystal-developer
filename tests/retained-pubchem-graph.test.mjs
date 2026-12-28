import test from 'node:test';
import assert from 'node:assert/strict';
import { sha256Text } from '../packages/chains/src/sha256.ts';
import { assertMolecularSourceCoordinateExtraction } from '../packages/chains/src/molecular-atom-map-selection.mjs';
import { bindRetainedPubChemGraph, extractRetainedPubChemCoordinates, parseV2000 } from '../packages/chains/src/retained-pubchem-graph.mjs';

const field=value=>String(value).padStart(3);
const atom=(symbol,charge=0,parity=0)=>'    1.0000   -2.5000    0.0000 '+symbol.padEnd(3)+' 0'+field(charge)+field(parity);
const bond=(a,b,order=1,code=0)=>[a,b,order,code].map(field).join('');
function sdf({atoms=[atom('C'),atom('O')],bonds=[bond(1,2)],properties=[],cid='42'}={}){
  return ['42','bounded fixture','',field(atoms.length)+field(bonds.length)+'  0  0  0  0            999 V2000',
    ...atoms,...bonds,...properties,'M  END','> <PUBCHEM_COMPOUND_CID>',cid,'','$$$$',''].join('\n');
}

test('source order, coordinates, signed charge and isotope remain bound to their exact atom positions',()=>{
  const source=sdf({properties:['M  CHG  2   1   1   2  -1','M  ISO  1   1  13']});
  const graph=parseV2000(source.replaceAll('\n','\r\n'),'42');
  assert.deepEqual(graph.atomNumbers,[6,8]);
  assert.deepEqual(graph.coordinates,[[1,-2.5,0],[1,-2.5,0]]);
  assert.deepEqual(graph.atoms.map(item=>item.formalCharge),[1,-1]);
  assert.deepEqual(graph.atoms.map(item=>item.isotopeMassNumber),[13,null]);
  assert.equal(graph.formula,'CO');
  assert.equal(graph.atoms[0].stereo,'unspecified');
  assert.deepEqual(graph.bonds,[{a:0,b:1,order:1,stereo:'none'}]);
  const ion=parseV2000(sdf({atoms:[atom('N',3)],bonds:[]}),'42');
  assert.equal(ion.atoms[0].formalCharge,1);
  assert.equal(ion.bondCount,0);
});

test('blank vector fields and malformed fixed-width labels cannot silently become zero',()=>{
  const replace=(line,start,size,text)=>line.slice(0,start)+text.padStart(size)+line.slice(start+size);
  for(const [start,width,text] of [[0,10,''],[10,10,'1e1'],[20,10,'0x01'],[34,2,'X'],
      [36,3,'bad'],[36,3,'4'],[39,3,'x'],[39,3,'1']]){
    const malformed=replace(atom('C'),start,width,text);
    assert.throws(()=>parseV2000(sdf({atoms:[malformed,atom('O')]}),'42'),/PUBCHEM_SDF_/);
  }
});

test('out-of-order, duplicated or unsupported atom overrides cannot modify the graph',()=>{
  for(const properties of [
    ['M  CHG  1   0   1'],['M  CHG  1   3  -1'],['M  CHG  1   1  1e0'],
    ['M  CHG  1   1   1','M  CHG  1   1  -1'],['M  CHG  2   1   1'],
    ['M  ISO  1   1  12.5'],['M  ISO  1   1   0'],['M  ISO  1   1  13','M  ISO  1   1  14'],
    ['M  RAD  1   1   2'],['M  CHG bad']
  ]) assert.throws(()=>parseV2000(sdf({properties}),'42'),/PUBCHEM_SDF_/);
  assert.throws(()=>parseV2000(sdf({atoms:[atom('C',3),atom('O')],properties:['M  CHG  1   1  -1']}),'42'),
    /CHARGE_CONFLICT/);
});

test('a directional bond retains its origin or fails closed when sorting would move it',()=>{
  for(const [code,label] of [[1,'up'],[4,'either'],[6,'down']]){
    assert.equal(parseV2000(sdf({bonds:[bond(1,2,1,code)]}),'42').bonds[0].stereo,label);
    assert.throws(()=>parseV2000(sdf({bonds:[bond(2,1,1,code)]}),'42'),/STEREO_UNSUPPORTED/);
  }
  assert.deepEqual(parseV2000(sdf({bonds:[bond(2,1)]}),'42').bonds[0],{a:0,b:1,order:1,stereo:'none'});
  for(const bonds of [[bond(1,1)],[bond(1,2),bond(2,1)],[bond(1,2,2,1)],[bond(1,2,1,'bad')],[bond('1.5',2)]]){
    assert.throws(()=>parseV2000(sdf({bonds}),'42'),/PUBCHEM_SDF_/);
  }
});

test('rejects CID metadata outside the structure, displaced boundaries and concatenated records',()=>{
  const source=sdf();
  for(const data of [sdf({cid:'43'}),source+source,source+'extra',source.replace('bounded fixture','> <PUBCHEM_COMPOUND_CID>'),source.replace('M  END','M  END\nM  END'),
    source.replace('M  END','M  END\nM  CHG  1   1  -1'),source.replace('  2  1','  2 -1'),
    source.replace('V2000','V3000')]){
    assert.throws(()=>parseV2000(data,'42'),/PUBCHEM_SDF_/);
  }
});

function withFields(entries) {
  const fields=entries.map(([key,value])=>'> <PUBCHEM_'+key+'>\n'+value+'\n\n').join('');
  return sdf({properties:['M  CHG  1   2  -1']}).replace('$$$$',()=>fields+'$$$$');
}

test('a pinned CID retains its exact conformer ID and separates reported stereo counts from assignment',async()=>{
  const id='0000002A00000007';
  const body=withFields([['CONFORMER_ID',id],['ATOM_DEF_STEREO_COUNT','1'],['ATOM_UDEF_STEREO_COUNT','0'],
    ['BOND_DEF_STEREO_COUNT','0'],['BOND_UDEF_STEREO_COUNT','0']]);
  const pin=await sha256Text(body);
  const {endpoint,evidence}=await bindRetainedPubChemGraph(body,'42',pin);
  assert.equal(evidence.conformerId,id);
  assert.equal(evidence.formalCharge,-1);
  assert.equal(evidence.reportedStereo.atomDefined,1);
  assert.equal(evidence.stereoIndependentlyAssigned,false);
  assert.equal(evidence.scientificAdmission,false);
  assert.equal(endpoint.recordSHA256,pin);
  assert.deepEqual(endpoint.atomLabels.map(atom=>atom.formalCharge),[0,-1]);
  assert.equal(endpoint.atomLabels[0].stereo,'unspecified');
  assert.ok(Object.isFrozen(endpoint.coordinates.values[0]));
  assert.throws(()=>endpoint.bonds[0].order=2,TypeError);
  assert.equal(JSON.stringify(evidence).includes('M  END'),false);
  const captured=await extractRetainedPubChemCoordinates(body,'42');
  assert.equal(assertMolecularSourceCoordinateExtraction(endpoint,captured).state,'source-coordinates-bound');
  for(const changed of [body.replace(id,'0000002A00000008'),body.replaceAll('\n','\r\n'),body.replace('1.0000','1.0100')]){
    await assert.rejects(bindRetainedPubChemGraph(changed,'42',pin),/DIGEST_MISMATCH/);
    await assert.rejects(async()=>assertMolecularSourceCoordinateExtraction(endpoint,
      await extractRetainedPubChemCoordinates(changed,'42')),{code:'SOURCE_COORDINATE_BYTES_MISMATCH'});
  }
  await assert.rejects(bindRetainedPubChemGraph(body,'43',pin),/IDENTITY_OR_SIZE_FAILED/);
});

test('missing provider labels stay unknown and contradictory scalar evidence rejects the record',async()=>{
  const body=sdf(), pin=await sha256Text(body);
  const {evidence}=await bindRetainedPubChemGraph(body,'42',pin);
  assert.equal(evidence.conformerId,null);
  assert.deepEqual(Object.values(evidence.reportedStereo),[null,null,null,null]);
  for(const fields of [
    [['CONFORMER_ID','not-an-id']],
    [['CONFORMER_ID','0000002A00000001'],['CONFORMER_ID','0000002A00000001']],
    [['CONFORMER_ID','0000002A00000001\nother']],
    [['BOND_UDEF_STEREO_COUNT','2']],
    [['ATOM_DEF_STEREO_COUNT','1'],['ATOM_UDEF_STEREO_COUNT','2']],
    [['ATOM_DEF_STEREO_COUNT','1.0']],
    [['BOND_DEF_STEREO_COUNT','-1']]
  ]){
    const text=withFields(fields);
    await assert.rejects(bindRetainedPubChemGraph(text,'42',await sha256Text(text)),/PUBCHEM_SDF_/);
  }
});
