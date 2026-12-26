import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { listNativeCafesCatalogue, inspectNativeCafesCatalogue, listNativeCafesOrbitalLevels } from '../packages/sdk/src/cafes-catalogue-native.mjs';
import { dispatchCafesCatalogueAgent } from '../packages/sdk/src/cafes-catalogue-agent.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const command = (method, value) => JSON.stringify({ protocolVersion: 1, requestId: 'cafes-qualification', method, arguments: [value] });
const rows = [
  ['qm9_000001:frame-000217', { kind: 'rhf-mo', index: 1 }, '30af58ba5087c25698e51d75dc2a7623daff4563d9e74383c28cf4fb59b35e06'],
  ['qm9_000002:frame-000226', { kind: 'ccsd-density' }, 'b682584360b732bfab93e60c63d2d2c24c9d4a64f1ee08bfd402034e748c5425']
];
assert.equal((await listNativeCafesCatalogue()).count, 100);
assert.equal((await listNativeCafesCatalogue('qm9_000001')).totalMatches, 1);
for (const [sampleId, field, compressedSHA256] of rows) {
  const selection = { sampleId, field };
  const result = await inspectNativeCafesCatalogue(selection);
  const file = 'electronic-pipeline/fixtures/cafes-qm9/catalogue/samples/' + sampleId.replace(':', '__') + '.json.gz';
  const compressed = await readFile(file), raw = gunzipSync(compressed, { maxOutputLength: 6 * 1024 * 1024 });
  const record = JSON.parse(raw.toString('utf8'));
  assert.equal(sha(compressed), compressedSHA256);
  assert.equal(result.compressedSHA256, compressedSHA256);
  assert.equal(result.sourceRecordSHA256, sha(raw));
  assert.equal(result.matrixSHA256, sha(JSON.stringify(field.kind === 'rhf-mo' ? record.C_HF_AO_rows_MO_columns : record.D_CCSD_spin_summed_unrelaxed)));
  assert.equal(result.limits.derivedGridSHA256, null);
  assert.equal(result.rights.license, 'CC BY 4.0');
  const reply = JSON.parse(await dispatchCafesCatalogueAgent(command('cafes.catalogue.inspect', selection)));
  assert.equal(reply.ok, true); assert.deepEqual(reply.value, result);
  const table = await listNativeCafesOrbitalLevels(sampleId);
  assert.equal(table.rows.length,record.nmo);
  assert.equal(table.sourceRecordSHA256,result.sourceRecordSHA256);
  assert.equal(table.matrixSHA256,sha(JSON.stringify(record.C_HF_AO_rows_MO_columns)));
  assert.equal(table.spin,null);
  assert.equal(table.energyReference,null);
  assert.equal(table.frontier,null);
  assert.equal(table.frontierGroups.energyUnits,'Hartree');
  assert.equal(table.frontierGroups.energyReference,null);
  assert.equal(table.frontierGroups.spin,null);
  assert.equal(Object.isFrozen(table.rows[0]),true);
  assert.deepEqual(table.rows,record.epsilon_HF_Hartree.map((energyHartree,i)=>({
    index:i+1,energyHartree,occupation:record.mo_occ_source_values[i]
  })));
  const levels=JSON.parse(await dispatchCafesCatalogueAgent(command('cafes.catalogue.levels',sampleId)));
  assert.equal(levels.ok,true);
  assert.deepEqual(levels.value,table);
  assert.deepEqual(levels.value.frontierGroups,table.frontierGroups);
}
const code = expected => error => error?.code === expected;
const changing = {sampleId:rows[0][0],field:{kind:'rhf-mo',index:1}};
const running = inspectNativeCafesCatalogue(changing);
changing.sampleId = rows[1][0];
changing.field.index = 2;
const pinned = await running;
assert.equal(pinned.sampleId,rows[0][0]);
assert.equal(pinned.field.index,1);
await assert.rejects(inspectNativeCafesCatalogue({sampleId:[rows[0][0]],field:rows[0][1]}),code('VALIDATION_FAILED'));
await assert.rejects(listNativeCafesOrbitalLevels(rows[0][0],AbortSignal.abort()),code('CANCELLED'));
await assert.rejects(listNativeCafesOrbitalLevels('qm9_999999:frame-999999'),code('COVERAGE_UNAVAILABLE'));
for (const value of [null,'CH4',[rows[0][0]],{sampleId:rows[0][0]},'../catalogue.json']) {
  const reply=JSON.parse(await dispatchCafesCatalogueAgent(command('cafes.catalogue.levels',value)));
  assert.equal(reply.error.code,'VALIDATION_FAILED');
}
await assert.rejects(inspectNativeCafesCatalogue({ sampleId: 'qm9_999999:frame-999999', field: { kind: 'ccsd-density' } }), code('COVERAGE_UNAVAILABLE'));
await assert.rejects(inspectNativeCafesCatalogue({ sampleId: rows[0][0], field: { kind: 'rhf-mo', index: 256 } }), code('COVERAGE_UNAVAILABLE'));
await assert.rejects(inspectNativeCafesCatalogue({ sampleId: rows[0][0], field: { kind: 'ccsd-density' }, url: 'https://invalid' }), code('VALIDATION_FAILED'));
await assert.rejects(inspectNativeCafesCatalogue({ sampleId: rows[0][0], field: rows[0][1] }, AbortSignal.abort()), code('CANCELLED'));
console.log('CAFES metadata qualification passed for two retained records; no grid evaluation.');
