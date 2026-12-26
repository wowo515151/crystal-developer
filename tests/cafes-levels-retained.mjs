// Full retained checkout only. The sparse hosted test checks two pinned records.
import assert from 'node:assert/strict';
import { listNativeCafesCatalogue, inspectNativeCafesCatalogue, listNativeCafesOrbitalLevels }
  from '../packages/sdk/src/cafes-catalogue-native.mjs';
import { dispatchCafesCatalogueAgent } from '../packages/sdk/src/cafes-catalogue-agent.mjs';

const { samples, catalogueSHA256 } = await listNativeCafesCatalogue();
assert.equal(samples.length,100);
assert.equal(new Set(samples.map(row=>row.sampleId)).size,samples.length);
const results=[];
for (const {sampleId,formula} of samples) {
  try {
    const table=await listNativeCafesOrbitalLevels(sampleId);
    const wire=JSON.parse(await dispatchCafesCatalogueAgent(JSON.stringify({
      protocolVersion:1,requestId:'retained',method:'cafes.catalogue.levels',arguments:[sampleId]
    })));
    assert.deepEqual(wire.value,table);
    assert.equal(table.sampleId,sampleId);
    assert.equal(table.formula,formula);
    assert.equal(table.catalogueSHA256,catalogueSHA256);
    const last=table.rows.at(-1);
    const column=await inspectNativeCafesCatalogue({sampleId,field:{kind:'rhf-mo',index:last.index}});
    assert.equal(column.sourceRecordSHA256,table.sourceRecordSHA256);
    assert.equal(column.matrixSHA256,table.matrixSHA256);
    assert.equal(column.field.energyHartree,last.energyHartree);
    assert.equal(column.field.occupation,last.occupation);
    results.push({sampleId,formula,count:table.rows.length,sourceRecordSHA256:table.sourceRecordSHA256,
      missingEnergy:table.rows.filter(r=>r.energyHartree===null).length,
      missingOccupation:table.rows.filter(r=>r.occupation===null).length});
  } catch (e) {
    results.push({sampleId,formula,error:e.code??'INSPECTION_FAILED'});
  }
}
const completed=results.filter(r=>!r.error);
const total=key=>completed.reduce((n,r)=>n+r[key],0);
console.log(JSON.stringify({catalogueSHA256,requested:samples.length,completed:completed.length,
  formulas:new Set(completed.map(r=>r.formula)).size,rows:total('count'),
  missingEnergy:total('missingEnergy'),missingOccupation:total('missingOccupation'),results}));
assert.equal(completed.length,samples.length);
assert.equal(total('count'),9237);
