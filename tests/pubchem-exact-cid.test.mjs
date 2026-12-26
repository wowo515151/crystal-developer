import assert from 'node:assert/strict';
import { test } from 'node:test';
import { searchPubChemMolecules } from '../packages/data/src/pubchem-lookup.mjs';
import { searchPubChemMolecules as workbench } from '../apps/web/owned-workbench/pubchem-lookup.mjs';

test('bare and explicitly tagged decimal CIDs select the same record without consulting a provider', async () => {
  assert.equal(workbench, searchPubChemMolecules);
  let attempts = 0;
  const fetchImpl = async () => { attempts++; throw Error('Unexpected remote request'); };
  for (const id of ['1', '962', '1000', '1234567890', '9999999999']) {
    const direct = await searchPubChemMolecules(id,{fetchImpl});
    assert.equal(direct.length, 1);
    assert.equal(direct[0].id, id);
    assert.equal(direct[0].metadata.cid, id);
    assert.equal(direct[0].sourceUrl, 'https://pubchem.ncbi.nlm.nih.gov/compound/' + id);
    for (const input of ['id:' + id, 'ID:' + id, ' iD:' + id + '  ']) {
      assert.deepEqual(await workbench(input,{fetchImpl}), direct);
    }
  }
  await searchPubChemMolecules('Id:962', {fetchImpl});
  assert.equal(attempts,0);
});

test('reserved and malformed CID spellings fail before transport',async()=>{
  let attempts=0;
  const fetchImpl=async()=>{ attempts++; throw Error('Unexpected remote request'); };
  for (const token of ['0','-962','+962','0962','10000000000','962a','962 4','962.2','962%2f',
    '962/3','962\\x','96\u00002','962\n','96\t2','962?source','962#1']) {
    for (const input of [token,'id:'+token]) await assert.rejects(workbench(input,{fetchImpl}),TypeError,input);
  }
  for(const input of ['id:','id: 962','id :962','id:id:962','cid:962','pubchem:962','id%3A962','id:JVASP-962',
    '1abc','id:abc','diamond',null,962,{recordId:'962'}]) {
    await assert.rejects(searchPubChemMolecules(input,{fetchImpl}),TypeError,String(input));
  }
  assert.equal(attempts,0);
});
