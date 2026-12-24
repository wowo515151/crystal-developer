import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {listNativeCafesCatalogueFields, inspectNativeCafesCatalogueField} from '../packages/sdk/src/cafes-catalogue-derived.mjs';
import {dispatchCafesCatalogueDerivedAgent} from '../packages/sdk/src/cafes-catalogue-derived-agent.mjs';
import {issueCafesFieldNativeBaseline, replayCafesFieldNativeBaseline,
  inspectCafesFieldNativeBaseline, isIssuedCafesFieldNativeBaseline,
  isIssuedCafesFieldNativeReplay} from '../packages/sdk/src/cafes-field-native-replay.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const envelope = selection => JSON.stringify({protocolVersion:1,requestId:'cafes-cohort',
  method:'cafes.catalogue.derived.inspect',arguments:[selection]});
const allowedCodes = new Set(['CANCELLED','VALIDATION_FAILED','COVERAGE_UNAVAILABLE','DATA_CORRUPT']);

export async function runCafesRetainedCohort() {
  const start = performance.now(), memoryBefore = process.memoryUsage();
  const bytes = await readFile(new URL('./fixtures/cafes-retained-cohort-v1.json',import.meta.url));
  assert.equal(sha(bytes),'13efbfd068d2ff327d0439660478e61acd3328b8c46ae961dfe9f1f87cc73cab');
  const fixture = JSON.parse(bytes), catalogue = await listNativeCafesCatalogueFields();
  assert.equal(catalogue.length,100); assert.equal(fixture.selections.length,10);
  assert.equal(new Set(fixture.selections.map(s=>s.sampleId)).size,10);
  const counts = Object.fromEntries(['rhf-mo','ccsd-density'].map(k=>[k,{requested:0,listed:0,available:0,eligible:0,attempted:0,completed:0,failed:0}]));
  const records = [];
  for (const row of fixture.selections) {
    const found = catalogue.filter(x=>x.sampleId===row.sampleId);
    assert.equal(found.length,1); assert.equal(found[0].formula,row.formula);
    assert.equal(found[0].rhfMoCount,row.moCount); assert.equal(row.moCount,row.basisFunctions);
    for (const field of row.fields) {
      const c=counts[field]; assert.ok(c); c.requested++; c.listed++;
      const available=field==='rhf-mo' ? found[0].rhfMoCount>=row.rhfMoIndex : found[0].density===true;
      if(available)c.available++;
      const eligible=available && (field!=='rhf-mo' || row.rhfMoIndex>=1);
      if(eligible)c.eligible++;
      const entry={sampleId:row.sampleId,field,index:field==='rhf-mo'?row.rhfMoIndex:null}; records.push(entry);
      if(!eligible){c.failed++;entry.status='ineligible';continue;}
      const selection={sampleId:row.sampleId,field,...(field==='rhf-mo'?{index:row.rhfMoIndex}:{}),indices:fixture.sampleVoxelIndices};
      c.attempted++;
      try {
        const result=await inspectNativeCafesCatalogueField(selection);
        assert.equal(result.sampleId,row.sampleId);assert.equal(result.field,field);
        assert.equal(result.sourceOrbitalIndex,entry.index);
        assert.equal(result.source.compressedPayloadSHA256,row.compressedSHA256);
        assert.equal(result.source.decodedPayloadSHA256,row.decodedSHA256);
        assert.equal(result.source.license,'CC BY 4.0');assert.equal(result.solverRun,false);
        assert.equal(result.scientificAccuracy,'not-qualified');
        assert.ok(result.voxelCount>=8 && result.voxelCount<=35000);
        assert.match(result.derivedCubeSHA256,/^[a-f0-9]{64}$/);
        assert.deepEqual(result.samples.map(s=>s.index),fixture.sampleVoxelIndices);
        assert.ok(result.samples.every(s=>Number.isFinite(s.value)));
        const reply=JSON.parse(await dispatchCafesCatalogueDerivedAgent(envelope(selection)));
        assert.equal(reply.ok,true);assert.deepEqual(reply.value,result);
        Object.assign(entry,{status:'completed',cubeSHA256:result.derivedCubeSHA256,voxelCount:result.voxelCount,
          samplesSHA256:sha(JSON.stringify(result.samples)),sourceCompressedSHA256:row.compressedSHA256});
        c.completed++;
      } catch(error) {c.failed++;entry.status='failed';entry.code=allowedCodes.has(error?.code)?error.code:'ASSERTION_OR_OPERATOR_FAILED';}
    }
  }
  const first=fixture.selections[0];
  const selection={sampleId:first.sampleId,field:'rhf-mo',index:first.moCount+1,indices:fixture.sampleVoxelIndices};
  await assert.rejects(inspectNativeCafesCatalogueField(selection),{code:'COVERAGE_UNAVAILABLE'});
  await assert.rejects(inspectNativeCafesCatalogueField({...selection,index:0}),{code:'COVERAGE_UNAVAILABLE'});
  await assert.rejects(inspectNativeCafesCatalogueField({...selection,extra:true}),{code:'VALIDATION_FAILED'});
  await assert.rejects(inspectNativeCafesCatalogueField(selection,AbortSignal.abort()),{code:'CANCELLED'});
  const cancelled=JSON.parse(await dispatchCafesCatalogueDerivedAgent(envelope(selection),AbortSignal.abort()));
  assert.equal(cancelled.error.code,'CANCELLED');
  const retained=fixture.selections[0];
  const replaySelection={sampleId:retained.sampleId,field:'rhf-mo',index:retained.rhfMoIndex,indices:fixture.sampleVoxelIndices};
  const baseline=await issueCafesFieldNativeBaseline(replaySelection);
  assert.equal(isIssuedCafesFieldNativeBaseline(baseline),true);
  assert.equal(baseline.observation.source.compressedPayloadSHA256,retained.compressedSHA256);
  assert.equal(baseline.observation.derivedCubeSHA256,'aadf5a7269d2bf7899f9199aa504b20ad69141f9b5f761eaeea42968ea67350f');
  assert.equal(sha(JSON.stringify(baseline.observation.samples)),'5cbef6a14d037e53f9faa7182307c4c6772ecc463ec51482fd46f5ca141253cd');
  const inert=inspectCafesFieldNativeBaseline(baseline);
  assert.equal(inert.authority,'none');assert.equal(inert.executed,false);
  const replay=await replayCafesFieldNativeBaseline(baseline);
  assert.equal(replay.exactMatch,true);assert.equal(replay.scientificQualification,false);assert.equal(replay.solverRun,false);
  assert.equal(replay.kind,'cafes-field-native-version-replay@1');assert.equal(isIssuedCafesFieldNativeReplay(replay),true);
  await assert.rejects(replayCafesFieldNativeBaseline(structuredClone(baseline)),{code:'VALIDATION_FAILED'});
  await assert.rejects(issueCafesFieldNativeBaseline(replaySelection,{signal:AbortSignal.abort()}),{code:'CANCELLED'});
  return {fixtureSHA256:sha(bytes),catalogueSHA256:fixture.catalogueSHA256,stageReportSHA256:fixture.stageReportSHA256,
    catalogueListed:catalogue.length,distinctSelected:10,counts,records,negativeChecks:5,
    exactVersionReplay:{sampleId:retained.sampleId,field:'rhf-mo',index:retained.rhfMoIndex,baselineIssued:true,
      replayExact:replay.exactMatch,importedBaselineRejected:true,cancelledBaselineRejected:true},
    convergence:'not-applicable-stored-field-evaluation',independentlyValidated:0,
    elapsedMs:Math.round(performance.now()-start),memory:{rssBefore:memoryBefore.rss,rssAfter:process.memoryUsage().rss,
      maxRSSKiB:process.resourceUsage().maxRSS},
    attribution:{authors:['Tenghui Li','Chong Sun'],doi:'10.5281/zenodo.23068308',license:'CC BY 4.0',
      changes:'Bounded derived grid sampling of retained source fields'},scope:'retained-QM9-only'};
}
